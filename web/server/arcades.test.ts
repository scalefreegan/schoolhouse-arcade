import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { answerOf, parseFact } from "../shared/comet/facts.ts";
import type { AnswerInput } from "../shared/play.ts";
import type { BoardReply, CounterReply, ErrorReply, GrownupReply, PinState, PlayReply, Player, PlayersReply } from "../shared/wire.ts";
import { createArcade, homeArcade } from "../../scripts/db/arcades.ts";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { wrap } from "./api.ts";
import { setArcadeResolver } from "./arcade.ts";
import { readClock, startClock } from "./clock.ts";
import { handleCounter } from "./counter.ts";
import { rawDb, setDb } from "./db.ts";
import { handleGrownup } from "./grownup.ts";
import { handlePlayers } from "./players.ts";
import { handlePlays } from "./plays.ts";
import { playedClock, request, type Sent } from "./testhttp.ts";

// Two arcades in one database, a household and a classroom, played against
// each other through the real routes: neither can see, play as, pay, hand a
// prize to, open a level for or retire the other's player, and each has its
// own shelf, PIN, ledger and high score tables.

const plays = wrap(handlePlays);
const players = wrap(handlePlayers);
const counter = wrap(handleCounter);
const grownup = wrap(handleGrownup);

const right = (fact: string, ms = 2500): AnswerInput => ({ fact, given: answerOf(parseFact(fact)!), ms });
const many = (n: number, make: () => AnswerInput) => Array.from({ length: n }, make);
type Reply<T> = T & ErrorReply;

/** In these tests a request names its arcade in a header; the default (no header) is Home. */
const ARCADE_HEADER = "x-test-arcade";

async function twoArcades(t: { after: (fn: () => unknown) => void }) {
  const fresh = await freshDb();
  setDb(fresh.db);
  const home = (await homeArcade(fresh.db))!;
  const school = (await createArcade(fresh.db, { kind: "classroom", name: "Room 4", owner: randomUUID() })).id;
  setArcadeResolver(async (req) => {
    const named = req.headers[ARCADE_HEADER];
    return typeof named === "string" ? named : home;
  });
  t.after(async () => {
    setArcadeResolver(null);
    setDb(null);
    await fresh.close();
  });
  const as = (arcade: string, pin?: string): Record<string, string> => ({ host: "localhost:38900", "x-schoolhouse-arcade": "1", [ARCADE_HEADER]: arcade, ...(pin ? { "x-grownup-pin": pin } : {}) });
  const PINS: Record<string, string> = { [home]: "4821", [school]: "7350" };
  for (const a of [home, school]) assert.equal((await request(grownup, "POST", "/pin", { pin: PINS[a] }, as(a))).status, 200);
  const g = (a: string) => as(a, PINS[a]);
  const join = async (a: string, name: string) => (await request<Player>(players, "POST", "/", { name, avatar: "rex" }, as(a))).body.id;
  const play = async (a: string, playerId: string, answers: AnswerInput[]): Promise<Sent<Reply<PlayReply>>> => {
    const roundId = randomUUID();
    return request<Reply<PlayReply>>(plays, "POST", "/", { playerId, gameId: "comet-cards", roundId, clock: await playedClock(playerId, roundId, answers), level: "add-5", mode: "blitz", skill: "easy", answers }, as(a));
  };
  return { ...fresh, home, school, as, g, PINS, join, play };
}

