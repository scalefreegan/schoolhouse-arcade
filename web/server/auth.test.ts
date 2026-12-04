import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from "jose";
import { ARCADE_HEADER } from "../shared/arcades.ts";
import type { ArcadeSummary, ErrorReply, MeReply, PinState, Player, PlayersReply } from "../shared/wire.ts";
import { addMember, createArcade, homeArcade } from "../../scripts/db/arcades.ts";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { wrap } from "./api.ts";
import { configureAuth, sessionOf, supabaseUrl } from "./auth.ts";
import { setDb } from "./db.ts";
import { handleGrownup } from "./grownup.ts";
import { handleMe } from "./me.ts";
import { handlePlayers } from "./players.ts";
import { request } from "./testhttp.ts";

// Grown-up sign-in: a Supabase session, verified against the project's
// signing keys, decides the arcade. Here the keys are a pair made for the
// test, standing in for the project's JWKS.

const URL_ = "https://project.supabase.test";
const ISSUER = `${URL_}/auth/v1`;

const players = wrap(handlePlayers);
const grownup = wrap(handleGrownup);
const me = wrap(handleMe);
type Reply<T> = T & ErrorReply;

async function keys() {
  const pair = await generateKeyPair("ES256");
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: "test", alg: "ES256" };
  const token = (sub: string, opts: { iss?: string; aud?: string; exp?: string | number; key?: Parameters<SignJWT["sign"]>[0]; email?: string } = {}) =>
    new SignJWT({ email: opts.email ?? `${sub.slice(0, 4)}@example.test`, role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "test" })
      .setSubject(sub)
      .setIssuer(opts.iss ?? ISSUER)
      .setAudience(opts.aud ?? "authenticated")
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? "1h")
      .sign(opts.key ?? pair.privateKey);
  return { jwks: createLocalJWKSet({ keys: [jwk] }), token };
}

async function signedIn(t: { after: (fn: () => unknown) => void }) {
  const fresh = await freshDb();
  setDb(fresh.db);
  const k = await keys();
  configureAuth({ url: URL_, keys: k.jwks });
  t.after(async () => {
    configureAuth(undefined);
    setDb(null);
    await fresh.close();
  });
  const as = async (sub: string | null, extra: Record<string, string> = {}): Promise<Record<string, string>> => ({
    host: "localhost:38900",
    "x-schoolhouse-arcade": "1",
    ...(sub ? { authorization: `Bearer ${await k.token(sub)}` } : {}),
    ...extra,
  });
  return { ...fresh, ...k, as };
}

const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } }) as unknown as IncomingMessage;

test("a session verifies only with the project's key, issuer and audience, and in date", async (t) => {
  const { token, jwks } = await signedIn(t);
  const ada = randomUUID();
  assert.deepEqual(await sessionOf(bearer(await token(ada, { email: "ada@example.test" }))), { userId: ada, email: "ada@example.test" });
  assert.equal(await sessionOf({ headers: {} } as IncomingMessage), null, "no session is not an error by itself");
  const other = await generateKeyPair("ES256");
  for (const [why, bad] of [
    ["another key", await token(ada, { key: other.privateKey })],
    ["another project", await token(ada, { iss: "https://other.supabase.test/auth/v1" })],
    ["not a signed-in user's", await token(ada, { aud: "anon" })],
    ["expired", await token(ada, { exp: Math.floor(Date.now() / 1000) - 60 })],
    ["not a token", "nonsense"],
  ] as const)
    await assert.rejects(sessionOf(bearer(bad)), { status: 401, code: "signed_out" }, why);
  assert.ok(jwks);
});

