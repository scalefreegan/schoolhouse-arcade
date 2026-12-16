import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { homeArcade } from "../../scripts/db/arcades.ts";
import { countInWindow } from "../../scripts/db/limits.ts";
import type { ErrorReply } from "../shared/wire.ts";
import { ROUTES, apiDispatch, hostAdmitted, publicHost, publicHosts, wrap } from "./api.ts";
import { configureAuth } from "./auth.ts";
import { rawDb, setDb } from "./db.ts";
import { handlePlayers } from "./players.ts";
import { handlePlays, ROUND_STARTS_PER_MINUTE } from "./plays.ts";
import { LOCK_MS, MAX_TRIES, requirePin, setFirstPin } from "./pin.ts";
import { request } from "./testhttp.ts";

// The wall of a copy on the internet (arc-vhp.6): it answers only to its own
// names, only to the app, and only to a signed-in grown-up; and its limits
// (the PIN's wrong tries, rounds started) hold across every instance, since
// they are kept in the database.

const SITE = "schoolhouse-arcade.app";
const HOSTED = { VERCEL: "1", ARCADE_PUBLIC_HOSTS: `${SITE}, www.${SITE}`, VERCEL_URL: "schoolhouse-arcade-web-abc123.vercel.app" };

/** Run `fn` as the hosted copy: Vercel's environment, then put back. */
async function asHosted<T>(fn: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(HOSTED).map((k) => [k, process.env[k]]));
  Object.assign(process.env, HOSTED);
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("a hosted copy's names are exactly the ones set and Vercel's own; anything else is dropped", () => {
  assert.deepEqual(publicHosts({ ARCADE_PUBLIC_HOSTS: " Schoolhouse-Arcade.app,www.schoolhouse-arcade.app  " }), ["schoolhouse-arcade.app", "www.schoolhouse-arcade.app"]);
  assert.deepEqual(publicHosts({ VERCEL_URL: "x-abc.vercel.app", VERCEL_BRANCH_URL: "x-git-main.vercel.app", VERCEL_PROJECT_PRODUCTION_URL: "x.vercel.app" }), ["x-abc.vercel.app", "x-git-main.vercel.app", "x.vercel.app"]);
  // Not names: a pattern, a scheme, a port, one label, an address.
  assert.deepEqual(publicHosts({ ARCADE_PUBLIC_HOSTS: "*.vercel.app https://a.app a.app:443 localhost 10.0.0.1 .app" }), []);
  assert.deepEqual(publicHosts({}), []);
});

test("hosted, the Host must be one of those names exactly: not this machine, not the home network, not a lookalike", () => {
  const env = { ...HOSTED } as NodeJS.ProcessEnv;
  for (const host of [SITE, `www.${SITE}`, "SCHOOLHOUSE-ARCADE.APP", HOSTED.VERCEL_URL]) assert.equal(hostAdmitted(host, [], env), true, host);
  for (const host of ["localhost:38900", "localhost", "127.0.0.1", "192.168.1.20:38900", "my-mac.local", `${SITE}:443`, `evil.${SITE}`, `${SITE}.evil.example`, "other-abc.vercel.app", "", undefined]) {
    assert.equal(hostAdmitted(host, [], env), false, String(host));
  }
  // The Mac's Tailscale name is no use to a hosted copy.
  assert.equal(hostAdmitted("my-mac.tail1234.ts.net", ["my-mac.tail1234.ts.net"], env), false);
  // Off Vercel it is the home wall, exactly as before.
  assert.equal(hostAdmitted("192.168.1.20:38900", [], {}), true);
  assert.equal(hostAdmitted(SITE, [], {}), false);
  assert.equal(publicHost(undefined, [SITE]), false);
});

