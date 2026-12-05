import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { AnswerInput } from "../shared/play.ts";
import type { CounterReply, ErrorReply, GrownupSpellingReply, HiveReply, PlayReply, Player, ProgressReply } from "../shared/wire.ts";
import { createArcade, homeArcade } from "../../scripts/db/arcades.ts";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { wrap } from "./api.ts";
import { setArcadeResolver } from "./arcade.ts";
import { handleCounter } from "./counter.ts";
import { setDb } from "./db.ts";
import { handleGrownup } from "./grownup.ts";
import { handlePlayers } from "./players.ts";
import { handlePlays } from "./plays.ts";
import { setSpeech } from "./speech.ts";
import { handleSpelling } from "./spelling.ts";
import { playedClock, request } from "./testhttp.ts";

// Spelling Hive through the real routes and a real (in-process) database:
// a play is judged against the player's own list, and moves its words on
// their ladders with the play or not at all. The voice is a stand-in.

const GAME = "spelling-hive";
const CONFIG = { level: "list", mode: "practice", skill: "hive" };
const PIN = "4821";
const ARCADE_HEADER = "x-test-arcade";
const plays = wrap(handlePlays);
const players = wrap(handlePlayers);
const grownup = wrap(handleGrownup);
const spelling = wrap(handleSpelling);
const counter = wrap(handleCounter);
type Reply<T> = T & ErrorReply;

const WEEK = ["their", "there", "two", "friend"];

async function arcade(t: { after: (fn: () => unknown) => void }) {
  const fresh = await freshDb();
  setDb(fresh.db);
  setSpeech(async (say) => new TextEncoder().encode(`mp3:${say.text}`));
  // The key of whoever runs the tests must never be used by one.
  const kept = { key: process.env.AZURE_SPEECH_KEY, region: process.env.AZURE_SPEECH_REGION };
  delete process.env.AZURE_SPEECH_KEY;
  delete process.env.AZURE_SPEECH_REGION;
  const home = (await homeArcade(fresh.db))!;
  const club = (await createArcade(fresh.db, { kind: "household", name: "Chess Club", owner: randomUUID() })).id;
  setArcadeResolver(async (req) => {
    const named = req.headers[ARCADE_HEADER];
    return typeof named === "string" ? named : home;
  });
  t.after(async () => {
    setSpeech(null);
    if (kept.key !== undefined) process.env.AZURE_SPEECH_KEY = kept.key;
    if (kept.region !== undefined) process.env.AZURE_SPEECH_REGION = kept.region;
    setArcadeResolver(null);
    setDb(null);
    await fresh.close();
  });
  const as = (a: string, pin = false): Record<string, string> => ({ host: "localhost:38900", "x-schoolhouse-arcade": "1", [ARCADE_HEADER]: a, ...(pin ? { "x-grownup-pin": PIN } : {}) });
  for (const a of [home, club]) assert.equal((await request(grownup, "POST", "/pin", { pin: PIN }, as(a))).status, 200);
  const join = async (name: string, a = home) => (await request<Player>(players, "POST", "/", { name, avatar: "rex" }, as(a))).body.id;
  const give = async (playerIds: string[], words: string[], fresh_ = false, a = home) => assert.equal((await request<Reply<GrownupSpellingReply>>(grownup, "PUT", "/spelling", { playerIds, words: words.map((word) => ({ word })), fresh: fresh_ }, as(a, true))).status, 200);
  const play = async (playerId: string, answers: AnswerInput[], roundId: string = randomUUID(), a = home) => request<Reply<PlayReply>>(plays, "POST", "/", { playerId, gameId: GAME, roundId, clock: await playedClock(playerId, roundId, answers, GAME), ...CONFIG, answers }, as(a));
  const hive = (playerId: string, a = home) => request<Reply<HiveReply>>(spelling, "GET", `/?player=${playerId}`, undefined, as(a));
  const rungs = async (playerId: string) => Object.fromEntries((await hive(playerId)).body.list!.words.map((w) => [w.word, w.rung]));
  const count = async (table: string) => Number(((await fresh.query(`select count(*)::int as n from ${table}`)) as { n: number }[])[0].n);
  return { ...fresh, home, club, as, join, give, play, hive, rungs, count };
}

const made = (kind: string, pairs: Record<string, string>, ms = 3000): AnswerInput[] => Object.entries(pairs).map(([fact, m]) => ({ fact, given: `${kind}:${m}`, ms }));

test("a player's hive is their list in use, each word with its rung; none is null; another arcade's player is not there", async (t) => {
  const { join, give, hive, club, as } = await arcade(t);
  const pip = await join("PIP");
  assert.deepEqual((await hive(pip)).body, { list: null });
  await give([pip], WEEK);
  const got = await hive(pip);
  assert.equal(got.status, 200);
  assert.deepEqual(got.body.list!.words.map((w) => [w.word, w.rung, w.sealed, w.sentence]), WEEK.map((w) => [w, 0, false, null]));
  assert.ok(got.body.list!.words.every((w) => /^[0-9a-f]{32}$/.test(w.clip)));
  assert.equal((await hive(pip, club)).status, 404);
  assert.equal((await hive("nobody")).status, 404);
  assert.equal((await request(spelling, "POST", `/?player=${pip}`, {}, as(club))).status, 405);
});

