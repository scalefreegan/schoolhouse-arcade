import assert from "node:assert/strict";
import { test } from "node:test";
import { formatReport, importHome, Refused } from "../db/import-home.mjs";
import { freshDb } from "./testdb.mjs";

// npm run db:import-home: the family's Home copied from the Mac's database
// into the hosted one. Two PGlites stand in for the two: a source holding a
// family, and a fresh target as a first deploy leaves it.

const OWNER = "6b210082-0000-4000-8000-000000000001";

async function home(query) {
  const [{ id }] = await query(`select id::text as id from arcades where kind = 'household' order by created_at, id limit 1`);
  return id;
}

/** A family like the real one: three players, rounds with answers, tickets
 *  earned and spent on a prize, badges, stars, an opened level, a PIN. */
async function seedFamily(query) {
  const arcade = await home(query);
  await query(`update arcades set pin_hash = 'scrypt$test$hash' where id = $1`, [arcade]);
  const ids = [];
  for (const [name, avatar] of [["AARON", "rex"], ["EMERSON", "robot"], ["HAWTHORN", "owl"]]) {
    const [{ id }] = await query(`insert into players (arcade_id, name, avatar, colour, created_at) values ($1, $2, $3, 'cyan', '2026-11-24T18:00:00.123456Z') returning id::text as id`, [arcade, name, avatar]);
    ids.push(id);
  }
  const [prize] = await query(`select id::text as id, name, icon, cost from prizes where arcade_id = $1 order by cost limit 1`, [arcade]);
  await query(`insert into prizes (arcade_id, name, icon, cost, retired_at) values ($1, 'Old sticker', 'star', 50, now())`, [arcade]);
  let n = 0;
  for (const id of ids) {
    for (let r = 0; r < 3; r++) {
      const [{ id: play }] = await query(
        `insert into plays (player_id, game_id, level, mode, skill, score, right_count, wrong_count, best_combo, time_ms, finished, stars, round_id, created_at)
         values ($1, 'comet-cards', 'add-5', 'blitz', 'easy', $2, 5, 1, 4, 20000, true, 1, gen_random_uuid(), now() - ($3 || ' minutes')::interval) returning id`,
        [id, 40 + r, String(++n)],
      );
      await query(`insert into answers (play_id, player_id, game_id, fact, given, correct, ms) values ($1, $2, 'comet-cards', '2+3', 5, true, 1800), ($1, $2, 'comet-cards', '4+1', 4, false, 2500)`, [play, id]);
      await query(`insert into answers (play_id, player_id, game_id, fact, given_text, correct, ms) values ($1, $2, 'sound-machine', 'chick', 'ch-i-ck', true, 3000)`, [play, id]);
      await query(`insert into ticket_events (player_id, delta, reason, play_id) values ($1, 60, 'play', $2)`, [id, play]);
    }
    await query(`insert into level_stars (player_id, game_id, level, stars) values ($1, 'comet-cards', 'add-5', 2)`, [id]);
    await query(`insert into badges_earned (player_id, badge_id) values ($1, 'first-game'), ($1, 'hot-streak')`, [id]);
  }
  await query(`insert into level_opens (player_id, game_id, level) values ($1, 'comet-cards', 'add-10')`, [ids[1]]);
  const [{ id: red }] = await query(`insert into redemptions (player_id, prize_id, prize_name, prize_icon, cost) values ($1, $2, $3, $4, $5) returning id`, [ids[0], prize.id, prize.name, prize.icon, prize.cost]);
  await query(`insert into ticket_events (player_id, delta, reason, redemption_id) values ($1, $2, 'prize', $3)`, [ids[0], -prize.cost, red]);
  await query(`insert into ticket_events (player_id, delta, reason, note) values ($1, 5, 'adjust', 'for tidying up')`, [ids[2]]);
  return { arcade, ids };
}

async function pair(t) {
  const source = await freshDb();
  const target = await freshDb();
  t.after(source.close);
  t.after(target.close);
  // The clones share Home's and the example prizes' ids; a real Mac and
  // Supabase never would. Give the target its own, as a first deploy does.
  await target.query(`update prizes set id = gen_random_uuid()`);
  return { source, target };
}

async function count(query, table) {
  const [{ n }] = await query(`select count(*)::int as n from ${table}`);
  return n;
}

test("a dry run checks everything and keeps nothing", async (t) => {
  const { source, target } = await pair(t);
  await seedFamily(source.query);
  const prizesBefore = await target.query(`select id from prizes order by id`);
  const report = await importHome({ source: source.query, target: target.query, owner: OWNER });
  assert.equal(report.committed, false);
  assert.equal(report.players.length, 3);
  assert.deepEqual(report.differences, []);
  for (const table of ["players", "plays", "answers", "ticket_events", "badges_earned", "level_stars", "level_opens", "redemptions", "arcade_members"]) assert.equal(await count(target.query, table), 0, table);
  assert.deepEqual(await target.query(`select id from prizes order by id`), prizesBefore);
  const [{ pin_hash }] = await target.query(`select pin_hash from arcades`);
  assert.equal(pin_hash, null);
  assert.ok(formatReport(report).some((l) => l.startsWith("EMERSON")));
});

