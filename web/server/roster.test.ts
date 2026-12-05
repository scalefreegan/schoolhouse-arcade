import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { MAX_PLAYERS, looksFor, rosterFrom } from "../shared/roster.ts";
import type { ErrorReply, GrownupReply, LevelState, Player, PlayersReply, RosterReply } from "../shared/wire.ts";
import { createArcade, homeArcade } from "../../scripts/db/arcades.ts";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { wrap } from "./api.ts";
import { setArcadeResolver } from "./arcade.ts";
import { setDb } from "./db.ts";
import { handleGrownup } from "./grownup.ts";
import { handlePlayers } from "./players.ts";
import { request } from "./testhttp.ts";

// A roster: a grown-up adds a whole group's players at once, behind the PIN
// (POST /api/grownup/players), through the real routes on an in-process PGlite.

const players = wrap(handlePlayers);
const grownup = wrap(handleGrownup);
type Reply<T> = T & ErrorReply;
const ARCADE_HEADER = "x-test-arcade";
const PIN = "4821";

async function arcade(t: { after: (fn: () => unknown) => void }) {
  const fresh = await freshDb();
  setDb(fresh.db);
  const home = (await homeArcade(fresh.db))!;
  const club = (await createArcade(fresh.db, { kind: "household", name: "Chess Club", owner: randomUUID() })).id;
  setArcadeResolver(async (req) => {
    const named = req.headers[ARCADE_HEADER];
    return typeof named === "string" ? named : home;
  });
  t.after(async () => {
    setArcadeResolver(null);
    setDb(null);
    await fresh.close();
  });
  const as = (a: string, pin = true): Record<string, string> => ({ host: "localhost:38900", "x-schoolhouse-arcade": "1", [ARCADE_HEADER]: a, ...(pin ? { "x-grownup-pin": PIN } : {}) });
  for (const a of [home, club]) assert.equal((await request(grownup, "POST", "/pin", { pin: PIN }, as(a, false))).status, 200);
  const add = (a: string, body: unknown) => request<Reply<RosterReply>>(grownup, "POST", "/players", body, as(a));
  const picker = async (a: string) => (await request<PlayersReply>(players, "GET", "/", undefined, as(a, false))).body.players;
  return { ...fresh, home, club, as, add, picker };
}

/** What the screen sends for a typed list: each name with the look it was shown with. */
const inputs = (text: string, taken: Player[] = []) => {
  const { names } = rosterFrom(text);
  const looks = looksFor(names.length, taken);
  return names.map((name, i) => ({ name, ...looks[i] }));
};

test("a grown-up adds a group at once: everyone joins, in the order typed, each with their look, and only in that arcade", async (t) => {
  const { home, club, add, picker, as } = await arcade(t);
  const names = Array.from({ length: 24 }, (_, i) => `Kid ${i + 1}`);
  const sent = await add(club, { players: inputs(names.join("\n")) });
  assert.equal(sent.status, 201);
  assert.deepEqual(sent.body.players.map((p) => p.name), names);
  const seen = await picker(club);
  assert.deepEqual(seen.map((p) => p.name), names, "the picker keeps the order typed");
  assert.equal(new Set(seen.map((p) => `${p.avatar}/${p.colour}`)).size, 24, "no two look alike");
  assert.deepEqual(await picker(home), [], "the other arcade has nobody new");
  // Grown-ups shows them all, each with every level and no tickets yet.
  const all = (await request<GrownupReply>(grownup, "GET", "/", undefined, as(club))).body.players;
  assert.deepEqual(all.map((p) => [p.name, p.tickets]), names.map((n) => [n, 0]));
  assert.ok(all.every((p) => p.levels.length > 0 && p.levels.some((l) => l.open)));
  // A second group joins after the first, with looks nobody has yet.
  const more = await add(club, { players: inputs("Pip, Max", seen) });
  assert.equal(more.status, 201);
  const after = await picker(club);
  assert.deepEqual(after.slice(-2).map((p) => p.name), ["Pip", "Max"]);
  assert.equal(new Set(after.map((p) => `${p.avatar}/${p.colour}`)).size, 26);
});

