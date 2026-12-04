import assert from "node:assert/strict";
import { test } from "node:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ViteDevServer } from "vite";
import { ROUTES, apiDispatch, apiPlugins, fromApp, homeHost, isApiPath, sameOrigin, stripMount, wrap, type Handler } from "./api.ts";
import { HttpError } from "./http.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { atThisMac } from "./origin.ts";
import { parseTailnetHosts, tailnetHosts } from "./tailnet.ts";

// This server is on the home network on purpose. These rules are what keeps
// a website open in another tab, or a page on the wider internet, from
// reaching the routes that hand out tickets.

test("a request from another origin is refused", () => {
  assert.equal(sameOrigin("http://evil.example", "localhost:38900"), false);
  assert.equal(sameOrigin("http://localhost:9999", "localhost:38900"), false);
  assert.equal(sameOrigin("null", "localhost:38900"), false);
  assert.equal(sameOrigin("http://localhost:38900", undefined), false);
});

test("the app's own page, and a request with no Origin, are allowed", () => {
  assert.equal(sameOrigin("http://localhost:38900", "localhost:38900"), true);
  assert.equal(sameOrigin("http://192.168.1.20:38900", "192.168.1.20:38900"), true);
  assert.equal(sameOrigin(undefined, "localhost:38900"), true);
});

test("this machine, a private address and a Bonjour name count as home; nothing else does", () => {
  for (const host of ["localhost:38900", "127.0.0.1:38900", "[::1]:38900", "LOCALHOST:38900", "192.168.1.20:38900", "10.0.0.7:38900", "172.16.4.1:38900", "172.31.255.255", "100.105.11.98:38900", "100.64.0.1", "my-mac.local:38900", "Aarons-MacBook.local"]) {
    assert.equal(homeHost(host), true, host);
  }
  for (const host of ["evil.example:38900", "localhost.evil.example", "8.8.8.8:38900", "172.32.0.1:38900", "172.15.0.1", "100.63.0.1", "100.128.0.1", "192.169.1.1", "999.168.1.1", "192.168.1", "evil.local.example", "a.b.local", ".local", "-x.local", ""]) {
    assert.equal(homeHost(host), false, host);
  }
  assert.equal(homeHost(undefined), false);
});

test("a Tailscale name counts as home only when it is the one that was set, exactly", () => {
  const also = ["my-mac.tail1234.ts.net"];
  assert.equal(homeHost("my-mac.tail1234.ts.net:38900", also), true);
  assert.equal(homeHost("MY-MAC.tail1234.ts.net", also), true);
  for (const host of ["my-mac.tail1234.ts.net", "other.tail1234.ts.net:38900", "my-mac.tail1234.ts.net.evil.example", "x.my-mac.tail1234.ts.net"]) {
    assert.equal(homeHost(host, host === "my-mac.tail1234.ts.net" ? [] : also), false, host);
  }
  assert.deepEqual(parseTailnetHosts(" My-Mac.Tail1234.ts.net, other.ts.net  my-mac.tail1234.ts.net "), ["my-mac.tail1234.ts.net", "other.ts.net"]);
  // Not names: a URL, a port, a wildcard, one label, an address.
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(parseTailnetHosts("https://a.ts.net a.ts.net:38900 *.ts.net .ts.net localhost 10.0.0.1"), []);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(parseTailnetHosts(undefined), []);
  // The shell wins over the file; an empty shell value means none.
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "arcade-env-")), ".env.local");
  fs.writeFileSync(file, "ARCADE_TAILNET_HOST=file.ts.net\n");
  assert.deepEqual(tailnetHosts({}, file), ["file.ts.net"]);
  assert.deepEqual(tailnetHosts({ ARCADE_TAILNET_HOST: "shell.ts.net" }, file), ["shell.ts.net"]);
  assert.deepEqual(tailnetHosts({ ARCADE_TAILNET_HOST: "" }, file), []);
  assert.deepEqual(tailnetHosts({}, `${file}.missing`), []);
});