test("an arcade sees only its own players, and another arcade's player is one that does not exist", async (t) => {
  const { home, school, as, g, join, play, query } = await twoArcades(t);
  const em = await join(home, "Em");
  const zoe = await join(school, "Zoe");
  const list = async (a: string) => (await request<PlayersReply>(players, "GET", "/", undefined, as(a))).body.players.map((p) => p.name);
  assert.deepEqual(await list(home), ["Em"]);
  assert.deepEqual(await list(school), ["Zoe"]);

  // From the classroom, Em is nobody, by every route that names a player.
  const missing = (r: Sent<unknown>, what: string) => assert.deepEqual([r.status, (r.body as ErrorReply).error], [404, "no such player"], what);
  missing(await request(players, "PATCH", `/${em}`, { name: "Emma" }, as(school)), "rename");
  missing(await request(plays, "POST", "/start", { playerId: em, gameId: "comet-cards", roundId: randomUUID() }, as(school)), "start a round");
  missing(await play(school, em, many(5, () => right("2+3"))), "post a round");
  missing(await request(plays, "GET", `/progress?player=${em}&game=comet-cards`, undefined, as(school)), "progress");
  missing(await request(counter, "GET", `/?player=${em}`, undefined, as(school)), "the Prize Counter");
  missing(await request(grownup, "POST", "/tickets", { playerId: em, delta: 50, note: "x" }, g(school)), "adjust tickets");
  missing(await request(grownup, "POST", "/levels", { playerId: em, gameId: "comet-cards", level: "add-10" }, g(school)), "open a level");
  missing(await request(grownup, "DELETE", `/players/${em}`, undefined, g(school)), "retire");
  missing(await request(grownup, "PATCH", `/players/${em}`, { name: "Emma" }, g(school)), "a grown-up renames");
  missing(await request(grownup, "PATCH", `/players/${em}`, { avatar: "bolt", colour: "gold" }, g(school)), "a grown-up changes the character");
  const homeCandy = (await request<CounterReply>(counter, "GET", `/?player=${em}`, undefined, as(home))).body.prizes.find((p) => p.name === "A candy")!;
  missing(await request(grownup, "POST", "/redeem", { playerId: em, prizeId: homeCandy.id }, g(school)), "hand a prize over");

  // Nothing was written for Em by any of that.
  assert.deepEqual(await query("select (select count(*)::int from plays) as plays, (select count(*)::int from ticket_events) as lines, (select count(*)::int from level_opens) as opens, (select count(*)::int from players where retired_at is not null) as retired"), [{ plays: 0, lines: 0, opens: 0, retired: 0 }]);
  assert.equal((await request(players, "PATCH", `/${zoe}`, { name: "Zoey" }, as(school))).status, 200);
});

test("each arcade has its own shelf: another arcade's prize cannot be changed, retired or handed over", async (t) => {
  const { home, school, g, join } = await twoArcades(t);
  const zoe = await join(school, "Zoe");
  const shelf = async (a: string) => (await request<GrownupReply>(grownup, "GET", "/", undefined, g(a))).body.prizes;
  const homeShelf = await shelf(home);
  const schoolShelf = await shelf(school);
  assert.deepEqual(schoolShelf.map((p) => p.name), homeShelf.map((p) => p.name), "a new arcade starts with the same examples");
  assert.equal(new Set([...homeShelf, ...schoolShelf].map((p) => p.id)).size, 6, "but its own rows");

  const theirs = homeShelf[0];
  assert.equal((await request(grownup, "PATCH", `/prizes/${theirs.id}`, { name: "Mine now", icon: "candy", cost: 1 }, g(school))).status, 404);
  assert.equal((await request(grownup, "DELETE", `/prizes/${theirs.id}`, undefined, g(school))).status, 404);
  await request(grownup, "POST", "/tickets", { playerId: zoe, delta: 500, note: "start" }, g(school));
  const handed = await request<ErrorReply>(grownup, "POST", "/redeem", { playerId: zoe, prizeId: theirs.id }, g(school));
  assert.equal(handed.status, 404);
  assert.deepEqual((await shelf(home)).map((p) => [p.id, p.name, p.cost]), homeShelf.map((p) => [p.id, p.name, p.cost]));

  // Its own prize, it can.
  const ice = schoolShelf.find((p) => p.name === "An ice cream")!;
  assert.equal((await request(grownup, "POST", "/redeem", { playerId: zoe, prizeId: ice.id }, g(school))).status, 201);
  assert.equal((await request(grownup, "POST", "/prizes", { name: "A sticker", icon: "gift", cost: 20 }, g(school))).status, 201);
  assert.equal((await shelf(school)).length, 4);
  assert.equal((await shelf(home)).length, 3);
});