test("with sign-in on, no route acts without a session, and a new grown-up makes their arcade first", async (t) => {
  const { as } = await signedIn(t);
  const ada = randomUUID();

  const out = await request<Reply<PlayersReply>>(players, "GET", "/", undefined, await as(null));
  assert.deepEqual([out.status, out.body.code], [401, "signed_out"]);
  assert.equal((await request<Reply<MeReply>>(me, "GET", "/", undefined, await as(null))).status, 401);
  assert.equal((await request(grownup, "GET", "/pin", undefined, await as(null))).status, 401);

  // Signed in, no arcade yet: the arcade's routes say so; /api/me lists none.
  const none = await request<Reply<PlayersReply>>(players, "GET", "/", undefined, await as(ada));
  assert.deepEqual([none.status, none.body.code], [409, "no_arcade"]);
  const before = await request<MeReply>(me, "GET", "/", undefined, await as(ada));
  assert.deepEqual([before.body.auth, before.body.user?.id, before.body.arcades], [true, ada, []]);

  const made = await request<Reply<ArcadeSummary>>(me, "POST", "/arcades", { name: "  The   Lovelaces ", consent: true }, await as(ada));
  assert.equal(made.status, 201);
  assert.deepEqual({ ...made.body, id: "" }, { id: "", kind: "household", name: "The Lovelaces", role: "owner", pinSet: false });
  assert.equal((await request<PlayersReply>(players, "GET", "/", undefined, await as(ada))).body.players.length, 0);

  // The owner chooses the first PIN; then it is set.
  assert.deepEqual((await request<PinState>(grownup, "GET", "/pin", undefined, await as(ada))).body, { set: false, mayChoose: true });
  assert.equal((await request(grownup, "POST", "/pin", { pin: "4821" }, await as(ada))).status, 200);
  const after = await request<MeReply>(me, "GET", "/", undefined, await as(ada));
  assert.equal(after.body.arcades[0].pinSet, true);
  assert.equal((await request(grownup, "GET", "/", undefined, await as(ada, { "x-grownup-pin": "4821" }))).status, 200);
});

test("making an arcade: a name, and the grown-up's tick, from everyone", async (t) => {
  const { as, query } = await signedIn(t);
  const ms = randomUUID();
  const post = async (body: unknown) => request<Reply<ArcadeSummary>>(me, "POST", "/arcades", body, await as(ms));
  assert.equal((await post({ name: "   ", consent: true })).status, 400);
  assert.equal((await post({ name: "x".repeat(41), consent: true })).status, 400);
  for (const consent of [undefined, false, "yes"]) {
    const refused = await post({ name: "Room 4", consent });
    assert.deepEqual([refused.status, refused.body.error], [400, "Tick the box to say you're an adult."], "the tick is required");
  }
  // A kind sent from an old page changes nothing: every new arcade is a "household".
  const room = await post({ kind: "classroom", name: "Room 4", consent: true });
  assert.equal(room.status, 201);
  assert.equal(room.body.kind, "household");
  const [row] = (await query(
    "select consent_at, (select count(*)::int from arcade_members where arcade_id = a.id) members, (select count(*)::int from prizes where arcade_id = a.id) prizes from arcades a where id = $1",
    [room.body.id],
  )) as { consent_at: Date | null; members: number; prizes: number }[];
  assert.ok(row.consent_at instanceof Date);
  assert.deepEqual([row.members, row.prizes], [1, 3], "its owner, and the example shelf");
  for (let i = 2; i <= 5; i++) assert.equal((await post({ name: `Home ${i}`, consent: true })).status, 201);
  assert.equal((await post({ name: "One too many", consent: true })).status, 409);
});