test("a request from the app: the browser says same-origin, or the app's marker where the browser says nothing", () => {
  assert.equal(fromApp({ "sec-fetch-site": "same-origin" }), true);
  assert.equal(fromApp({ "x-schoolhouse-arcade": "1" }), true);
  assert.equal(fromApp({}), false);
  assert.equal(fromApp({ "x-schoolhouse-arcade": "yes" }), false);
  for (const site of ["cross-site", "same-site", "none"]) assert.equal(fromApp({ "sec-fetch-site": site, "x-schoolhouse-arcade": "1" }), false, site);
});

test("a request was made at this Mac only when its Host and its socket address are both loopback", () => {
  for (const host of ["localhost:38900", "LOCALHOST", "127.0.0.1:38900", "[::1]:38900"]) {
    for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "127.0.0.2"]) assert.equal(atThisMac(host, address), true, `${host} from ${address}`);
    // A device on the network can write any Host it likes.
    for (const address of ["192.168.1.44", "::ffff:192.168.1.44", "10.0.0.7", "100.105.11.98", "fe80::1", "::", "::ffff:128.0.0.1", "1127.0.0.1", "127.0.0.1.evil.example", "", undefined]) assert.equal(atThisMac(host, address), false, `${host} from ${address}`);
  }
  // A proxy on this Mac comes from loopback, whoever is behind it.
  for (const host of ["192.168.1.20:38900", "my-mac.local:38900", "localhost.evil.example", "127.0.0.1.evil.example", "::1", "", undefined]) assert.equal(atThisMac(host, "127.0.0.1"), false, String(host));
});

/** A request as connect would hand it over, and a response that records what was sent. */
function call(handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>, headers: Record<string, string>, method = "POST") {
  const sent = { status: 0, body: "" };
  const req = { method, url: "/", headers } as unknown as IncomingMessage;
  const res = {
    headersSent: false,
    writableEnded: false,
    writeHead(code: number) {
      sent.status = code;
      return this;
    },
    end(chunk?: string) {
      sent.body = chunk ?? "";
    },
  } as unknown as ServerResponse;
  return Promise.resolve(handler(req, res)).then(() => sent);
}

const OWN = { host: "192.168.1.20:38900", origin: "http://192.168.1.20:38900", "x-schoolhouse-arcade": "1" };
const FOREIGN: [string, Record<string, string>][] = [
  ["another site", { host: "localhost:38900", origin: "http://evil.example" }],
  ["an opaque origin", { host: "localhost:38900", origin: "null" }],
  ["another port on this machine", { host: "localhost:38900", origin: "http://localhost:5173" }],
  ["a rebinding host with a matching origin", { host: "evil.example:38900", origin: "http://evil.example:38900" }],
  ["a public address", { host: "8.8.8.8:38900", origin: "http://8.8.8.8:38900", "x-schoolhouse-arcade": "1" }],
  ["a foreign host and no origin", { host: "evil.example:38900" }],
  ["no host at all", {}],
  ["the home network without the app's marker (curl, a fetch tool)", { host: "192.168.1.20:38900" }],
  ["the marker from a page the browser says is another site", { host: "localhost:38900", "x-schoolhouse-arcade": "1", "sec-fetch-site": "cross-site" }],
  ["a typed address, without the marker", { host: "localhost:38900", "sec-fetch-site": "none" }],
];

test("wrap() refuses a foreign request before the handler runs", async () => {
  for (const [name, headers] of FOREIGN) {
    let ran = false;
    const sent = await call(wrap(() => void (ran = true)), headers);
    assert.equal(sent.status, 403, name);
    assert.equal(ran, false, `${name}: the handler must not run`);
  }
});

test("wrap() runs the handler for the app's own page, and turns a thrown error into an envelope", async () => {
  let ran = false;
  await call(wrap(() => void (ran = true)), OWN);
  assert.equal(ran, true);
  const refused = await call(wrap(() => { throw new HttpError(404, "no such player"); }), OWN);
  assert.deepEqual([refused.status, JSON.parse(refused.body)], [404, { error: "no such player" }]);
  const crashed = await call(wrap(() => { throw new Error("secret detail"); }), OWN);
  assert.equal(crashed.status, 500);
  assert.doesNotMatch(crashed.body, /secret detail/);
});

type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void | Promise<void>;