test("hosted, every route refuses a foreign Host and a request that is not the app's, and with sign-in on, one with no grown-up signed in", async (t) => {
  const pair = await generateKeyPair("ES256");
  configureAuth({ url: "https://test.supabase.co", keys: createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), alg: "ES256" }] }) });
  t.after(() => configureAuth(undefined));
  const api = apiDispatch();
  await asHosted(async () => {
    for (const [route] of ROUTES) {
      for (const method of ["GET", "POST"]) {
        const foreign = await request<ErrorReply>(api, method, route, {}, { host: "evil.example", "x-schoolhouse-arcade": "1" });
        assert.equal(foreign.status, 403, `${method} ${route} from a foreign host`);
        const home = await request<ErrorReply>(api, method, route, {}, { host: "localhost:38900", "x-schoolhouse-arcade": "1" });
        assert.equal(home.status, 403, `${method} ${route} at localhost, hosted`);
        const notApp = await request<ErrorReply>(api, method, route, {}, { host: SITE });
        assert.equal(notApp.status, 403, `${method} ${route} without the app's marker`);
        const crossSite = await request<ErrorReply>(api, method, route, {}, { host: SITE, "sec-fetch-site": "cross-site", "x-schoolhouse-arcade": "1" });
        assert.equal(crossSite.status, 403, `${method} ${route} from another site`);
        const otherOrigin = await request<ErrorReply>(api, method, route, {}, { host: SITE, origin: "https://evil.example", "x-schoolhouse-arcade": "1" });
        assert.equal(otherOrigin.status, 403, `${method} ${route} with another Origin`);
        const signedOut = await request<ErrorReply>(api, method, route, {}, { host: SITE, origin: `https://${SITE}`, "x-schoolhouse-arcade": "1" });
        assert.deepEqual([signedOut.status, signedOut.body.code], [401, "signed_out"], `${method} ${route} signed out`);
        const forged = await request<ErrorReply>(api, method, route, {}, { host: SITE, "x-schoolhouse-arcade": "1", authorization: "Bearer not.a.token" });
        assert.deepEqual([forged.status, forged.body.code], [401, "signed_out"], `${method} ${route} with a forged session`);
      }
    }
  });
});

test("hosted, a signed-in grown-up from the site's own page gets through the wall", async (t) => {
  const fresh = await freshDb();
  setDb(fresh.db);
  const pair = await generateKeyPair("ES256");
  const url = "https://test.supabase.co";
  configureAuth({ url, keys: createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), alg: "ES256", kid: "k" }] }) });
  t.after(async () => {
    configureAuth(undefined);
    setDb(null);
    await fresh.close();
  });
  const token = await new SignJWT({ email: "grownup@example.com" })
    .setProtectedHeader({ alg: "ES256", kid: "k" })
    .setSubject(randomUUID())
    .setIssuer(`${url}/auth/v1`)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(pair.privateKey);
  await asHosted(async () => {
    const me = await request<{ auth: boolean }>(apiDispatch(), "GET", "/api/me", undefined, { host: `www.${SITE}`, "sec-fetch-site": "same-origin", authorization: `Bearer ${token}` });
    assert.deepEqual([me.status, me.body.auth], [200, true]);
    const viaVercel = await request(apiDispatch(), "GET", "/api/me", undefined, { host: HOSTED.VERCEL_URL, "x-schoolhouse-arcade": "1", authorization: `Bearer ${token}` });
    assert.equal(viaVercel.status, 200, "and at this deployment's own Vercel name");
  });
});

test("the PIN's wrong tries are kept in the database: a new server instance still refuses, and the lock ends on time", async (t) => {
  const fresh = await freshDb();
  setDb(fresh.db);
  t.after(async () => {
    setDb(null);
    await fresh.close();
  });
  const db = rawDb();
  const home = (await homeArcade(db))!;
  await setFirstPin(db, home, { signIn: false, atMac: true }, "4821");
  const req = (pin: string) => ({ headers: { "x-grownup-pin": pin } }) as unknown as IncomingMessage;
  const verdict = (p: Promise<void>) => p.then(() => "in", (e: { code?: string }) => e.code);
  for (let i = 0; i < MAX_TRIES - 1; i++) assert.equal(await verdict(requirePin(db, home, req("0000"), 1000)), "pin_wrong");
  // Another instance of the server: the same code, loaded afresh, with none of this one's memory.
  const other = (await import(`./pin.ts?instance=${randomUUID()}`)) as typeof import("./pin.ts");
  assert.equal(await verdict(other.requirePin(db, home, req("0000"), 1000)), "pin_locked", "the fifth wrong try, on the other instance, locks");
  assert.equal(await verdict(requirePin(db, home, req("4821"), 1000 + LOCK_MS - 1)), "pin_locked", "and the first instance sees the lock");
  assert.equal(await verdict(other.requirePin(db, home, req("4821"), 1000 + LOCK_MS)), "in", "until it ends");
  assert.equal(await verdict(requirePin(db, home, req("0000"), 1000 + LOCK_MS + 1)), "pin_wrong", "and the count starts again");
});