test("each arcade has its own PIN; one arcade's PIN opens nothing in another", async (t) => {
  const { home, school, as, PINS } = await twoArcades(t);
  assert.equal((await request(grownup, "GET", "/", undefined, as(school, PINS[school]))).status, 200);
  assert.equal((await request(grownup, "GET", "/", undefined, as(school, PINS[home]))).status, 401);
  assert.equal((await request(grownup, "GET", "/", undefined, as(home, PINS[school]))).status, 401);
  // Changing one leaves the other.
  assert.equal((await request(grownup, "POST", "/pin", { pin: "1111" }, as(school, PINS[school]))).status, 200);
  assert.equal((await request(grownup, "GET", "/", undefined, as(home, PINS[home]))).status, 200);
  // A new arcade without a PIN says so, whatever its neighbours have.
  const third = (await createArcade(rawDb(), { kind: "household", name: "Gran's" })).id;
  assert.deepEqual((await request<PinState>(grownup, "GET", "/pin", undefined, as(third))).body.set, false);
});

test("high score tables, balances, the ledger and hand-overs are each arcade's own", async (t) => {
  const { home, school, as, g, join, play } = await twoArcades(t);
  const em = await join(home, "Em");
  const zoe = await join(school, "Zoe");
  const best = await play(school, zoe, many(16, () => right("2+3")));
  const less = await play(home, em, many(8, () => right("2+3")));
  assert.deepEqual([best.status, less.status], [201, 201]);
  assert.equal(less.body.rank, 1, "Em is top of Home's table though Zoe scored more");
  assert.deepEqual(less.body.board.rows.map((r) => r.name), ["Em"]);
  const boardOf = async (a: string) => (await request<BoardReply>(plays, "GET", "/board?game=comet-cards&level=add-5&mode=blitz&skill=easy", undefined, as(a))).body.rows.map((r) => r.name);
  assert.deepEqual(await boardOf(home), ["Em"]);
  assert.deepEqual(await boardOf(school), ["Zoe"]);

  const all = async (a: string) => (await request<GrownupReply>(grownup, "GET", "/", undefined, g(a))).body;
  const [h, s] = [await all(home), await all(school)];
  assert.deepEqual(h.players.map((p) => [p.name, p.tickets]), [["Em", less.body.tickets.balance]]);
  assert.deepEqual(s.players.map((p) => [p.name, p.tickets]), [["Zoe", best.body.tickets.balance]]);
  assert.ok(h.ledger.length > 0 && h.ledger.every((l) => l.playerId === em));
  assert.ok(s.ledger.length > 0 && s.ledger.every((l) => l.playerId === zoe));
  const candy = s.prizes.find((p) => p.name === "A candy")!;
  await request(grownup, "POST", "/tickets", { playerId: zoe, delta: 100, note: "start" }, g(school));
  assert.equal((await request(grownup, "POST", "/redeem", { playerId: zoe, prizeId: candy.id }, g(school))).status, 201);
  assert.deepEqual((await all(home)).handed, []);
  assert.deepEqual((await all(school)).handed.map((x) => x.player), ["Zoe"]);
});

test("with ARCADE_CLOCK_SECRET set, round clocks are signed with it, not a key in the database", async (t) => {
  const { db, query } = await twoArcades(t);
  const was = process.env.ARCADE_CLOCK_SECRET;
  t.after(() => {
    if (was === undefined) delete process.env.ARCADE_CLOCK_SECRET;
    else process.env.ARCADE_CLOCK_SECRET = was;
  });
  const round = { playerId: randomUUID(), gameId: "comet-cards", roundId: randomUUID() };
  process.env.ARCADE_CLOCK_SECRET = "ab".repeat(32);
  const clock = await startClock(db, round);
  assert.ok(await readClock(db, clock, round));
  assert.deepEqual(await query("select key from settings where key = 'round_clock_key'"), [], "no key was made");
  process.env.ARCADE_CLOCK_SECRET = "cd".repeat(32);
  assert.equal(await readClock(db, clock, round), null, "another secret does not read it");
  process.env.ARCADE_CLOCK_SECRET = "too short";
  await assert.rejects(startClock(db, round), /ARCADE_CLOCK_SECRET/);
});