test("--commit copies the family whole: every row, id, timestamp and balance, the PIN, and the owner", async (t) => {
  const { source, target } = await pair(t);
  const { ids } = await seedFamily(source.query);
  const targetHome = await home(target.query);
  await source.query(`insert into settings (key, value) values ('round_clock_key', 'the-macs-own') on conflict (key) do update set value = excluded.value`);
  const settingsBefore = await target.query(`select key, value from settings order by key`);
  const report = await importHome({ source: source.query, target: target.query, owner: OWNER, commit: true });
  assert.equal(report.committed, true);
  assert.deepEqual(report.differences, []);

  for (const [table, order] of [
    ["players", "id"],
    ["plays", "id"],
    ["answers", "id"],
    ["ticket_events", "id"],
    ["redemptions", "id"],
    ["level_stars", "player_id, game_id, level"],
    ["level_opens", "player_id, game_id, level"],
    ["badges_earned", "player_id, badge_id"],
  ]) {
    const rows = async (q) => (await q(`select (to_jsonb(t) - 'arcade_id')::text as j from ${table} t order by ${order}`)).map((r) => r.j);
    assert.deepEqual(await rows(target.query), await rows(source.query), table);
  }
  const balances = async (q) => q(`select player_id::text as p, sum(delta)::int as s from ticket_events group by 1 order by 1`);
  assert.deepEqual(await balances(target.query), await balances(source.query));
  // The family's shelf replaced the target's examples.
  const shelf = async (q) => (await q(`select id::text, name, cost, retired_at is not null as retired from prizes order by id`)).map((r) => JSON.stringify(r));
  assert.deepEqual(await shelf(target.query), await shelf(source.query));
  assert.ok((await target.query(`select 1 from players where arcade_id <> $1`, [targetHome])).length === 0);
  const [arc] = await target.query(`select pin_hash, consent_at is not null as consented from arcades where id = $1`, [targetHome]);
  assert.equal(arc.pin_hash, "scrypt$test$hash");
  assert.equal(arc.consented, true);
  assert.deepEqual(await target.query(`select user_id::text as u, role from arcade_members`), [{ u: OWNER, role: "owner" }]);
  // The settings (the round clocks' key) stay behind.
  assert.deepEqual(await target.query(`select key, value from settings order by key`), settingsBefore);

  // The sequences moved past the copied ids: a new round inserts.
  const [{ id: play }] = await target.query(
    `insert into plays (player_id, game_id, level, mode, skill, score, right_count, wrong_count, best_combo, time_ms, finished, round_id) values ($1, 'comet-cards', 'add-5', 'blitz', 'easy', 1, 1, 0, 1, 1000, true, gen_random_uuid()) returning id`,
    [ids[0]],
  );
  const [{ m }] = await source.query(`select max(id)::int as m from plays`);
  assert.ok(Number(play) > m);
  await target.query(`insert into ticket_events (player_id, delta, reason, play_id) values ($1, 1, 'play', $2)`, [ids[0], play]);
  await target.query(`insert into answers (play_id, player_id, game_id, fact, given, correct, ms) values ($1, $2, 'comet-cards', '1+1', 2, true, 900)`, [play, ids[0]]);
});

test("a target whose Home already has a family is refused, untouched", async (t) => {
  const { source, target } = await pair(t);
  await seedFamily(source.query);
  await target.query(`insert into players (arcade_id, name, avatar) values ($1, 'SOMEONE', 'cat')`, [await home(target.query)]);
  await assert.rejects(importHome({ source: source.query, target: target.query, owner: OWNER, commit: true }), (e) => e instanceof Refused && /not empty/.test(e.message));
  assert.equal(await count(target.query, "players"), 1);
});

test("different migrations on the two are refused", async (t) => {
  const { source, target } = await pair(t);
  await seedFamily(source.query);
  await target.query(`delete from drizzle.__drizzle_migrations where id = (select max(id) from drizzle.__drizzle_migrations)`);
  await assert.rejects(importHome({ source: source.query, target: target.query, owner: OWNER, commit: true }), (e) => e instanceof Refused && /target database is not current/.test(e.message));
  assert.equal(await count(target.query, "players"), 0);
});

test("no owner, or not a user id, is refused", async (t) => {
  const { source, target } = await pair(t);
  await seedFamily(source.query);
  for (const owner of [undefined, "", "aaron", "6b210082"]) {
    await assert.rejects(importHome({ source: source.query, target: target.query, owner, commit: true }), (e) => e instanceof Refused && /--owner/.test(e.message));
  }
  assert.equal(await count(target.query, "players"), 0);
});

test("an owner who already has an arcade with players is refused", async (t) => {
  const { source, target } = await pair(t);
  await seedFamily(source.query);
  const [{ id }] = await target.query(`insert into arcades (kind, name, created_at) values ('household', 'Theirs', now() + interval '1 day') returning id::text as id`);
  await target.query(`insert into arcade_members (arcade_id, user_id, role) values ($1, $2, 'owner')`, [id, OWNER]);
  await target.query(`insert into players (arcade_id, name, avatar) values ($1, 'KID', 'cat')`, [id]);
  await assert.rejects(importHome({ source: source.query, target: target.query, owner: OWNER, commit: true }), (e) => e instanceof Refused && /already belongs/.test(e.message));
});

test("the same database as source and target is refused", async (t) => {
  const { source } = await pair(t);
  await seedFamily(source.query);
  await assert.rejects(importHome({ source: source.query, target: source.query, owner: OWNER, commit: true }), (e) => e instanceof Refused && /same database/.test(e.message));
  assert.equal(await count(source.query, "players"), 3);
});