test("a round is judged against the player's own list and stored as text; each word asked moves on its ladder, a rung up for a right answer and one down for a miss", async (t) => {
  const { join, give, play, rungs, query } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  const first = await play(pip, made("c", { their: "their", there: "there", two: "tow", friend: "friend" }));
  assert.deepEqual([first.status, first.body.right, first.body.wrong, first.body.finished, first.body.starsAfter], [201, 3, 1, true, 1]);
  assert.equal(first.body.score, 100 + 120 + 100);
  assert.deepEqual(await rungs(pip), { their: 1, there: 1, two: 0, friend: 1 });
  const stored = await query("select fact, given, given_text, correct from answers order by id");
  assert.deepEqual(stored.map((a) => [a.fact, a.given, a.given_text, a.correct]), [["their", null, "c:their", true], ["there", null, "c:there", true], ["two", null, "c:tow", false], ["friend", null, "c:friend", true]]);
  // Typed right from hearing it: the top, from wherever it stood. A miss there: one down.
  const second = await play(pip, [...made("s", { their: "their", two: "two" }), ...made("f", { there: "their", friend: "freind" })]);
  assert.equal(second.status, 201);
  assert.deepEqual(await rungs(pip), { their: 4, there: 0, two: 4, friend: 0 });
  // Tickets: one for a word made with help, two for one typed from hearing it (and the arcade's own bonuses on top).
  const paid = await query("select reason, delta from ticket_events where reason = 'play' order by created_at, id");
  assert.deepEqual(paid.map((p) => p.delta), [3, 4]);
});

test("a play with a word that is not on the list, or with no list at all, stores nothing and moves nothing", async (t) => {
  const { join, give, play, rungs, count } = await arcade(t);
  const [pip, max] = [await join("PIP"), await join("MAX")];
  const none = await play(pip, made("c", { their: "their" }));
  assert.deepEqual([none.status, none.body.code], [409, "no_list"]);
  await give([pip], WEEK);
  await give([max], ["night", "light", "right"]);
  const other = await play(pip, made("s", { night: "night" }));
  assert.equal(other.status, 400);
  assert.match(other.body.error, /not a word on the list/);
  assert.equal((await play(pip, made("s", { their: "their", there: "there", two: "two", friend: "friend", night: "night" }))).status, 400);
  assert.equal((await play(pip, [{ fact: "their", given: 5, ms: 3000 }])).status, 400);
  assert.equal(await count("plays"), 0);
  assert.equal(await count("spelling_progress"), 0);
  assert.deepEqual(await rungs(pip), { their: 0, there: 0, two: 0, friend: 0 });
});

test("a round sent twice is one play and one climb; a play that is refused by the clock climbs nothing", async (t) => {
  const { join, give, play, rungs, count, as, home } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  const answers = made("c", { their: "their", there: "there", two: "two", friend: "friend" });
  const roundId = randomUUID();
  const one = await play(pip, answers, roundId);
  const two = await play(pip, answers, roundId);
  assert.deepEqual([one.status, two.status, two.body.playId], [201, 201, one.body.playId]);
  assert.equal(await count("plays"), 1);
  assert.deepEqual(await rungs(pip), { their: 1, there: 1, two: 1, friend: 1 });
  // Four instant answers claim four seconds; a clock started now has not seen them pass.
  const id = randomUUID();
  const { clock } = (await request<{ clock: string }>(plays, "POST", "/start", { playerId: pip, gameId: GAME, roundId: id }, as(home))).body;
  const early = await request<Reply<PlayReply>>(plays, "POST", "/", { playerId: pip, gameId: GAME, roundId: id, clock, ...CONFIG, answers: answers.map((a) => ({ ...a, ms: 0 })) }, as(home));
  assert.equal(early.status, 400);
  assert.match(early.body.error, /quicker than the clock/);
  assert.deepEqual(await rungs(pip), { their: 1, there: 1, two: 1, friend: 1 });
});

test("a word keeps its place when the list changes around it; a new week's words start at the bottom; the old list's words can no longer be played", async (t) => {
  const { join, give, play, rungs } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  await play(pip, made("s", { their: "their", there: "there", two: "two", friend: "friend" }));
  await give([pip], ["their", "night", "light"], true);
  assert.deepEqual(await rungs(pip), { their: 4, night: 0, light: 0 }, "a word carried over is still where the player took it");
  assert.equal((await play(pip, made("s", { friend: "friend" }))).status, 400);
  const short = await play(pip, made("x", { their: "their", night: "night", light: "light" }));
  assert.deepEqual([short.status, short.body.finished, short.body.starsAfter], [201, true, 3], "three words are a whole round of a three-word list");
  assert.deepEqual(await rungs(pip), { their: 4, night: 3, light: 3 });
});

test("the cabinet's progress and the counter work as for any game: stars on its one level, no table, tickets on the ledger", async (t) => {
  const { join, give, play, as, home } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  await play(pip, made("s", { their: "their", there: "there", two: "two", friend: "friend" }));
  const progress = (await request<ProgressReply>(plays, "GET", `/progress?player=${pip}&game=${GAME}`, undefined, as(home))).body;
  assert.deepEqual([progress.stars, progress.open], [{ list: 3 }, ["list"]]);
  const board = await request<{ kind: string | null; rows: unknown[] }>(plays, "GET", `/board?game=${GAME}&level=list&mode=practice&skill=hive`, undefined, as(home));
  assert.deepEqual([board.status, board.body.kind, board.body.rows], [200, null, []]);
  const held = (await request<CounterReply>(counter, "GET", `/?player=${pip}`, undefined, as(home))).body;
  assert.ok(held.tickets >= 8);
});