// PGlite has one connection and runs transactions one at a time, so this
// shows the check and the count are in one transaction or statement, not that
// Postgres's own locks hold between connections: after a change to them, run
// the same burst on a throwaway Postgres.
test("PIN guesses sent all at once are judged one at a time: the lock holds, and the right PIN among the rest does not get in", async (t) => {
  const fresh = await freshDb();
  setDb(fresh.db);
  t.after(async () => {
    setDb(null);
    await fresh.close();
  });
  const db = rawDb();
  const home = (await homeArcade(db))!;
  await setFirstPin(db, home, { signIn: false, atMac: true }, "0030");
  const req = (pin: string) => ({ headers: { "x-grownup-pin": pin } }) as unknown as IncomingMessage;
  const burst = async (pins: string[], now: number) => {
    const tally: Record<string, number> = {};
    for (const v of await Promise.all(pins.map((pin) => requirePin(db, home, req(pin), now).then(() => "in", (e: { code?: string }) => String(e.code))))) tally[v] = (tally[v] ?? 0) + 1;
    return tally;
  };
  const guesses = Array.from({ length: 40 }, (_, i) => String(i).padStart(4, "0"));
  assert.deepEqual(await burst(guesses, 1000), { pin_wrong: MAX_TRIES - 1, pin_locked: 40 - (MAX_TRIES - 1) });
  // The app's own screens ask several things at once with the right PIN: all are let in.
  assert.deepEqual(await burst(Array.from({ length: 12 }, () => "0030"), 1000 + LOCK_MS), { in: 12 });
});

test("counting in a window: each one counts, the next window starts at one, and old windows are cleared away", async (t) => {
  const fresh = await freshDb();
  t.after(() => fresh.close());
  const minute = 60_000;
  const at = 10 * minute;
  for (let i = 1; i <= 3; i++) assert.equal(await countInWindow(fresh.db, "k", minute, at + i), i);
  assert.equal(await countInWindow(fresh.db, "other", minute, at), 1, "another key counts apart");
  assert.equal(await countInWindow(fresh.db, "k", minute, at + minute), 1, "a new minute");
  assert.deepEqual(await fresh.query("select key, count from rate_windows order by key"), [{ key: "k", count: 1 }, { key: "other", count: 1 }]);
});

test("a player can start a round every two seconds for a minute; one more in that minute is told to slow down, and nothing else is", async (t) => {
  const fresh = await freshDb();
  setDb(fresh.db);
  t.after(async () => {
    setDb(null);
    await fresh.close();
  });
  const APP = { host: "localhost:38900", "x-schoolhouse-arcade": "1" };
  const players = wrap(handlePlayers);
  const plays = wrap(handlePlays);
  const join = async (name: string) => (await request<{ id: string }>(players, "POST", "/", { name, avatar: "rex" }, APP)).body.id;
  const em = await join("Em");
  const zoe = await join("Zoe");
  // Not across the turn of a minute: the count is per minute on the clock.
  if (Date.now() % 60_000 > 50_000) await new Promise((r) => setTimeout(r, 60_000 - (Date.now() % 60_000) + 50));
  const start = (playerId: string) => request<ErrorReply>(plays, "POST", "/start", { playerId, gameId: "comet-cards", roundId: randomUUID() }, APP);
  for (let i = 0; i < ROUND_STARTS_PER_MINUTE; i++) assert.equal((await start(em)).status, 201, `start ${i + 1}`);
  const one = await start(em);
  assert.deepEqual([one.status, one.body.code], [429, "slow_down"]);
  assert.equal((await start(zoe)).status, 201, "another player is not held up");
});
