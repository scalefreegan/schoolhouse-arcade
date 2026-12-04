import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from "jose";
import { ARCADE_HEADER, MAX_OPEN_INVITES } from "../shared/arcades.ts";
import type { ArcadeSummary, ErrorReply, InvitePeek, MadeInvite, MeReply, MembersReply, PlayersReply } from "../shared/wire.ts";
import { addMember, createArcade } from "../../scripts/db/arcades.ts";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { wrap } from "./api.ts";
import { configureAuth } from "./auth.ts";
import { setDb } from "./db.ts";
import { handleMe } from "./me.ts";
import { handleMembers, hashInviteToken, newInviteToken } from "./members.ts";
import { handlePlayers } from "./players.ts";
import { handleGrownup } from "./grownup.ts";
import { request } from "./testhttp.ts";

// Inviting another grown-up into an arcade: the owner makes a link, another
// adult signs in with their own account and joins. Only the token's hash is
// kept; a token works once, for one arcade, for seven days, until cancelled.

const URL_ = "https://project.supabase.test";
const me = wrap(handleMe);
const members = wrap(handleMembers);
const players = wrap(handlePlayers);
type Reply<T> = T & ErrorReply;
const PIN = "4821";

async function setup(t: { after: (fn: () => unknown) => void }) {
  const fresh = await freshDb();
  setDb(fresh.db);
  const pair = await generateKeyPair("ES256");
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: "test", alg: "ES256" };
  configureAuth({ url: URL_, keys: createLocalJWKSet({ keys: [jwk] }) });
  t.after(async () => {
    configureAuth(undefined);
    setDb(null);
    await fresh.close();
  });
  const token = (sub: string) =>
    new SignJWT({ email: `${sub.slice(0, 4)}@example.test`, role: "authenticated" })
      .setProtectedHeader({ alg: "ES256", kid: "test" })
      .setSubject(sub)
      .setIssuer(`${URL_}/auth/v1`)
      .setAudience("authenticated")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(pair.privateKey);
  const as = async (sub: string, extra: Record<string, string> = {}) => ({ host: "localhost:38900", "x-schoolhouse-arcade": "1", authorization: `Bearer ${await token(sub)}`, ...extra });
  const withPin = (sub: string, extra: Record<string, string> = {}) => as(sub, { "x-grownup-pin": PIN, ...extra });

  // Ada owns the Lovelaces, PIN chosen; Bea owns another arcade.
  const ada = randomUUID();
  const bea = randomUUID();
  const lovelaces = (await createArcade(fresh.db, { kind: "household", name: "The Lovelaces", owner: ada, consent: true })).id;
  const beas = (await createArcade(fresh.db, { kind: "household", name: "Bea's group", owner: bea, consent: true })).id;
  for (const owner of [ada, bea]) assert.equal((await request(wrap(handleGrownup), "POST", "/pin", { pin: PIN }, await as(owner))).status, 200);

  const invite = async (sub = ada, extra: Record<string, string> = {}) => request<Reply<MadeInvite>>(members, "POST", "/invites", undefined, await withPin(sub, extra));
  const join = async (sub: string, body: Record<string, unknown>) => request<Reply<ArcadeSummary>>(me, "POST", "/join", { name: "Dad", consent: true, ...body }, await as(sub));
  return { ...fresh, as, withPin, ada, bea, lovelaces, beas, invite, join };
}

