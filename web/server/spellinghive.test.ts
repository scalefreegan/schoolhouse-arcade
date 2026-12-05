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
  const play = async (playerId: string, answers: AnswerInput[], roundId: string = randomUUID(), a = home, config = CONFIG) => request<Reply<PlayReply>>(plays, "POST", "/", { playerId, gameId: GAME, roundId, clock: await playedClock(playerId, roundId, answers, GAME), ...config, answers }, as(a));
  const sit = (playerId: string, answers: AnswerInput[], a = home) => play(playerId, answers, randomUUID(), a, TEST);
  const write = (playerId: string, answers: AnswerInput[], a = home) => play(playerId, answers, randomUUID(), a, WRITE);
  const results = async (a = home) => (await request<Reply<GrownupSpellingReply>>(grownup, "GET", "/spelling", undefined, as(a, true))).body;
  const hive = (playerId: string, a = home) => request<Reply<HiveReply>>(spelling, "GET", `/?player=${playerId}`, undefined, as(a));
  const rungs = async (playerId: string) => Object.fromEntries((await hive(playerId)).body.list!.words.map((w) => [w.word, w.rung]));
  /** Put a player's words where a test needs them, as plays would have. */
  const stand = async (playerId: string, at: Record<string, number>) => {
    for (const [word, rung] of Object.entries(at)) await fresh.query(`insert into spelling_progress (player_id, word, rung) values ($1, $2, $3) on conflict (player_id, word) do update set rung = excluded.rung`, [playerId, word, rung]);
  };
  const count = async (table: string) => Number(((await fresh.query(`select count(*)::int as n from ${table}`)) as { n: number }[])[0].n);
  return { ...fresh, home, club, as, join, give, play, sit, write, results, hive, rungs, stand, count };
}

const TEST = { ...CONFIG, mode: "test" };
const WRITE = { ...CONFIG, mode: "write" };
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
  // Each on the rung it now stands on, or a lower one: a miss is one down, and a word copied again stays put.
  const second = await play(pip, [...made("f", { their: "their", there: "thier", friend: "freind" }), ...made("c", { two: "two" })]);
  assert.equal(second.status, 201);
  assert.deepEqual(await rungs(pip), { their: 2, there: 0, two: 1, friend: 0 });
  assert.equal((await play(pip, made("x", { their: "their" }))).status, 201);
  assert.equal((await play(pip, made("c", { their: "their" }))).status, 201);
  assert.deepEqual((await rungs(pip)).their, 3, "fixed, then copied again: still where fixing took it");
  assert.equal((await play(pip, made("s", { their: "their" }))).status, 201);
  assert.equal((await rungs(pip)).their, 4, "typed from hearing it: the top");
  assert.equal((await play(pip, made("s", { their: "thier" }))).status, 201);
  assert.equal((await rungs(pip)).their, 3);
  // Tickets: one for a word made with help, two for one typed from hearing it (the arcade's own bonuses are other rows).
  const paid = await query("select delta from ticket_events where reason = 'play' order by id");
  assert.deepEqual(paid.map((p) => p.delta), [3, 2, 1, 1, 2]);
});

test("the rung is the server's to say: a word claimed on a rung above the one it stands on is refused, stores nothing and climbs nothing", async (t) => {
  const { join, give, play, rungs, stand, count } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  // Every word typed "from hearing" on the first day would pay double and fill the hive in a round.
  const jump = await play(pip, made("s", { their: "their", there: "there", two: "two", friend: "friend" }));
  assert.equal(jump.status, 400);
  assert.match(jump.body.error, /not that far up its ladder/);
  await stand(pip, { their: 1 });
  assert.equal((await play(pip, made("x", { their: "their" }))).status, 400);
  assert.equal(await count("plays"), 0);
  assert.equal(await count("ticket_events"), 0);
  assert.deepEqual(await rungs(pip), { their: 1, there: 0, two: 0, friend: 0 });
  assert.equal((await play(pip, made("f", { their: "their" }))).status, 201);
});

