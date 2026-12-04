import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { compareSnapshots, isScratch, LIVE_DATABASE, pgRestoreCandidates, rehearse, scratchName, SCRATCH_PREFIX, snapshot } from "../db/check-migration.mjs";
import { applyMigrations, migrationsOnDisk } from "../db/migrations.mjs";

// npm run db:check-migration: the rehearsal of pending migrations on a copy
// of the family's data. What can run without a Postgres server runs here:
// the scratch-name guard, the comparison, and the rehearsal itself on a
// PGlite holding a family from before the newest migrations.

test("a scratch name is always a scratch name, and the live database never is", () => {
  const n = scratchName(new Date("2026-12-04T10:30:01.123Z"), 42);
  assert.equal(n, `${SCRATCH_PREFIX}20261204t103001_42`);
  assert.ok(isScratch(n));
  assert.ok(!isScratch(LIVE_DATABASE));
  assert.ok(!isScratch("schoolhouse_arcade_scratch"));
  assert.ok(!isScratch(`${SCRATCH_PREFIX}x"; drop database schoolhouse_arcade; --`));
  assert.ok(!isScratch(undefined));
});

test("compareSnapshots names every changed number, lost player and new player, by id", () => {
  const before = new Map([
    ["a", { tickets: "10", plays: "2" }],
    ["b", { tickets: "5", plays: "1" }],
  ]);
  assert.deepEqual(compareSnapshots(before, new Map(before)), []);
  const after = new Map([
    ["a", { tickets: "9", plays: "2" }],
    ["c", { tickets: "0", plays: "0" }],
  ]);
  assert.deepEqual(compareSnapshots(before, after), ["player a: tickets 10 -> 9", "player b is gone", "player c appeared"]);
});

test("pg_restore is looked for on PATH, then in the Homebrew directories", () => {
  const found = pgRestoreCandidates({ PATH: "/x/bin:/y/bin" }, (p) => p === "/y/bin/pg_restore" || p === "/opt/homebrew/opt/postgresql@17/bin/pg_restore");
  assert.deepEqual(found, ["/y/bin/pg_restore", "/opt/homebrew/opt/postgresql@17/bin/pg_restore"]);
});

test("rehearse applies what is pending to a family's data and finds every number unchanged", async (t) => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  const query = async (text, params) => (await pg.query(text, params)).rows;
  const disk = migrationsOnDisk();
  // A family's database from before arcades (0006): the shape the real one had.
  const at = disk.findIndex((m) => m.sql.join("").includes('CREATE TABLE "arcades"'));
  assert.ok(at > 0);
  await applyMigrations(query, disk.slice(0, at));
  const [{ id }] = await query("insert into players (name, avatar) values ('Em', 'rex') returning id");
  const [{ id: play }] = await query(
    "insert into plays (player_id, game_id, level, mode, skill, score, right_count, wrong_count, best_combo, time_ms, finished, stars, round_id) values ($1, 'comet-cards', 'add-5', 'blitz', 'easy', 50, 5, 0, 5, 20000, true, 1, gen_random_uuid()) returning id",
    [id],
  );
  await query("insert into answers (play_id, player_id, game_id, fact, given, correct, ms) values ($1, $2, 'comet-cards', '2+3', 5, true, 2000)", [play, id]);
  await query("insert into level_stars (player_id, game_id, level, stars) values ($1, 'comet-cards', 'add-5', 1)", [id]);
  await query("insert into badges_earned (player_id, badge_id) values ($1, 'first-game')", [id]);
  await query("insert into ticket_events (player_id, delta, reason, play_id) values ($1, 60, 'play', $2)", [id, play]);
  const before = await snapshot(query);
  assert.deepEqual(before.get(id), { tickets: "60", plays: "1", answers: "1", stars: "1", badges: "1", handovers: "0" });

  const result = await rehearse(query, disk);
  assert.equal(result.applied.length, disk.length - at);
  assert.equal(result.players, 1);
  assert.deepEqual(result.differences, []);
  assert.equal(result.state.status, "current");
});

test("rehearse reports a migration that would change a ledger", async (t) => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  const query = async (text, params) => (await pg.query(text, params)).rows;
  const disk = migrationsOnDisk();
  await applyMigrations(query, disk);
  const [{ id: arcade }] = await query("select id from arcades limit 1");
  const [{ id }] = await query("insert into players (name, avatar, arcade_id) values ('Em', 'rex', $1) returning id", [arcade]);
  await query("insert into ticket_events (player_id, delta, reason, note) values ($1, 10, 'adjust', 'x')", [id]);
  // A bad migration: it deletes a ledger row.
  const bad = { sql: ["delete from ticket_events"], folderMillis: Date.now() + 1e9, hash: "bad-migration-for-test" };
  const result = await rehearse(query, [...disk, bad]);
  assert.deepEqual(result.differences, [`player ${id}: tickets 10 -> 0`]);
});
