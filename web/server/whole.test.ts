import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from "jose";
import type { ErrorReply, MeReply } from "../shared/wire.ts";
import { addMember, createArcade } from "../../scripts/db/arcades.ts";
import { roundStartKey, speechKey, type ArcadeExport } from "../../scripts/db/whole.ts";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { wrap } from "./api.ts";
import { configureAuth } from "./auth.ts";
import { setDb } from "./db.ts";
import { handleGrownup } from "./grownup.ts";
import { handleMe } from "./me.ts";
import { request } from "./testhttp.ts";

// A whole arcade at once: any of its grown-ups downloads everything it holds;
// its owner deletes it, and then nothing of it is left in any table.

const URL_ = "https://project.supabase.test";
const grownup = wrap(handleGrownup);
const me = wrap(handleMe);
type Reply<T> = T & ErrorReply;
type Query = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
const PIN = "4821";

/** Columns that tie a row to an arcade, directly or through one of its rows.
 *  A table with any of them must be seeded below and emptied by a delete. */
const LINKS = ["arcade_id", "player_id", "prize_id", "play_id", "redemption_id", "list_id"];

/** Every table of ours, and which of them hang off an arcade. */
async function tables(query: Query): Promise<{ all: string[]; linked: string[] }> {
  const all = ((await query(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`)) as { table_name: string }[]).map((r) => r.table_name);
  const cols = (await query(`select table_name, column_name from information_schema.columns where table_schema = 'public'`)) as { table_name: string; column_name: string }[];
  const linked = all.filter((t) => t === "arcades" || t === "rate_windows" || cols.some((c) => c.table_name === t && LINKS.includes(c.column_name)));
  return { all, linked };
}

/** How many rows of each table mention any of `ids` (in any column, as text). */
async function mentions(query: Query, all: string[], ids: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of all) {
    const rows = (await query(`select to_jsonb(x)::text as row from "${t}" x`)) as { row: string }[];
    out[t] = rows.filter((r) => ids.some((id) => r.row.includes(id))).length;
  }
  return out;
}

/** An arcade with a row in every table that can hold one: players, rounds
 *  with answers, tickets earned and spent on a prize, stars, an opened level,
 *  badges, an invite, a PIN lock, a counted round start. Returns every id
 *  that marks a row as this arcade's. */
async function fill(query: Query, arcade: string, names: string[]): Promise<string[]> {
  const ids = [arcade];
  const [prize] = (await query(`select id::text as id, name, icon, cost from prizes where arcade_id = $1 order by cost limit 1`, [arcade])) as { id: string; name: string; icon: string; cost: number }[];
  ids.push(...((await query(`select id::text as id from prizes where arcade_id = $1`, [arcade])) as { id: string }[]).map((p) => p.id));
  for (const name of names) {
    const [{ id }] = (await query(`insert into players (arcade_id, name, avatar, colour) values ($1, $2, 'rex', 'cyan') returning id::text as id`, [arcade, name])) as { id: string }[];
    ids.push(id);
    const [{ id: play }] = (await query(
      `insert into plays (player_id, game_id, level, mode, skill, score, right_count, wrong_count, best_combo, time_ms, finished, stars, round_id)
       values ($1, 'comet-cards', 'add-5', 'blitz', 'easy', 40, 5, 1, 4, 20000, true, 1, gen_random_uuid()) returning id`,
      [id],
    )) as { id: number }[];
    await query(`insert into answers (play_id, player_id, game_id, fact, given, correct, ms) values ($1, $2, 'comet-cards', '2+3', 5, true, 1800)`, [play, id]);
    await query(`insert into answers (play_id, player_id, game_id, fact, given_text, correct, ms) values ($1, $2, 'sound-machine', 'chick', 'ch-i-ck', true, 3000)`, [play, id]);
    await query(`insert into ticket_events (player_id, delta, reason, play_id) values ($1, 500, 'play', $2)`, [id, play]);
    await query(`insert into level_stars (player_id, game_id, level, stars) values ($1, 'comet-cards', 'add-5', 2)`, [id]);
    await query(`insert into level_opens (player_id, game_id, level) values ($1, 'comet-cards', 'add-10')`, [id]);
    await query(`insert into badges_earned (player_id, badge_id) values ($1, 'first-game')`, [id]);
    const [{ id: red }] = (await query(`insert into redemptions (player_id, prize_id, prize_name, prize_icon, cost) values ($1, $2, $3, $4, $5) returning id`, [id, prize.id, prize.name, prize.icon, prize.cost])) as { id: number }[];
    await query(`insert into ticket_events (player_id, delta, reason, redemption_id) values ($1, $2, 'prize', $3)`, [id, -prize.cost, red]);
    await query(`insert into rate_windows (key, window_start, count) values ($1, now(), 3)`, [roundStartKey(id)]);
    // Spelling Hive: a list kept from last week, the one in use, and a word taken up the ladder.
    for (const retired of [true, false]) {
      const [{ id: list }] = (await query(`insert into spelling_lists (player_id, created_at, retired_at) values ($1, ${retired ? "now() - interval '7 days', now()" : "now(), null"}) returning id::text as id`, [id])) as { id: string }[];
      ids.push(list);
      await query(`insert into spelling_words (list_id, position, word, kind, sentence, clip, sentence_clip) values ($1, 0, 'their', 'trick', 'Their dog is big.', 'k-their', 'k-sentence')`, [list]);
      await query(`insert into spelling_shares (token, list_id) values (md5(random()::text), $1)`, [list]);
    }
    await query(`insert into spelling_progress (player_id, word, rung, sealed) values ($1, 'their', 3, false)`, [id]);
  }
  await query(`insert into spelling_clips (arcade_id, key, audio) values ($1, 'k-their', '\\x4944')`, [arcade]);
  await query(`insert into rate_windows (key, window_start, count) values ($1, now(), 5)`, [speechKey(arcade)]);
  await query(`insert into arcade_invites (arcade_id, token_hash, created_by, expires_at) values ($1, $2, $3, now() + interval '7 days')`, [arcade, `hash-${arcade}`, randomUUID()]);
  await query(`insert into pin_guards (arcade_id, fails) values ($1, 2)`, [arcade]);
  return ids;
}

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

  // Ada owns the Lovelaces, with Cal as another grown-up; Bea owns another arcade.
  const [ada, bea, cal] = [randomUUID(), randomUUID(), randomUUID()];
  const lovelaces = (await createArcade(fresh.db, { kind: "household", name: "The Lovelaces", owner: ada, consent: true })).id;
  const beas = (await createArcade(fresh.db, { kind: "household", name: "Bea's group", owner: bea, consent: true })).id;
  await addMember(fresh.db, lovelaces, cal, "grownup");
  await fresh.query(`update arcade_members set name = 'Dad' where user_id = $1`, [cal]);
  for (const owner of [ada, bea]) assert.equal((await request(grownup, "POST", "/pin", { pin: PIN }, await as(owner))).status, 200);
  const query = fresh.query as Query;
  const mine = await fill(query, lovelaces, ["PIP", "MAX"]);
  const theirs = await fill(query, beas, ["ROO"]);
  return { ...fresh, query, as, withPin, ada, bea, cal, lovelaces, beas, mine: [...mine, ada, cal], theirs: [...theirs, bea] };
}

test("any grown-up of an arcade downloads all it holds, and nothing of another's; no account id, email or PIN is in it", async (t) => {
  const { as, withPin, ada, bea, cal, mine, theirs } = await setup(t);
  assert.equal((await request(grownup, "GET", "/export", undefined, await as(cal))).status, 401, "not without the PIN");

  for (const who of [ada, cal]) {
    const got = await request<Reply<ArcadeExport>>(grownup, "GET", "/export", undefined, await withPin(who));
    assert.equal(got.status, 200);
    const all = got.body;
    assert.equal(all.arcade.name, "The Lovelaces");
    assert.deepEqual(all.grownups.map((g) => [g.name, g.role]), [[null, "owner"], ["Dad", "grownup"]]);
    assert.deepEqual(all.players.map((p) => p.name), ["PIP", "MAX"]);
    assert.equal(all.prizes.length, 3);
    for (const p of all.players) {
      assert.equal(p.tickets, 400, "the ledger's sum: 500 earned, 100 spent");
      assert.deepEqual(p.ticketLedger.map((l) => [l.change, l.reason]), [[500, "play"], [-100, "prize"]]);
      assert.deepEqual(p.plays.map((pl) => [pl.game, pl.score, pl.answers.length]), [["comet-cards", 40, 2]]);
      assert.deepEqual(p.plays[0].answers.map((a) => a.answered), [5, "ch-i-ck"], "a number or the text, as it was given");
      assert.deepEqual([p.stars.length, p.levelsOpenedByHand.length, p.badges.length, p.prizesHandedOver.length], [1, 1, 1, 1]);
      assert.deepEqual(p.spellingLists.map((l) => l.filledAt), [null, null], "neither filled");
      assert.ok("name" in p.spellingLists[0], "a list's name is in the copy");
      assert.deepEqual(p.spellingLists.map((l) => l.sharedByLink), [true, true]);
      assert.deepEqual(p.spellingLists.map((l) => [l.retiredAt === null, l.words]), [[false, [{ word: "their", kind: "trick", sentence: "Their dog is big." }]], [true, [{ word: "their", kind: "trick", sentence: "Their dog is big." }]]], "last week's list, retired, then the one in use");
      // Seeded as a row from the ladder of four (no ladder said): its 3 was "typed from hearing next", which is 4 today.
      assert.deepEqual(p.spellingWords.map((w) => [w.word, w.rung, w.writtenByHand]), [["their", 4, false]]);
    }
    const text = JSON.stringify(all);
    for (const id of [...mine, ...theirs]) assert.ok(!text.includes(id), "no id of ours, and nothing of the other arcade");
    assert.ok(!/ROO|Bea|example\.test|scrypt|pin/i.test(text), "no other arcade's names, no email, no PIN");
  }

  // Bea gets her own, and cannot ask for the Lovelaces'.
  const hers = await request<Reply<ArcadeExport>>(grownup, "GET", "/export", undefined, await withPin(bea));
  assert.deepEqual([hers.body.arcade.name, hers.body.players.map((p) => p.name)], ["Bea's group", ["ROO"]]);
});

test("deleting an arcade leaves no row of it in any table, and every row of another arcade", async (t) => {
  const { query, as, withPin, ada, bea, lovelaces, beas, mine, theirs } = await setup(t);
  const { all, linked } = await tables(query);

  // Every table that can hold a row of an arcade holds one of each here: a
  // table added later is seeded in fill() or this fails.
  const before = await mentions(query, all, mine);
  const others = await mentions(query, all, theirs);
  for (const table of linked) {
    assert.ok(before[table] > 0, `${table} can hold an arcade's rows, so this test must put one there (fill())`);
    assert.ok(others[table] > 0, `${table}: and one of the other arcade's`);
  }

  const gone = await request<Reply<{ ok: true }>>(grownup, "POST", "/delete", { name: "The Lovelaces" }, await withPin(ada));
  assert.equal(gone.status, 200);

  const after = await mentions(query, all, mine);
  for (const table of all) assert.equal(after[table], 0, `${table} still has a row of the deleted arcade`);
  assert.deepEqual(await mentions(query, all, theirs), others, "the other arcade is untouched, row for row");
  assert.deepEqual(await query(`select id::text as id from arcades where id = $1`, [beas]), [{ id: beas }]);

  // Its grown-up is still signed in, with no arcade: the door offers a new one.
  const who = await request<Reply<MeReply>>(me, "GET", "/", undefined, await as(ada));
  assert.deepEqual([who.status, who.body.arcades], [200, []]);
  // And a request still naming the deleted arcade acts nowhere.
  const stale = await request<ErrorReply>(grownup, "GET", "/export", undefined, await withPin(ada, { "x-arcade-id": lovelaces }));
  assert.ok(stale.status === 403 || stale.status === 409, `refused (${stale.status})`);
  // Bea's arcade works as before.
  assert.equal((await request(grownup, "GET", "/", undefined, await withPin(bea))).status, 200);
});

test("only the owner deletes, with the PIN and the arcade's name exactly; anything else deletes nothing", async (t) => {
  const { query, as, withPin, ada, bea, cal, lovelaces, mine } = await setup(t);
  const { all } = await tables(query);
  const before = await mentions(query, all, mine);
  const del = async (headers: Record<string, string>, body: unknown) => request<ErrorReply>(grownup, "POST", "/delete", body, headers);

  assert.equal((await del(await as(ada), { name: "The Lovelaces" })).status, 401, "the owner without the PIN");
  assert.equal((await del(await as(ada, { "x-grownup-pin": "0000" }), { name: "The Lovelaces" })).status, 401, "a wrong PIN");
  const notOwner = await del(await withPin(cal), { name: "The Lovelaces" });
  assert.deepEqual([notOwner.status, notOwner.body.code], [403, "owner_only"], "another grown-up of it");
  for (const name of ["the lovelaces", "The Lovelace", "", " The Lovelaces ", "Bea's group", undefined, 7, null]) {
    const wrong = await del(await withPin(ada), { name });
    assert.deepEqual([wrong.status, wrong.body.code], [400, "wrong_name"], `name ${JSON.stringify(name)}`);
  }
  // Bea cannot delete the Lovelaces by naming their arcade in the header: she is not one of its grown-ups.
  const foreign = await del(await withPin(bea, { "x-arcade-id": lovelaces }), { name: "The Lovelaces" });
  assert.equal(foreign.status, 403);
  assert.equal((await request(grownup, "GET", "/delete", undefined, await withPin(ada))).status, 405);

  // (A right PIN clears the PIN's wrong-try count, as it always does.)
  assert.deepEqual({ ...(await mentions(query, all, mine)), pin_guards: 0 }, { ...before, pin_guards: 0 }, "nothing was deleted");
});

test("with sign-in off (the Mac at home) there is no deleting the arcade; the copy still downloads", async (t) => {
  const fresh = await freshDb();
  setDb(fresh.db);
  t.after(async () => {
    setDb(null);
    await fresh.close();
  });
  const home = { host: "localhost:38900", "x-schoolhouse-arcade": "1" };
  assert.equal((await request(grownup, "POST", "/pin", { pin: PIN }, home)).status, 200);
  const pin = { ...home, "x-grownup-pin": PIN };
  const [{ name }] = (await fresh.query(`select name from arcades`)) as { name: string }[];
  const refused = await request<ErrorReply>(grownup, "POST", "/delete", { name }, pin);
  assert.deepEqual([refused.status, refused.body.code], [409, "no_accounts"]);
  assert.equal(((await fresh.query(`select count(*)::int as n from arcades`)) as { n: number }[])[0].n, 1);
  const copy = await request<Reply<ArcadeExport>>(grownup, "GET", "/export", undefined, pin);
  assert.deepEqual([copy.status, copy.body.arcade.name, copy.body.players], [200, name, []]);
});
