import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { applyMigrations, migrationsOnDisk } from "../db/migrations.mjs";

// Migration 0006 on a database that already holds a family's arcade: the
// real one does. Everything lands in one household, Home, untouched.

test("0006 puts every player, prize and the PIN into Home, and changes no ledger row, play, star, badge or hand-over", async (t) => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  const query = async (text, params) => (await pg.query(text, params)).rows;
  const disk = migrationsOnDisk();
  const at = disk.findIndex((m) => m.sql.join("").includes('CREATE TABLE "arcades"'));
  assert.ok(at > 0, "0006_arcades is on disk");
  await applyMigrations(query, disk.slice(0, at));

  // A family: two players (one retired), plays, stars, badges, a level opened
  // by hand, a ledger, a hand-over, a prize of their own and one retired, a
  // PIN and a round-clock key.
  const [{ id: em }] = await query("insert into players (name, avatar, colour) values ('Em', 'rex', 'blue') returning id");
  const [{ id: al }] = await query("insert into players (name, avatar, retired_at) values ('Al', 'gizmo', now()) returning id");
  const play = "insert into plays (player_id, game_id, level, mode, skill, score, right_count, wrong_count, best_combo, time_ms, finished, stars, round_id) values ($1, 'comet-cards', 'add-5', 'blitz', 'easy', $2, 10, 0, 10, 25000, true, 2, gen_random_uuid()) returning id";
  const [{ id: p1 }] = await query(play, [em, 120]);
  const [{ id: p2 }] = await query(play, [al, 80]);
  await query("insert into answers (play_id, player_id, game_id, fact, given, correct, ms) values ($1, $2, 'comet-cards', '2+3', 5, true, 2500)", [p1, em]);
  await query("insert into level_stars (player_id, game_id, level, stars) values ($1, 'comet-cards', 'add-5', 2), ($2, 'comet-cards', 'add-5', 2)", [em, al]);
  await query("insert into badges_earned (player_id, badge_id) values ($1, 'first-game'), ($2, 'first-game')", [em, al]);
  await query("insert into level_opens (player_id, game_id, level) values ($1, 'comet-cards', 'add-10')", [em]);
  await query("insert into prizes (name, icon, cost) values ('Park trip', 'star', 700)");
  await query("update prizes set retired_at = now() where name = 'An ice cream'");
  const [{ id: candy }] = await query("select id from prizes where name = 'A candy'");
  const [{ id: handed }] = await query("insert into redemptions (player_id, prize_id, prize_name, prize_icon, cost) values ($1, $2, 'A candy', 'candy', 100) returning id", [em, candy]);
  await query("insert into ticket_events (player_id, delta, reason, play_id) values ($1, 150, 'play', $2), ($3, 90, 'play', $4)", [em, p1, al, p2]);
  await query("insert into ticket_events (player_id, delta, reason, note) values ($1, 25, 'adjust', 'chores')", [em]);
  await query("insert into ticket_events (player_id, delta, reason, redemption_id) values ($1, -100, 'prize', $2)", [em, handed]);
  const PIN_HASH = "scrypt$00112233445566778899aabbccddeeff$" + "ab".repeat(32);
  await query("insert into settings (key, value) values ('grownup_pin', $1), ('round_clock_key', $2)", [PIN_HASH, "cd".repeat(32)]);

  const UNTOUCHED = {
    ledger: "select id, player_id, delta, reason, play_id, redemption_id, note, created_at from ticket_events order by id",
    balances: "select player_id, sum(delta)::int as n from ticket_events group by player_id order by player_id",
    plays: "select * from plays order by id",
    answers: "select * from answers order by id",
    stars: "select * from level_stars order by player_id",
    badges: "select * from badges_earned order by player_id",
    opens: "select * from level_opens",
    handed: "select * from redemptions order by id",
    players: "select id, name, avatar, colour, created_at, retired_at from players order by created_at, id",
    prizes: "select id, name, icon, cost, badge, created_at, retired_at from prizes order by created_at, id",
  };
  const before = {};
  for (const [k, sql] of Object.entries(UNTOUCHED)) before[k] = await query(sql);

  await applyMigrations(query, disk);

  for (const [k, sql] of Object.entries(UNTOUCHED)) assert.deepEqual(await query(sql), before[k], k);
  const arcades = await query("select id, kind, name, pin_hash from arcades");
  assert.equal(arcades.length, 1);
  const [home] = arcades;
  assert.deepEqual([home.kind, home.name, home.pin_hash], ["household", "Home", PIN_HASH], "the PIN moves onto Home");
  assert.deepEqual(await query("select count(*)::int as n from players where arcade_id is distinct from $1", [home.id]), [{ n: 0 }]);
  assert.deepEqual(await query("select count(*)::int as n from prizes where arcade_id is distinct from $1", [home.id]), [{ n: 0 }]);
  assert.deepEqual(await query("select key from settings order by key"), [{ key: "round_clock_key" }], "the PIN leaves settings; the clock key stays");
  assert.deepEqual(await query("select count(*)::int as n from arcade_members"), [{ n: 0 }], "nobody signs in to Home until the family moves");

  // From now on a player and a prize must belong to an arcade.
  await assert.rejects(query("insert into players (name, avatar) values ('Max', 'rex')"), /arcade_id/);
  await assert.rejects(query("insert into prizes (name, icon, cost) values ('Kite', 'star', 50)"), /arcade_id/);
  // Deleting an arcade takes everything of it.
  await query("delete from arcades where id = $1", [home.id]);
  assert.deepEqual(
    await query("select (select count(*)::int from players) + (select count(*)::int from plays) + (select count(*)::int from answers) + (select count(*)::int from ticket_events) + (select count(*)::int from redemptions) + (select count(*)::int from prizes) + (select count(*)::int from level_stars) + (select count(*)::int from badges_earned) + (select count(*)::int from level_opens) as left"),
    [{ left: 0 }],
  );
});

test("on a new database 0006 makes Home with the three example prizes and no PIN", async (t) => {
  const pg = await PGlite.create();
  t.after(() => pg.close());
  const query = async (text, params) => (await pg.query(text, params)).rows;
  await applyMigrations(query);
  assert.deepEqual(await query("select kind, name, pin_hash from arcades"), [{ kind: "household", name: "Home", pin_hash: null }]);
  assert.deepEqual((await query("select p.name from prizes p join arcades a on a.id = p.arcade_id order by p.cost")).map((r) => r.name), ["A candy", "An ice cream", "A new video game"]);
});