/** Every path the API serves: each route, a path under it with a query, and a typo under /api. */
const API_PATHS = [...ROUTES.flatMap(([route]) => [route, `${route}/00000000-0000-4000-8000-000000000000/x?y=1`]), "/api", "/api/nope"];

test("the plugin serves all of /api through wrap(), and nothing else", async () => {
  const mounted: unknown[][] = [];
  const server = { middlewares: { use: (...args: unknown[]) => void mounted.push(args) }, config: { logger: { info() {} } } };
  const plugin = apiPlugins({ checkDatabase: false });
  await (plugin.configureServer as (server: ViteDevServer) => unknown)(server as unknown as ViteDevServer);
  assert.equal(mounted.length, 1, "one middleware");
  assert.equal(mounted[0].length, 1, "mounted at the root: it decides what is /api itself");
  const middleware = mounted[0][0] as Middleware;
  // A route that skipped wrap() would run its handler here and answer something other than 403.
  for (const url of API_PATHS) {
    for (const [name, headers] of FOREIGN) {
      let passed = false;
      const sent = await call((req, res) => middleware(Object.assign(req, { url }), res, () => void (passed = true)), headers);
      assert.equal(passed, false, `${url} is the API's`);
      assert.equal(sent.status, 403, `${url}, ${name}`);
    }
  }
  // The SPA's paths go on to Vite.
  for (const url of ["/", "/index.html", "/floor", "/apiary", "/assets/x.js", "/speech/sound-machine/sound-k.mp3"]) {
    let passed = false;
    await call((req, res) => middleware(Object.assign(req, { url }), res, () => void (passed = true)), OWN);
    assert.equal(passed, true, `${url} is not the API's`);
  }
});

test("apiDispatch() hands a route req.url as connect would, mounted at its path", async () => {
  const seen: string[] = [];
  const routes: [string, Handler][] = [["/api/players", (req, res) => { seen.push(`players ${req.url}`); res.writeHead(200); res.end(); }], ["/api/plays", (req, res) => { seen.push(`plays ${req.url}`); res.writeHead(200); res.end(); }]];
  const api = apiDispatch(routes, []);
  const cases: [string, string | number][] = [
    ["/api/players", "players /"],
    ["/api/players/", "players /"],
    ["/api/players?game=comet-cards", "players /?game=comet-cards"],
    ["/api/players/abc/tickets?x=1&y=2", "players /abc/tickets?x=1&y=2"],
    ["/API/Players/abc", "players /abc"],
    ["/api/players.json", "players /.json"],
    ["/api/plays/start", "plays /start"],
    ["/api/playsx", 404],
    ["/api/playersx/abc", 404],
    ["/api", 404],
    ["/api/", 404],
    ["/api/nope?x=1", 404],
  ];
  for (const [url, want] of cases) {
    seen.length = 0;
    const sent = await call((req, res) => api(Object.assign(req, { url }), res), OWN);
    if (typeof want === "number") {
      assert.deepEqual([sent.status, JSON.parse(sent.body), seen], [want, { error: "no such route" }, []], url);
    } else {
      assert.deepEqual([sent.status, seen], [200, [want]], url);
    }
  }
  assert.equal(stripMount("/api/players?x", "/api/players"), "/?x");
  assert.equal(isApiPath("/api?x=1"), true);
  assert.equal(isApiPath("/apiary"), false);
});

test("wrap() lets the set Tailscale name in, and no other name", async () => {
  const handler = wrap(() => {}, ["my-mac.tail1234.ts.net"]);
  const ask = async (host: string) => (await call(handler, { host, origin: `https://${host}`, "sec-fetch-site": "same-origin" })).status;
  assert.notEqual(await ask("my-mac.tail1234.ts.net:38900"), 403);
  assert.equal(await ask("other.tail1234.ts.net:38900"), 403);
  // With none set (the default here: no ARCADE_TAILNET_HOST in a test run).
  assert.equal((await call(wrap(() => {}, []), { host: "my-mac.tail1234.ts.net:38900", origin: "https://my-mac.tail1234.ts.net:38900", "sec-fetch-site": "same-origin" })).status, 403);
});
