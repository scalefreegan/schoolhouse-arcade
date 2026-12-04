import assert from "node:assert/strict";
import { test } from "node:test";
import type { Player, PlayersReply } from "../shared/wire.ts";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { FUNCTION_CONFIG, ROUTES as VERCEL_ROUTES, contentSecurityPolicy, routesFor } from "../../scripts/vercel-build.mjs";
import { ROUTES, wrap } from "./api.ts";
import { NO_DATABASE, poolConfig, setDb } from "./db.ts";
import { handlePlayers } from "./players.ts";
import { request } from "./testhttp.ts";
import handler from "./vercel.ts";

// The hosted API: the Vercel function's entry is handed the request's whole
// URL (/api/...) and must serve it exactly as the dev server does.

const APP = { host: "localhost:38900", "x-schoolhouse-arcade": "1" };

test("the function serves every route, and the catch-all, behind wrap()", async () => {
  const urls = [...ROUTES.flatMap(([route]) => [route, `${route}/00000000-0000-4000-8000-000000000000?x=1`]), "/api", "/api/nope"];
  for (const url of urls) {
    for (const headers of [{ host: "evil.example", origin: "http://evil.example" }, { host: "localhost:38900" }, {}] as Record<string, string>[]) {
      const sent = await request(handler, "POST", url, {}, headers);
      assert.equal(sent.status, 403, `${url} ${JSON.stringify(headers)}`);
    }
  }
  assert.deepEqual(await request(handler, "GET", "/api/nope?x=1", undefined, APP), { status: 404, body: { error: "no such route" } });
});

test("a route answers through the function as it does mounted in the dev server", async (t) => {
  const fresh = await freshDb();
  setDb(fresh.db);
  t.after(async () => {
    setDb(null);
    await fresh.close();
  });
  const made = await request<Player>(handler, "POST", "/api/players", { name: "Em", avatar: "rex" }, APP);
  assert.equal(made.status, 201);
  const direct = await request<PlayersReply>(wrap(handlePlayers), "GET", "/", undefined, APP);
  const viaFunction = await request<PlayersReply>(handler, "GET", "/api/players", undefined, APP);
  assert.deepEqual(viaFunction, direct);
  assert.deepEqual(viaFunction.body.players.map((p) => p.name), ["Em"]);
  // A path under the route reaches it with the mount taken off (/<id>), as connect gives it.
  const one = await request(handler, "GET", `/api/players/${made.body.id}/nothing-here`, undefined, APP);
  const oneDirect = await request(wrap(handlePlayers), "GET", `/${made.body.id}/nothing-here`, undefined, APP);
  assert.deepEqual(one, oneDirect);
});

test("hosted, the pool takes only DATABASE_URL, one connection, and a deploy without one answers 503", () => {
  assert.deepEqual(poolConfig({ VERCEL: "1", DATABASE_URL: " postgres://pooler.example:6543/postgres " }), {
    connectionString: "postgres://pooler.example:6543/postgres",
    max: 1,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10_000,
  });
  assert.throws(() => poolConfig({ VERCEL: "1" }), (e: unknown) => (e as { status?: number }).status === 503 && (e as Error).message === NO_DATABASE);
  // The dev server keeps its own: the shell's DATABASE_URL, ten connections.
  assert.deepEqual(poolConfig({ DATABASE_URL: "postgres://localhost/scratch" }), { connectionString: "postgres://localhost/scratch", max: 10 });
});

test("the deploy sends all of /api to the function before any file, and the rest to the app", () => {
  const api = VERCEL_ROUTES.findIndex((r) => "dest" in r && r.dest === "/api");
  const files = VERCEL_ROUTES.findIndex((r) => "handle" in r && r.handle === "filesystem");
  assert.ok(api >= 0 && files > api, "/api is routed before the filesystem");
  const apiSrc = new RegExp((VERCEL_ROUTES[api] as { src: string }).src);
  for (const p of ["/api", "/api/players", "/api/players/x?y=1".split("?")[0], "/api.json"]) assert.ok(apiSrc.test(p), p);
  for (const p of ["/apiary", "/", "/assets/x.js"]) assert.ok(!apiSrc.test(p), p);
  assert.deepEqual(VERCEL_ROUTES.at(-1), { src: "^/(.*)$", dest: "/index.html" });
  // Vercel's helpers would read the body before readJsonBody() could.
  assert.equal(FUNCTION_CONFIG.shouldAddHelpers, false);
});

test("every response carries the security headers: only this site's code runs, Google's button and the Supabase project aside, and no page may frame the arcade", () => {
  const routes = routesFor({ VITE_ARCADE_SUPABASE_URL: "https://abc.supabase.co/" });
  const first = routes[0] as { src: string; headers: Record<string, string>; continue: boolean };
  assert.equal(first.src, "^/(.*)$", "first, for every path");
  assert.equal(first.continue, true);
  const headers = first.headers;
  const csp = Object.fromEntries(
    headers["content-security-policy"].split("; ").map((d) => {
      const [k, ...v] = d.split(" ");
      return [k, v.join(" ")];
    }),
  );
  assert.equal(csp["default-src"], "'self'");
  assert.equal(csp["script-src"], "'self' https://accounts.google.com/gsi/client");
  assert.equal(csp["frame-ancestors"], "'none'");
  assert.equal(csp["object-src"], "'none'");
  assert.equal(csp["connect-src"], "'self' https://accounts.google.com/gsi/ https://abc.supabase.co wss://abc.supabase.co");
  assert.ok(!csp["script-src"].includes("unsafe") && !csp["default-src"].includes("unsafe"), "no inline or eval'd script");
  assert.equal(csp["style-src"], "'self' 'unsafe-inline' https://accounts.google.com/gsi/style", "inline styles: Google's button sets them");
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "strict-origin-when-cross-origin");
  assert.match(headers["permissions-policy"], /camera=\(\)/);
  // Without sign-in configured, no Supabase origin is let in.
  assert.equal(contentSecurityPolicy(undefined).includes("supabase"), false);
});