test("a roster is all or none: one bad player, or one too many for the arcade, and nobody is added", async (t) => {
  const { club, add, picker, query } = await arcade(t);
  const ok = { name: "Pip", avatar: "rex", colour: "green" };
  const refused: [unknown, number, RegExp][] = [
    [{}, 400, /players to add/],
    [{ players: [] }, 400, /players to add/],
    [{ players: "Pip" }, 400, /players to add/],
    [{ players: [ok, null] }, 400, /Player 2/],
    [{ players: [ok, { name: "Waytoolongname", avatar: "rex" }] }, 400, /Player 2: A player needs a name/],
    [{ players: [ok, { name: "", avatar: "rex" }] }, 400, /Player 2/],
    [{ players: [{ name: "Max", avatar: "dragon" }, ok] }, 400, /Player 1: Pick one of the characters/],
    [{ players: [ok, { name: "Max", avatar: "nova" }] }, 400, /Player 2: Pick one of the characters/], // an old id is not offered
    [{ players: [ok, { name: "Max", avatar: "rex", colour: "silver" }] }, 400, /Player 2: Pick one of that character's colours/],
    [{ players: Array.from({ length: MAX_PLAYERS + 1 }, () => ok) }, 400, new RegExp(`up to ${MAX_PLAYERS}`)],
  ];
  for (const [body, status, why] of refused) {
    const sent = await add(club, body);
    assert.equal(sent.status, status, JSON.stringify(body).slice(0, 80));
    assert.match(sent.body.error, why);
  }
  assert.deepEqual(await picker(club), []);

  // Room for exactly what is left, and not one more.
  assert.equal((await add(club, { players: Array.from({ length: MAX_PLAYERS - 3 }, (_, i) => ({ ...ok, name: `P${i}` })) })).status, 201);
  const over = await add(club, { players: [ok, ok, ok, ok] });
  assert.equal(over.status, 409);
  assert.match(over.body.error, /room for 3 more/);
  assert.equal((await picker(club)).length, MAX_PLAYERS - 3, "none of the four joined");
  assert.equal((await add(club, { players: [ok, ok, ok] })).status, 201);
  const full = await add(club, { players: [ok] });
  assert.equal(full.status, 409);
  assert.match(full.body.error, /Retire one/);
  // A retired player makes room again.
  const [first] = await picker(club);
  await query("update players set retired_at = now() where id = $1", [first.id]);
  assert.equal((await add(club, { players: [ok] })).status, 201);
  assert.equal((await picker(club)).length, MAX_PLAYERS);
});

test("a roster needs the PIN, and only POST adds one", async (t) => {
  const { club, as, picker } = await arcade(t);
  const body = { players: [{ name: "Pip", avatar: "rex" }] };
  assert.equal((await request(grownup, "POST", "/players", body, as(club, false))).status, 401);
  assert.equal((await request(grownup, "POST", "/players", body, { ...as(club, false), "x-grownup-pin": "0000" })).status, 401);
  assert.equal((await request(grownup, "GET", "/players", undefined, as(club))).status, 405);
  assert.deepEqual(await picker(club), []);
});

test("Grown-ups shows each arcade its own players' stars and opened levels, the same as opening a level answers", async (t) => {
  const { home, club, as, add, query } = await arcade(t);
  const one = async (a: string, name: string) => (await add(a, { players: [{ name, avatar: "rex" }] })).body.players[0].id;
  const pip = await one(home, "Pip");
  const max = await one(club, "Max");
  await one(club, "Roo"); // no stars, nothing opened
  const gone = await one(club, "Zed");
  // Pip has three stars on the first level; Max one, and a level a grown-up opens by hand.
  await query("insert into level_stars (player_id, game_id, level, stars) values ($1, 'comet-cards', 'add-5', 3), ($2, 'comet-cards', 'add-5', 1), ($3, 'comet-cards', 'add-5', 2)", [pip, max, gone]);
  const opened = await request<{ levels: LevelState[] } & ErrorReply>(grownup, "POST", "/levels", { playerId: max, gameId: "comet-cards", level: "big-20" }, as(club));
  assert.equal(opened.status, 201);
  await query("update players set retired_at = now() where id = $1", [gone]);

  const seen = async (a: string) => (await request<GrownupReply>(grownup, "GET", "/", undefined, as(a))).body.players;
  const [homeSeen, clubSeen] = [await seen(home), await seen(club)];
  assert.deepEqual(homeSeen.map((p) => p.name), ["Pip"]);
  assert.deepEqual(clubSeen.map((p) => p.name), ["Max", "Roo"], "a retired player is not shown");
  const level = (levels: LevelState[], id: string) => levels.find((l) => l.gameId === "comet-cards" && l.level === id)!;

  // Read all at once, Max's levels are what opening one answered for him alone.
  assert.deepEqual(clubSeen[0].levels, opened.body.levels);
  assert.deepEqual([level(clubSeen[0].levels, "add-5").stars, level(clubSeen[0].levels, "big-20").open], [1, true]);
  // Pip's stars are Pip's, and Max's opened level is not open for Pip or for Roo.
  assert.deepEqual([level(homeSeen[0].levels, "add-5").stars, level(homeSeen[0].levels, "big-20").open], [3, false]);
  assert.deepEqual([level(clubSeen[1].levels, "add-5").stars, level(clubSeen[1].levels, "big-20").open], [0, false]);
  assert.ok(level(clubSeen[1].levels, "add-5").open, "the first level is open to someone who has not played");
  assert.equal(clubSeen[1].levels.length, clubSeen[0].levels.length, "every level of every game, stars or none");
});