test("an invite joins one grown-up to its own arcade, once; only the token's hash is kept", async (t) => {
  const { as, withPin, ada, lovelaces, invite, join, query } = await setup(t);
  const made = await invite();
  assert.equal(made.status, 201);
  assert.match(made.body.token, /^[A-Za-z0-9_-]{43}$/);
  const days = (Date.parse(made.body.expiresAt) - Date.parse(made.body.createdAt)) / 86_400_000;
  assert.ok(Math.abs(days - 7) < 0.01, "seven days");
  const rows = (await query("select token_hash from arcade_invites")) as { token_hash: string }[];
  assert.deepEqual(rows, [{ token_hash: hashInviteToken(made.body.token) }]);
  assert.ok(!JSON.stringify(rows).includes(made.body.token), "the token itself is never stored");

  // Cal, signed in with no arcade, sees which arcade it is, then joins it.
  const cal = randomUUID();
  const peek = await request<InvitePeek>(me, "POST", "/invite", { token: made.body.token }, await as(cal));
  assert.deepEqual([peek.status, peek.body.arcade], [200, "The Lovelaces"]);
  for (const [why, body, status] of [
    ["no name", { name: "  " }, 400],
    ["no tick", { consent: false }, 400],
  ] as const)
    assert.equal((await join(cal, { token: made.body.token, ...body })).status, status, why);
  const joined = await join(cal, { token: made.body.token, name: "  Uncle   Cal " });
  assert.equal(joined.status, 201);
  assert.deepEqual(joined.body, { id: lovelaces, kind: "household", name: "The Lovelaces", role: "grownup", pinSet: true });
  const [m] = (await query("select name, role, consent_at from arcade_members where user_id = $1", [cal])) as { name: string; role: string; consent_at: Date | null }[];
  assert.deepEqual([m.name, m.role, m.consent_at instanceof Date], ["Uncle Cal", "grownup", true]);
  assert.equal((await request(players, "GET", "/", undefined, await as(cal))).status, 200, "Cal acts in the Lovelaces now");

  // The token is spent: another grown-up cannot use it, nor can Cal again.
  const dee = randomUUID();
  const again = await join(dee, { token: made.body.token });
  assert.deepEqual([again.status, again.body.code], [404, "invite_gone"]);
  assert.equal((await request(me, "POST", "/invite", { token: made.body.token }, await as(dee))).status, 404);
  assert.deepEqual((await request<MeReply>(me, "GET", "/", undefined, await as(dee))).body.arcades, []);

  // The owner sees Cal by the name he typed, and no invite waiting.
  const list = await request<MembersReply>(members, "GET", "/", undefined, await withPin(ada));
  assert.deepEqual(
    list.body.members.map((x) => [x.name, x.role, x.you]),
    [
      [null, "owner", true],
      ["Uncle Cal", "grownup", false],
    ],
  );
  assert.deepEqual(list.body.invites, []);
  assert.ok(!JSON.stringify(list.body).includes("@"), "no email in the list");
});

test("expired, cancelled, forged and malformed tokens are refused, and a cancel is only the arcade's own", async (t) => {
  const { as, withPin, ada, bea, invite, join, query } = await setup(t);
  const cal = randomUUID();
  const refusedWith = async (token: unknown, why: string) => {
    const r = await join(cal, { token });
    assert.deepEqual([r.status, r.body.code], [404, "invite_gone"], why);
  };

  const old = await invite();
  await query("update arcade_invites set expires_at = now() - interval '1 second' where id = $1", [old.body.id]);
  await refusedWith(old.body.token, "expired");

  const cancelled = await invite();
  // Bea, owner of another arcade, cannot cancel the Lovelaces' invite, even naming her own arcade.
  assert.equal((await request(members, "DELETE", `/invites/${cancelled.body.id}`, undefined, await withPin(bea))).status, 404, "another arcade's invite");
  assert.equal((await request(members, "DELETE", `/invites/${cancelled.body.id}`, undefined, await withPin(randomUUID()))).status, 409, "no arcade at all");
  assert.equal((await request(members, "DELETE", `/invites/${cancelled.body.id}`, undefined, await withPin(ada))).status, 200);
  assert.equal((await request(members, "DELETE", `/invites/${cancelled.body.id}`, undefined, await withPin(ada))).status, 404, "cancelled once");
  await refusedWith(cancelled.body.token, "cancelled");
  assert.deepEqual((await request<MembersReply>(members, "GET", "/", undefined, await withPin(ada))).body.invites, [], "neither is waiting");

  await refusedWith(newInviteToken().token, "forged: the right shape, never made");
  for (const bad of [undefined, "", "short", 42, `${"a".repeat(43)}'--`]) await refusedWith(bad, `malformed: ${String(bad)}`);
  assert.deepEqual((await request<MeReply>(me, "GET", "/", undefined, await as(cal))).body.arcades, []);
});

test("joining needs a session; a grown-up already in the arcade leaves the invite unspent", async (t) => {
  const { ada, lovelaces, invite, join, query } = await setup(t);
  const made = await invite();
  const out = await request<ErrorReply>(me, "POST", "/join", { token: made.body.token, name: "Dad", consent: true }, { host: "localhost:38900", "x-schoolhouse-arcade": "1" });
  assert.deepEqual([out.status, out.body.code], [401, "signed_out"]);
  const self = await join(ada, { token: made.body.token });
  assert.deepEqual([self.status, self.body.id, self.body.role], [200, lovelaces, "owner"], "the owner stays the owner");
  const [row] = (await query("select used_at from arcade_invites where id = $1", [made.body.id])) as { used_at: Date | null }[];
  assert.equal(row.used_at, null);
});