test("a play with a word that is not on the list, or with no list at all, stores nothing and moves nothing", async (t) => {
  const { join, give, play, rungs, count } = await arcade(t);
  const [pip, max] = [await join("PIP"), await join("MAX")];
  const none = await play(pip, made("c", { their: "their" }));
  assert.deepEqual([none.status, none.body.code], [409, "no_list"]);
  await give([pip], WEEK);
  await give([max], ["night", "light", "right"]);
  const other = await play(pip, made("c", { night: "night" }));
  assert.equal(other.status, 400);
  assert.match(other.body.error, /not a word on the list/);
  assert.equal((await play(pip, made("c", { their: "their", there: "there", two: "two", friend: "friend", night: "night" }))).status, 400);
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

test("a word keeps its place when the list changes around it; a new week's words start at the bottom; a round of the old list is refused, but one already stored is still answered", async (t) => {
  const { join, give, play, rungs, stand, count } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  await stand(pip, { their: 3, there: 3, two: 3, friend: 3 });
  const answers = made("s", { their: "their", there: "there", two: "two", friend: "friend" });
  const roundId = randomUUID();
  const first = await play(pip, answers, roundId);
  assert.equal(first.status, 201);
  await give([pip], ["their", "night", "light"], true);
  assert.deepEqual(await rungs(pip), { their: 4, night: 0, light: 0 }, "a word carried over is still where the player took it");
  // The reply to the first round was lost and it is sent again, after the list changed: its play is given back.
  const again = await play(pip, answers, roundId);
  assert.deepEqual([again.status, again.body.playId, again.body.right], [201, first.body.playId, 4]);
  // A round of the old list that was never stored is refused, and says why.
  const late = await play(pip, made("c", { friend: "friend" }));
  assert.equal(late.status, 400);
  assert.match(late.body.error, /If the list was changed, start a new round/);
  assert.equal(await count("plays"), 1);
  const short = await play(pip, made("c", { their: "their", night: "night", light: "light" }));
  assert.deepEqual([short.status, short.body.finished, short.body.starsAfter], [201, true, 3], "three words are a whole round of a three-word list");
  assert.deepEqual(await rungs(pip), { their: 4, night: 1, light: 1 });
});

test("the cabinet's progress and the counter work as for any game: stars on its one level, no table, tickets on the ledger", async (t) => {
  const { join, give, play, as, home } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  assert.equal((await play(pip, made("c", { their: "their", there: "there", two: "two", friend: "friend" }))).status, 201);
  const progress = (await request<ProgressReply>(plays, "GET", `/progress?player=${pip}&game=${GAME}`, undefined, as(home))).body;
  assert.deepEqual([progress.stars, progress.open], [{ list: 3 }, ["list"]]);
  const board = await request<{ kind: string | null; rows: unknown[] }>(plays, "GET", `/board?game=${GAME}&level=list&mode=practice&skill=hive`, undefined, as(home));
  assert.deepEqual([board.status, board.body.kind, board.body.rows], [200, null, []]);
  const held = (await request<CounterReply>(counter, "GET", `/?player=${pip}`, undefined, as(home))).body;
  assert.ok(held.tickets >= 4);
});

test("the Test: every word typed, from any rung; a word spelled right goes to the top and a miss takes nothing; a word not typed is refused", async (t) => {
  const { join, give, sit, rungs, stand, query, count } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  await stand(pip, { two: 2, friend: 3 });
  assert.equal((await sit(pip, made("c", { their: "their" }))).status, 400);
  assert.equal(await count("plays"), 0);
  const sat = await sit(pip, made("s", { their: "their", there: "their", two: "too", friend: "friend" }));
  assert.deepEqual([sat.status, sat.body.right, sat.body.wrong, sat.body.finished, sat.body.starsAfter], [201, 2, 2, true, 0]);
  assert.deepEqual(await rungs(pip), { their: 4, there: 0, two: 2, friend: 4 });
  assert.deepEqual((await query("select mode, finished from plays")).map((p) => [p.mode, p.finished]), [["test", true]]);
  assert.deepEqual((await query("select delta from ticket_events where reason = 'play'")).map((p) => p.delta), [4]);
  // Three of four is not the whole Test: stored and paid, not finished.
  const part = await sit(pip, made("s", { their: "their", there: "there", two: "two" }));
  assert.deepEqual([part.status, part.body.finished], [201, false]);
});

test("Grown-ups shows each player's newest Test word by word, and each word's rung; a practice round is no test; another arcade sees none of it, and a retired player has none", async (t) => {
  const { join, give, play, sit, results, club, query } = await arcade(t);
  const [pip, max] = [await join("PIP"), await join("MAX")];
  await give([pip, max], WEEK);
  assert.deepEqual((await results()).tests, {});
  await play(pip, made("c", { their: "their", there: "there", two: "two", friend: "friend" }));
  assert.deepEqual((await results()).tests, {}, "a practice round is not a test");
  await sit(pip, made("s", { their: "thier", there: "there", two: "two", friend: "frend" }));
  await sit(max, made("s", { their: "their", there: "there", two: "two", friend: "friend" }));
  const first = await results();
  assert.deepEqual(Object.keys(first.tests).sort(), [pip, max].sort());
  assert.deepEqual(first.tests[pip].words, { their: { made: "thier", correct: false }, there: { made: "there", correct: true }, two: { made: "two", correct: true }, friend: { made: "frend", correct: false } });
  assert.ok(!Number.isNaN(Date.parse(first.tests[pip].at)));
  assert.deepEqual(first.lists[pip].words.map((w) => [w.word, w.rung]), [["their", 1], ["there", 4], ["two", 4], ["friend", 1]]);
  assert.ok(Object.values(first.tests[max].words).every((w) => w.correct));
  // A newer Test is the one shown, whole.
  await sit(pip, made("s", { their: "their", friend: "friend" }));
  assert.deepEqual((await results()).tests[pip].words, { their: { made: "their", correct: true }, friend: { made: "friend", correct: true } });
  assert.deepEqual((await results(club)).tests, {});
  // A list changed since still has its Test, word by word (the screen shows the words still listed); a retired player has none.
  await give([pip], ["their", "night", "light"], true);
  assert.deepEqual(Object.keys((await results()).tests[pip].words), ["their", "friend"]);
  await query("update players set retired_at = now() where id = $1", [max]);
  assert.deepEqual(Object.keys((await results()).tests), [pip]);
});

test("Write it: a finished round pays a flat 5 once a day, whatever was written; nothing climbs; a word written at the top is sealed, and stays so", async (t) => {
  const { join, give, write, play, hive, rungs, stand, query } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  await stand(pip, { their: 4, there: 2 });
  const all = made("w", { their: "their", there: "there", two: "two", friend: "friend" });
  const paid = async () => (await query("select delta from ticket_events where reason = 'play' order by id")).map((p) => p.delta);
  const one = await write(pip, all);
  assert.deepEqual([one.status, one.body.right, one.body.score, one.body.finished, one.body.starsAfter], [201, 0, 0, true, 0]);
  assert.deepEqual(await paid(), [5]);
  assert.deepEqual(await rungs(pip), { their: 4, there: 2, two: 0, friend: 0 });
  const sealed = async () => Object.fromEntries((await hive(pip)).body.list!.words.map((w) => [w.word, w.sealed]));
  assert.deepEqual(await sealed(), { their: true, there: false, two: false, friend: false });
  // Again the same day: stored, and paid nothing. An unfinished one never pays.
  assert.equal((await write(pip, all)).status, 201);
  assert.equal((await write(pip, all.slice(0, 2))).status, 201);
  assert.deepEqual(await paid(), [5]);
  // The wait runs from the round that was paid: one that paid nothing does not start it again.
  await query("update plays set created_at = created_at - interval '13 hours' where mode = 'write' and id = (select min(id) from plays where mode = 'write')");
  assert.equal((await write(pip, all)).status, 201);
  assert.deepEqual(await paid(), [5, 5]);
  assert.equal((await write(pip, all)).status, 201);
  assert.deepEqual(await paid(), [5, 5]);
  // Not a word typed, not a word misspelled, not a word off the list.
  for (const bad of [made("s", { their: "their" }), made("w", { their: "thier" }), made("w", { night: "night" })]) assert.equal((await write(pip, bad)).status, 400);
  assert.equal((await play(pip, made("w", { two: "two" }))).status, 400, "nor is a word written in Practice");
  // A miss in Practice steps the word down; its mark is kept, and shows again when it is back at the top.
  await play(pip, made("s", { their: "thier" }));
  assert.deepEqual([(await rungs(pip)).their, (await sealed()).their], [3, true]);
});

test("a word typed right in Practice and then written by hand is sealed; one marked so below the top is not", async (t) => {
  const { join, give, play, hive, stand } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  await stand(pip, { their: 3, there: 4 });
  const sent = await play(pip, [
    { fact: "their", given: "s:their+", ms: 3000 },
    { fact: "there", given: "s:thier+", ms: 3000 },
    { fact: "two", given: "c:two", ms: 3000 },
  ]);
  assert.deepEqual([sent.status, sent.body.right], [201, 2]);
  assert.deepEqual((await hive(pip)).body.list!.words.map((w) => [w.word, w.rung, w.sealed]), [["their", 4, true], ["there", 3, false], ["two", 1, false], ["friend", 0, false]]);
  assert.equal((await play(pip, [{ fact: "two", given: "c:two+", ms: 3000 }])).status, 400);
});

test("writing by hand earns no badge: a Write it round is no finished game and no right answer to the arcade's count", async (t) => {
  const { join, give, write, play, query } = await arcade(t);
  const pip = await join("PIP");
  await give([pip], WEEK);
  const all = made("w", { their: "their", there: "there", two: "two", friend: "friend" });
  for (let i = 0; i < 26; i++) assert.equal((await write(pip, all)).status, 201);
  const badges = async () => (await query("select badge_id from badges_earned order by badge_id")).map((b) => b.badge_id);
  assert.deepEqual(await badges(), [], "104 words written: not the first game, not a hundred right");
  assert.deepEqual((await query("select coalesce(sum(delta), 0)::int as n from ticket_events"))[0].n, 5);
  // A round that is judged is the first game.
  await play(pip, made("c", { their: "their", there: "there", two: "two", friend: "friend" }));
  assert.deepEqual(await badges(), ["first-game"]);
});