test("a grown-up acts only in their own arcades: naming another is refused, and its players do not exist", async (t) => {
  const { as, db } = await signedIn(t);
  const ada = randomUUID();
  const bea = randomUUID();
  const mine = (await createArcade(db, { kind: "household", name: "Ada's", owner: ada })).id;
  const theirs = (await createArcade(db, { kind: "household", name: "Bea's group", owner: bea, consent: true })).id;
  const zoe = (await request<Player>(players, "POST", "/", { name: "Zoe", avatar: "rex" }, await as(bea))).body.id;

  const named = await request<Reply<PlayersReply>>(players, "GET", "/", undefined, await as(ada, { [ARCADE_HEADER]: theirs }));
  assert.deepEqual([named.status, named.body.code], [403, "not_member"]);
  assert.equal((await request(players, "GET", "/", undefined, await as(ada, { [ARCADE_HEADER]: "not-a-uuid" }))).status, 403);
  assert.deepEqual((await request<PlayersReply>(players, "GET", "/", undefined, await as(ada, { [ARCADE_HEADER]: mine }))).body.players, []);
  const rename = await request<ErrorReply>(players, "PATCH", `/${zoe}`, { name: "Zed" }, await as(ada));
  assert.deepEqual([rename.status, rename.body.error], [404, "no such player"]);

  // A second arcade of Ada's: with no header her first, with one the one named.
  await addMember(db, theirs, ada, "grownup");
  assert.deepEqual((await request<PlayersReply>(players, "GET", "/", undefined, await as(ada))).body.players, []);
  assert.deepEqual((await request<PlayersReply>(players, "GET", "/", undefined, await as(ada, { [ARCADE_HEADER]: theirs }))).body.players.map((p) => p.name), ["Zoe"]);
  // ... but a grown-up who is not its owner does not choose its first PIN.
  assert.deepEqual((await request<PinState>(grownup, "GET", "/pin", undefined, await as(ada, { [ARCADE_HEADER]: theirs }))).body, { set: false, mayChoose: false });
  const first = await request<ErrorReply>(grownup, "POST", "/pin", { pin: "1234" }, await as(ada, { [ARCADE_HEADER]: theirs }));
  assert.deepEqual([first.status, first.body.code], [403, "pin_owner"]);
});

test("sign-in off is the Mac at home: Home for every request, and never on a hosted deploy", async (t) => {
  const fresh = await freshDb();
  setDb(fresh.db);
  configureAuth(null);
  const was = process.env.VERCEL;
  t.after(async () => {
    configureAuth(undefined);
    if (was === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = was;
    setDb(null);
    await fresh.close();
  });
  const h = { host: "localhost:38900", "x-schoolhouse-arcade": "1" };
  assert.ok(await homeArcade(fresh.db));
  assert.equal((await request(players, "GET", "/", undefined, h)).status, 200);
  assert.deepEqual((await request<MeReply>(me, "GET", "/", undefined, h)).body, { auth: false, user: null, arcades: [] });
  assert.equal((await request(me, "POST", "/arcades", { kind: "household", name: "x" }, h)).status, 404);

  process.env.VERCEL = "1";
  const hosts = process.env.ARCADE_PUBLIC_HOSTS;
  process.env.ARCADE_PUBLIC_HOSTS = "arcade.example";
  t.after(() => {
    if (hosts === undefined) delete process.env.ARCADE_PUBLIC_HOSTS;
    else process.env.ARCADE_PUBLIC_HOSTS = hosts;
  });
  // Hosted, the Mac's own names are not this copy's (the wall), and at its
  // own name Home is still never served without sign-in.
  assert.equal((await request(players, "GET", "/", undefined, h)).status, 403);
  const site = { host: "arcade.example", "x-schoolhouse-arcade": "1" };
  for (const [what, r] of [
    ["players", await request<ErrorReply>(players, "GET", "/", undefined, site)],
    ["me", await request<ErrorReply>(me, "GET", "/", undefined, site)],
    ["grown-ups", await request<ErrorReply>(grownup, "GET", "/pin", undefined, site)],
  ] as const)
    assert.equal(r.status, 503, `${what}: hosted, Home is never served without sign-in`);
});

test("the project's URL is VITE_ARCADE_SUPABASE_URL, the value the browser build uses too", () => {
  assert.equal(supabaseUrl({}), null);
  assert.equal(supabaseUrl({ VITE_ARCADE_SUPABASE_URL: "https://x.supabase.co/" }), "https://x.supabase.co");
  // Another project's values in the shell never switch the arcade to sign-in.
  assert.equal(supabaseUrl({ SUPABASE_URL: "https://a.supabase.co", VITE_SUPABASE_URL: "https://b.supabase.co" }), null);
});