test("only the owner, with the PIN, lists, invites, cancels or removes", async (t) => {
  const { as, withPin, ada, lovelaces, invite, join, db } = await setup(t);
  const cal = randomUUID();
  await join(cal, { token: (await invite()).body.token });

  // Cal is a grown-up of the arcade, and knows the PIN: still not the owner.
  for (const [method, path] of [
    ["GET", "/"],
    ["POST", "/invites"],
    ["DELETE", `/invites/${randomUUID()}`],
    ["DELETE", `/${ada}`],
  ] as const) {
    const r = await request<ErrorReply>(members, method, path, undefined, await withPin(cal));
    assert.deepEqual([r.status, r.body.code], [403, "owner_only"], `${method} ${path}`);
  }
  // The owner without the PIN (a child on the tablet) cannot either.
  for (const [method, path] of [
    ["GET", "/"],
    ["POST", "/invites"],
    ["DELETE", `/${cal}`],
  ] as const)
    assert.equal((await request(members, method, path, undefined, await as(ada))).status, 401, `${method} ${path} without the PIN`);
  assert.equal((await request(members, "GET", "/", undefined, await as(ada, { "x-grownup-pin": "0000" }))).status, 401);

  // A grown-up named in another arcade's header is refused there before anything.
  const stranger = randomUUID();
  await createArcade(db, { kind: "household", name: "Elsewhere", owner: stranger });
  const r = await request<ErrorReply>(members, "GET", "/", undefined, await withPin(stranger, { [ARCADE_HEADER]: lovelaces }));
  assert.deepEqual([r.status, r.body.code], [403, "not_member"]);

  // The owner never removes themselves; a cap on open invites.
  assert.equal((await request(members, "DELETE", `/${ada}`, undefined, await withPin(ada))).status, 409);
  const open = (await request<MembersReply>(members, "GET", "/", undefined, await withPin(ada))).body.invites.length;
  for (let i = open; i < MAX_OPEN_INVITES; i++) assert.equal((await invite()).status, 201);
  assert.equal((await invite()).status, 409, "too many invites waiting");
});

test("a removed grown-up loses the arcade on their next request, and a picker naming it is refused", async (t) => {
  const { as, withPin, ada, bea, lovelaces, beas, invite, join, db } = await setup(t);
  const cal = randomUUID();
  await join(cal, { token: (await invite()).body.token });
  // Cal is also in Bea's group, so has an arcade to fall back to.
  await addMember(db, beas, cal, "grownup");
  const inLovelaces = await as(cal, { [ARCADE_HEADER]: lovelaces });
  assert.equal((await request(players, "GET", "/", undefined, inLovelaces)).status, 200);

  assert.equal((await request(members, "DELETE", `/${cal}`, undefined, await withPin(ada))).status, 200);
  assert.equal((await request(members, "DELETE", `/${cal}`, undefined, await withPin(ada))).status, 404, "gone already");
  const after = await request<ErrorReply>(players, "GET", "/", undefined, await as(cal, { [ARCADE_HEADER]: lovelaces }));
  assert.deepEqual([after.status, after.body.code], [403, "not_member"]);
  const mine = (await request<MeReply>(me, "GET", "/", undefined, await as(cal))).body.arcades.map((a) => a.id);
  assert.deepEqual(mine, [beas]);
  assert.equal((await request<PlayersReply>(players, "GET", "/", undefined, await as(cal))).status, 200, "with no header, the arcade left to them");
  // Bea's owner removing someone from her own arcade does not reach the Lovelaces.
  assert.equal((await request(members, "DELETE", `/${ada}`, undefined, await withPin(bea))).status, 404);
});

test("the owner renames the arcade, with the PIN; a grown-up who joined cannot, nor can another arcade's owner", async (t) => {
  const { as, withPin, ada, bea, lovelaces, invite, join } = await setup(t);
  const grownup = wrap(handleGrownup);
  const cal = randomUUID();
  await join(cal, { token: (await invite()).body.token });
  const rename = async (sub: string, name: unknown, extra: Record<string, string> = {}) => request<Reply<{ name: string }>>(grownup, "PATCH", "/arcade", { name }, await withPin(sub, extra));

  const done = await rename(ada, "  The   Brookses ");
  assert.deepEqual([done.status, done.body.name], [200, "The Brookses"]);
  assert.equal((await request<MeReply>(me, "GET", "/", undefined, await as(cal))).body.arcades[0].name, "The Brookses", "the other grown-up sees it");
  for (const bad of ["   ", "x".repeat(41), 7]) assert.equal((await rename(ada, bad)).status, 400, `refused: ${String(bad)}`);
  assert.equal((await request(grownup, "PATCH", "/arcade", { name: "No PIN" }, await as(ada))).status, 401, "not without the PIN");

  const byCal = await rename(cal, "Cal's now");
  assert.deepEqual([byCal.status, byCal.body.code], [403, "owner_only"]);
  const byBea = await rename(bea, "Taken", { [ARCADE_HEADER]: lovelaces });
  assert.deepEqual([byBea.status, byBea.body.code], [403, "not_member"]);
  assert.equal((await request<MeReply>(me, "GET", "/", undefined, await as(ada))).body.arcades[0].name, "The Brookses", "unchanged by either");
});
