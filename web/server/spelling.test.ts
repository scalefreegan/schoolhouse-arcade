import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { clipUrl, type ErrorReply, type GrownupSpellingReply, type HiveReply, type Player } from "../shared/wire.ts";
import { createArcade, homeArcade } from "../../scripts/db/arcades.ts";
import { countInWindow } from "../../scripts/db/limits.ts";
import { speechKey } from "../../scripts/db/whole.ts";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { wrap } from "./api.ts";
import { setArcadeResolver } from "./arcade.ts";
import { setDb } from "./db.ts";
import { handleGrownup } from "./grownup.ts";
import { handlePlayers } from "./players.ts";
import { clipKey, setSpeech, speechReady, ssmlOf, type ToSay } from "./speech.ts";
import { CLIPS_PER_DAY, handleSpelling, saveSpelling } from "./spelling.ts";
import type { HearSpellingReply } from "../shared/wire.ts";
import { request } from "./testhttp.ts";

// Spelling Hive's lists, through the real routes on an in-process PGlite.
// The voice is a stand-in: no test calls the speech service.

const grownup = wrap(handleGrownup);
const players = wrap(handlePlayers);
const spelling = wrap(handleSpelling);
type Reply<T> = T & ErrorReply;
const ARCADE_HEADER = "x-test-arcade";
const PIN = "4821";
const DAY_MS = 24 * 60 * 60 * 1000;

async function arcade(t: { after: (fn: () => unknown) => void }) {
  const fresh = await freshDb();
  setDb(fresh.db);
  /** Everything the voice was asked to say, in order. */
  const said: ToSay[] = [];
  let down = false;
  /** Called as each clip is asked for, before it is made: a test's way into the middle of a save. */
  const during: { each: ((say: ToSay) => Promise<void> | void) | null } = { each: null };
  setSpeech(async (say) => {
    if (down) throw new Error("the voice is down");
    await during.each?.(say);
    said.push(say);
    return new TextEncoder().encode(`mp3:${say.kind}:${say.text}`);
  });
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
  const as = (a: string, pin = true): Record<string, string> => ({ host: "localhost:38900", "x-schoolhouse-arcade": "1", [ARCADE_HEADER]: a, ...(pin ? { "x-grownup-pin": PIN } : {}) });
  for (const a of [home, club]) assert.equal((await request(grownup, "POST", "/pin", { pin: PIN }, as(a, false))).status, 200);
  const join = async (a: string, name: string) => (await request<Player>(players, "POST", "/", { name, avatar: "rex" }, as(a, false))).body.id;
  const save = (a: string, body: unknown, pin = true) => request<Reply<GrownupSpellingReply>>(grownup, "PUT", "/spelling", body, as(a, pin));
  const read = (a: string, pin = true) => request<Reply<GrownupSpellingReply>>(grownup, "GET", "/spelling", undefined, as(a, pin));
  const clip = (a: string, key: string) => request<Uint8Array & ErrorReply>(spelling, "GET", `/clip/${key}`, undefined, as(a, false));
  const count = async (table: string) => Number(((await fresh.query(`select count(*)::int as n from ${table}`)) as { n: number }[])[0].n);
  return { ...fresh, home, club, as, join, save, read, clip, count, said, during, setDown: (v: boolean) => (down = v) };
}

const WEEK = [{ word: "their", sentence: "Their dog is big." }, { word: "there" }, { word: "two", sentence: "I have two cats." }];
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

test("a list is saved for several players at once; each new word and sentence is said once, and kept", async (t) => {
  const { home, join, save, read, clip, count, said } = await arcade(t);
  const [pip, max] = [await join(home, "PIP"), await join(home, "MAX")];
  const saved = await save(home, { playerIds: [pip, max], words: WEEK, fresh: false });
  assert.equal(saved.status, 200);
  assert.deepEqual(said.map((s) => `${s.kind}:${s.text}`).sort(), ["sentence:I have two cats.", "sentence:Their dog is big.", "word:their", "word:there", "word:two"], "five clips, though two players have the list");
  assert.equal(saved.body.voice, true);
  for (const id of [pip, max]) {
    const list = saved.body.lists[id];
    assert.deepEqual(list.words.map((w) => [w.word, w.sentence, w.rung, w.sealed]), [["their", "Their dog is big.", 0, false], ["there", null, 0, false], ["two", "I have two cats.", 0, false]]);
    assert.deepEqual(list.words.map((w) => [w.clip, w.sentenceClip]), [
      [clipKey({ text: "their", kind: "word" }), clipKey({ text: "Their dog is big.", kind: "sentence" })],
      [clipKey({ text: "there", kind: "word" }), null],
      [clipKey({ text: "two", kind: "word" }), clipKey({ text: "I have two cats.", kind: "sentence" })],
    ]);
  }
  assert.deepEqual((await read(home)).body.lists, saved.body.lists);
  assert.equal(await count("spelling_clips"), 5);
  // Each clip is served as the sound it is.
  const their = saved.body.lists[pip].words[0];
  const got = await clip(home, their.clip);
  assert.equal(got.status, 200);
  assert.equal(text(got.body), "mp3:word:their");
  assert.equal(text((await clip(home, their.sentenceClip!)).body), "mp3:sentence:Their dog is big.");
  assert.equal(clipUrl(their.clip), `/api/spelling/clip/${their.clip}`);
});

test("a word already said is not said again; a list put right stays the same list, and a clip nothing says is dropped", async (t) => {
  const { home, join, save, count, said, query } = await arcade(t);
  const pip = await join(home, "PIP");
  await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  const listId = async () => ((await query(`select id::text as id from spelling_lists where player_id = $1 and retired_at is null`, [pip])) as { id: string }[]).map((r) => r.id);
  const [first] = await listId();
  said.length = 0;

  assert.equal((await save(home, { playerIds: [pip], words: WEEK, fresh: false })).status, 200);
  assert.equal(said.length, 0, "the same list: nothing new to say");

  // A sentence reworded and a word swapped: two new clips, two that nothing says any more.
  const fixed = [{ word: "their", sentence: "Their cat is small." }, { word: "there" }, { word: "too" }];
  const again = await save(home, { playerIds: [pip], words: fixed, fresh: false });
  assert.deepEqual(said.map((s) => s.text).sort(), ["Their cat is small.", "too"]);
  assert.deepEqual(again.body.lists[pip].words.map((w) => w.word), ["their", "there", "too"]);
  assert.deepEqual(await listId(), [first], "put right in place");
  assert.equal(await count("spelling_lists"), 1);
  assert.equal(await count("spelling_clips"), 4, "their, there, too, and the new sentence");
});

test("a new week retires the list in use and keeps it, with its clips", async (t) => {
  const { home, join, save, read, count, query } = await arcade(t);
  const pip = await join(home, "PIP");
  await save(home, { playerIds: [pip], words: WEEK, fresh: true });
  await query(`insert into spelling_progress (player_id, word, rung) values ($1, 'there', 3)`, [pip]);
  const next = await save(home, { playerIds: [pip], words: [{ word: "there" }, { word: "ship" }, { word: "fish" }], fresh: true });
  assert.equal(next.status, 200);
  assert.deepEqual(next.body.lists[pip].words.map((w) => [w.word, w.rung]), [["there", 3], ["ship", 0], ["fish", 0]], "a word that comes back keeps its place on the ladder");
  assert.deepEqual(await query(`select (retired_at is null) as in_use, count(*)::int as n from spelling_lists group by 1 order by 1`), [{ in_use: false, n: 1 }, { in_use: true, n: 1 }]);
  assert.equal(await count("spelling_clips"), 7, "last week's five are still said by the list that was kept");
  assert.deepEqual(Object.keys((await read(home)).body.lists), [pip]);
});

test("nothing is saved without the PIN, for another arcade's player, or of a list that is not one", async (t) => {
  const { home, club, join, save, read, count, said } = await arcade(t);
  const pip = await join(home, "PIP");
  const roo = await join(club, "ROO");
  assert.equal((await save(home, { playerIds: [pip], words: WEEK, fresh: false }, false)).status, 401);
  assert.equal((await read(home, false)).status, 401);
  assert.equal((await save(home, { playerIds: [roo], words: WEEK, fresh: false })).status, 404, "another arcade's player");
  assert.equal((await save(home, { playerIds: [pip, roo], words: WEEK, fresh: false })).status, 404, "one of ours and one of theirs: none");
  assert.equal((await save(home, { playerIds: [randomUUID()], words: WEEK, fresh: false })).status, 404);
  for (const playerIds of [[], undefined, "all", [7]]) assert.ok([400, 404].includes((await save(home, { playerIds, words: WEEK, fresh: false })).status), JSON.stringify(playerIds));
  for (const words of [[], [{ word: "cat" }, { word: "hat" }], [{ word: "cat" }, { word: "hat" }, { word: "cat" }], [{ word: "cat" }, { word: "hat" }, { word: "<b>" }], [{ word: "cat", sentence: "<break/>" }, { word: "hat" }, { word: "bat" }], "cat hat bat"]) {
    const bad = await save(home, { playerIds: [pip], words, fresh: false });
    assert.equal(bad.status, 400, JSON.stringify(words));
    assert.ok(bad.body.error.length > 10, "with a sentence saying why");
  }
  assert.equal(said.length, 0, "nothing was said for any of them");
  assert.deepEqual([await count("spelling_lists"), await count("spelling_words"), await count("spelling_clips")], [0, 0, 0]);
  assert.equal((await request(grownup, "POST", "/spelling", {}, { host: "localhost:38900", "x-schoolhouse-arcade": "1", [ARCADE_HEADER]: home, "x-grownup-pin": PIN })).status, 405);
});

test("a clip is its own arcade's: another arcade asking for the same key gets nothing", async (t) => {
  const { home, club, join, save, clip } = await arcade(t);
  const pip = await join(home, "PIP");
  const saved = await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  const key = saved.body.lists[pip].words[0].clip;
  assert.equal((await clip(home, key)).status, 200);
  assert.equal((await clip(club, key)).status, 404);
  for (const bad of ["nope", "../../etc/passwd", key.toUpperCase(), `${key}0`]) assert.equal((await clip(home, bad)).status, 404, bad);
  assert.equal((await request(spelling, "GET", "/", undefined, { host: "localhost:38900", "x-schoolhouse-arcade": "1" })).status, 404);
  assert.equal((await request(spelling, "POST", `/clip/${key}`, {}, { host: "localhost:38900", "x-schoolhouse-arcade": "1" })).status, 405);
  // The same word in the other arcade is that arcade's own clip.
  const roo = await join(club, "ROO");
  await save(club, { playerIds: [roo], words: WEEK, fresh: false });
  assert.equal((await clip(club, key)).status, 200);
});

test("when the voice fails, or there is none, nothing is saved and nothing is counted against the day", async (t) => {
  const { home, join, save, count, setDown, db } = await arcade(t);
  const pip = await join(home, "PIP");
  setDown(true);
  const failed = await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  assert.equal(failed.status, 500, "a stand-in that throws is this server's error; the real voice answers 502 with a sentence");
  assert.deepEqual([await count("spelling_lists"), await count("spelling_clips")], [0, 0]);
  assert.equal(await countInWindow(db, speechKey(home), DAY_MS, Date.now(), 0), 0);

  // No stand-in and no key: the server says the voice is not set up, and the editor is told so.
  setSpeech(null);
  assert.equal(speechReady(), false);
  const none = await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  assert.deepEqual([none.status, none.body.code], [503, "no_voice"]);
  assert.deepEqual([await count("spelling_lists"), await count("spelling_clips")], [0, 0]);
  assert.equal((await request<GrownupSpellingReply>(grownup, "GET", "/spelling", undefined, { host: "localhost:38900", "x-schoolhouse-arcade": "1", [ARCADE_HEADER]: home, "x-grownup-pin": PIN })).body.voice, false);
});

test("a save that fails part way keeps and counts the clips it paid for, asks for no more, and the next try asks only for the rest", async (t) => {
  const { home, join, save, count, said, during, db } = await arcade(t);
  const pip = await join(home, "PIP");
  const words = ["ship", "fish", "dish", "wish", "moon", "soon", "noon", "spoon", "room", "boom"].map((word) => ({ word }));
  let asked = 0;
  during.each = () => {
    if (++asked === 3) throw new Error("the voice broke off");
  };
  assert.equal((await save(home, { playerIds: [pip], words, fresh: false })).status, 500);
  const kept = await count("spelling_clips");
  assert.ok(kept >= 2 && kept <= 5, `the clips made before it broke are kept (${kept}), and the rest were never asked for`);
  assert.equal(said.length, kept);
  assert.equal(await count("spelling_lists"), 0, "but no list");
  assert.equal(await countInWindow(db, speechKey(home), DAY_MS, Date.now(), 0), kept, "and they count against the day");
  during.each = null;
  said.length = 0;
  assert.equal((await save(home, { playerIds: [pip], words, fresh: false })).status, 200);
  assert.equal(said.length, words.length - kept, "only the rest");
  assert.equal(await count("spelling_clips"), words.length);
});

test("a list given to another player as well never costs them theirs: it is kept as an old one, unless it was these very words", async (t) => {
  const { home, join, save, query } = await arcade(t);
  const [pip, max] = [await join(home, "PIP"), await join(home, "MAX")];
  const maxs = [{ word: "moon" }, { word: "soon" }, { word: "noon" }];
  await save(home, { playerIds: [max], words: maxs, fresh: false });
  await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  const lists = async (id: string) => (await query(`select (retired_at is null) as in_use, (select string_agg(word, ' ' order by position) from spelling_words w where w.list_id = l.id) as words from spelling_lists l where player_id = $1 order by created_at, retired_at nulls last`, [id])) as { in_use: boolean; words: string }[];

  // Pip's list is put right, and given to Max too: Pip's stays one list, Max's own is kept.
  const fixed = [...WEEK.slice(0, 2), { word: "too" }];
  const both = await save(home, { playerIds: [pip, max], words: fixed, fresh: false });
  assert.equal(both.status, 200);
  assert.deepEqual(await lists(pip), [{ in_use: true, words: "their there too" }]);
  assert.deepEqual(await lists(max), [{ in_use: false, words: "moon soon noon" }, { in_use: true, words: "their there too" }]);
  // Again with a sentence changed: now Max's list is these very words, and is put right in place.
  await save(home, { playerIds: [pip, max], words: [{ word: "their" }, { word: "there" }, { word: "too", sentence: "Me too." }], fresh: false });
  assert.equal((await lists(max)).length, 2);
  assert.equal((await lists(pip)).length, 1);
  // The first player is the one whose list was typed, whatever order the ids sort in.
  await save(home, { playerIds: [max, pip], words: maxs, fresh: false });
  assert.deepEqual((await lists(max)).map((l) => l.in_use), [false, true], "Max's, put right in place");
  assert.deepEqual((await lists(pip)).map((l) => l.in_use), [false, true], "Pip's, kept as an old one");
  // A new week is a new list for everyone.
  await save(home, { playerIds: [pip, max], words: WEEK, fresh: true });
  assert.deepEqual([(await lists(pip)).length, (await lists(max)).length], [3, 3]);
});

test("a clip dropped by another save while this one was being said: this one is refused whole, and saves the next time", async (t) => {
  const { home, join, save, said, during, query, count } = await arcade(t);
  const [pip, max] = [await join(home, "PIP"), await join(home, "MAX")];
  await save(home, { playerIds: [pip], words: [{ word: "ship" }, { word: "fish" }, { word: "dish" }], fresh: false });
  // Max's save finds "ship" held and asks only for "wish". While that is
  // said, Pip's list stops saying "ship" (as another save would leave it).
  during.each = async () => {
    await query(`delete from spelling_clips where key = (select clip from spelling_words where word = 'ship' limit 1)`);
  };
  const lost = await save(home, { playerIds: [max], words: [{ word: "ship" }, { word: "fish" }, { word: "wish" }], fresh: false });
  assert.deepEqual([lost.status, lost.body.code], [409, "save_again"]);
  assert.equal(await count("spelling_lists"), 1, "Max has no list pointing at a clip that is gone");
  during.each = null;
  said.length = 0;
  const again = await save(home, { playerIds: [max], words: [{ word: "ship" }, { word: "fish" }, { word: "wish" }], fresh: false });
  assert.equal(again.status, 200);
  assert.deepEqual(said.map((s) => s.text), ["ship"], "only what was lost is said again");
  const dangling = await query(`select w.word from spelling_words w where not exists (select 1 from spelling_clips c where c.key = w.clip)`);
  assert.deepEqual(dangling, [], "and every word of every list has its clip");
});

test("an arcade's new clips in a day have a ceiling; words already said do not count", async (t) => {
  const { home, join, db, said, count } = await arcade(t);
  const pip = await join(home, "PIP");
  const now = Date.now();
  await saveSpelling(db, home, { playerIds: [pip], words: WEEK, fresh: false }, now);
  assert.equal(await countInWindow(db, speechKey(home), DAY_MS, now, 0), 5);
  await countInWindow(db, speechKey(home), DAY_MS, now, CLIPS_PER_DAY - 5 - 2);
  said.length = 0;
  // Three new words is one too many for today.
  await assert.rejects(saveSpelling(db, home, { playerIds: [pip], words: [{ word: "ship" }, { word: "fish" }, { word: "dish" }], fresh: false }, now), (e: { status?: number }) => e.status === 429);
  assert.equal(said.length, 0);
  assert.equal(await count("spelling_clips"), 5);
  // Two are not, and the list already said costs nothing.
  await saveSpelling(db, home, { playerIds: [pip], words: [{ word: "their" }, { word: "ship" }, { word: "fish" }], fresh: false }, now);
  assert.deepEqual(said.map((s) => s.text).sort(), ["fish", "ship"]);
  await saveSpelling(db, home, { playerIds: [pip], words: [{ word: "their" }, { word: "ship" }, { word: "fish" }], fresh: false }, now);
  // Tomorrow is another day.
  await saveSpelling(db, home, { playerIds: [pip], words: [{ word: "moon" }, { word: "soon" }, { word: "noon" }], fresh: false }, now + DAY_MS);
});

test("what the voice is sent holds the text only as text", () => {
  assert.match(ssmlOf({ text: "cat", kind: "word" }), /<voice name="en-US-SaraNeural">cat\.<\/voice>/);
  assert.match(ssmlOf({ text: "Tom & Sam <3", kind: "sentence" }), />Tom &amp; Sam &lt;3</);
  assert.notEqual(clipKey({ text: "two", kind: "word" }), clipKey({ text: "two", kind: "sentence" }));
  assert.match(clipKey({ text: "two", kind: "word" }), /^[0-9a-f]{32}$/);
});

test("a word is kept as a core word or a trick word, and a list from before is all core words", async (t) => {
  const { home, join, save, read, query, said } = await arcade(t);
  const pip = await join(home, "PIP");
  const kinds = async () => (await read(home)).body.lists[pip].words.map((w) => `${w.word}:${w.kind}`);
  assert.equal((await save(home, { playerIds: [pip], words: WEEK, fresh: false })).status, 200);
  assert.deepEqual(await kinds(), ["their:core", "there:core", "two:core"], "no kind sent: core");
  // The same words, two of them now trick words: put right in place, and nothing is said again.
  const before = said.length;
  const mixed = [{ word: "there" }, { word: "their", kind: "trick", sentence: "Their dog is big." }, { word: "two", kind: "trick", sentence: "I have two cats." }];
  assert.equal((await save(home, { playerIds: [pip], words: mixed, fresh: false })).status, 200);
  assert.deepEqual(await kinds(), ["there:core", "their:trick", "two:trick"]);
  assert.equal(said.length, before, "a kind is not something to say");
  assert.deepEqual(await query(`select word, kind from spelling_words order by position`), [
    { word: "there", kind: "core" },
    { word: "their", kind: "trick" },
    { word: "two", kind: "trick" },
  ]);
  // What is not a kind is refused, and the list stays as it was.
  const bad = await save(home, { playerIds: [pip], words: [{ word: "there", kind: "sight" }, { word: "their" }, { word: "two" }], fresh: false });
  assert.equal(bad.status, 400);
  assert.deepEqual(await kinds(), ["there:core", "their:trick", "two:trick"]);
  // Given to a second player who has these words in this order as core words: theirs is the same list, put right in place.
  const max = await join(home, "MAX");
  assert.equal((await save(home, { playerIds: [max], words: mixed.map(({ word }) => ({ word })), fresh: false })).status, 200);
  assert.equal((await save(home, { playerIds: [pip, max], words: mixed, fresh: false })).status, 200);
  assert.deepEqual((await read(home)).body.lists[max].words.map((w) => `${w.word}:${w.kind}`), ["there:core", "their:trick", "two:trick"]);
  assert.deepEqual(await query(`select count(*)::int as n from spelling_lists where player_id = $1`, [max]), [{ n: 1 }], "no list of theirs was retired for a change of kind");
  // The player's own cabinet is told each word's kind too.
  const mine = await request<Reply<HiveReply>>(spelling, "GET", `/?player=${pip}`, undefined, { host: "localhost:38900", "x-schoolhouse-arcade": "1", [ARCADE_HEADER]: home });
  assert.deepEqual(mine.body.list?.words.map((w) => w.kind), ["core", "trick", "trick"]);
  // And so is Review: a word of an earlier week keeps the kind it had then.
  assert.equal((await save(home, { playerIds: [pip], words: [{ word: "ship" }, { word: "fish" }, { word: "dish" }], fresh: true })).status, 200);
  const later = await request<Reply<HiveReply>>(spelling, "GET", `/?player=${pip}`, undefined, { host: "localhost:38900", "x-schoolhouse-arcade": "1", [ARCADE_HEADER]: home });
  assert.deepEqual(later.body.review.map((w) => `${w.word}:${w.kind}`), ["there:core", "their:trick", "two:trick"]);
});

test("a word is heard before its list is saved: the clip a save would make, made once, behind the PIN, and dropped if no list comes to say it", async (t) => {
  const { home, club, as, join, save, clip, count, said, setDown } = await arcade(t);
  const pip = await join(home, "PIP");
  const hearIt = (a: string, body: unknown, pin = true) => request<Reply<HearSpellingReply>>(grownup, "POST", "/spelling/say", body, as(a, pin));
  assert.equal((await hearIt(home, { word: "their" }, false)).status, 401, "behind the PIN");
  for (const bad of [{}, { word: "don't" }, { word: "their", sentence: "<break/>" }, { word: 7 }]) assert.equal((await hearIt(home, bad)).status, 400, JSON.stringify(bad));
  assert.equal(said.length, 0, "nothing was sent for what a list cannot hold");

  const heard = await hearIt(home, { word: " Their ", sentence: "Their dog is big." });
  assert.equal(heard.status, 200);
  assert.deepEqual(heard.body, { clip: clipKey({ text: "their", kind: "word" }), sentenceClip: clipKey({ text: "Their dog is big.", kind: "sentence" }) });
  assert.deepEqual(said.map((s) => `${s.kind}:${s.text}`).sort(), ["sentence:Their dog is big.", "word:their"]);
  assert.equal(text((await clip(home, heard.body.clip)).body), "mp3:word:their");
  assert.equal((await clip(club, heard.body.clip)).status, 404, "another arcade's clip");
  // Heard again, and then saved: nothing is made twice.
  assert.equal((await hearIt(home, { word: "their", sentence: "Their dog is big." })).status, 200);
  assert.equal((await hearIt(home, { word: "moon" })).status, 200);
  assert.equal(said.length, 3);
  assert.equal((await save(home, { playerIds: [pip], words: WEEK, fresh: false })).status, 200);
  assert.deepEqual(said.map((s) => s.text).sort(), ["I have two cats.", "Their dog is big.", "moon", "their", "there", "two"], "the save asked only for what had not been heard");
  // "moon" was heard and is in no list: the save dropped it.
  assert.equal(await count("spelling_clips"), 5);
  assert.equal((await clip(home, clipKey({ text: "moon", kind: "word" }))).status, 404);
  // The voice down: told so, and nothing kept.
  setDown(true);
  assert.equal((await hearIt(home, { word: "soon" })).status, 500, "the stand-in voice throws; the real one answers 502");
  assert.equal(await count("spelling_clips"), 5);
});

test("hearing words counts in the arcade's day of new clips, and is refused past it", async (t) => {
  const { db, home, as } = await arcade(t);
  await countInWindow(db, speechKey(home), 24 * 60 * 60 * 1000, Date.now(), CLIPS_PER_DAY - 1);
  const hearIt = (body: unknown) => request<Reply<HearSpellingReply>>(grownup, "POST", "/spelling/say", body, as(home, true));
  assert.equal((await hearIt({ word: "moon", sentence: "The moon is up." })).status, 429, "two new clips, room for one");
  assert.equal((await hearIt({ word: "moon" })).status, 200);
  assert.equal((await hearIt({ word: "moon" })).status, 200, "held already: nothing new to count");
  assert.equal((await hearIt({ word: "soon" })).status, 429);
});

test("a list has a name: numbered in the order a player was given them unless a grown-up types one", async (t) => {
  const { home, join, save, read, query } = await arcade(t);
  const [pip, max] = [await join(home, "PIP"), await join(home, "MAX")];
  const name = async (id: string) => (await read(home)).body.lists[id].name;
  await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  assert.equal(await name(pip), "Spelling List 1");
  // Put right in place with no name sent: it keeps the one it has. With one: renamed.
  await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  assert.equal(await name(pip), "Spelling List 1");
  await save(home, { playerIds: [pip], words: WEEK, fresh: false, name: "  Unit 3:  -nk " });
  assert.equal(await name(pip), "Unit 3: -nk");
  // A new week is numbered by how many lists the player has had; a name typed for it is kept.
  await save(home, { playerIds: [pip], words: WEEK, fresh: true });
  assert.equal(await name(pip), "Spelling List 2");
  await save(home, { playerIds: [pip, max], words: [{ word: "ship" }, { word: "fish" }, { word: "dish" }], fresh: true, name: "Unit 4" });
  assert.deepEqual([await name(pip), await name(max)], ["Unit 4", "Unit 4"]);
  // Given to both with no name: each is numbered in their own order.
  await save(home, { playerIds: [pip, max], words: [{ word: "moon" }, { word: "soon" }, { word: "noon" }], fresh: true });
  assert.deepEqual([await name(pip), await name(max)], ["Spelling List 4", "Spelling List 2"]);
  assert.deepEqual(await query(`select name from spelling_lists where player_id = $1 order by created_at, retired_at nulls last`, [pip]), [{ name: "Unit 3: -nk" }, { name: "Spelling List 2" }, { name: "Unit 4" }, { name: "Spelling List 4" }]);
  // Put right in place and given to another too, no name sent: each keeps or gets their own.
  await save(home, { playerIds: [pip, max], words: [{ word: "moon" }, { word: "soon" }, { word: "room" }], fresh: false });
  assert.deepEqual([await name(pip), await name(max)], ["Spelling List 4", "Spelling List 3"]);
  // A typed name cleared (sent empty) is numbered again: the list in use is the player's newest.
  await save(home, { playerIds: [pip], words: WEEK, fresh: false, name: "Unit 5" });
  assert.equal(await name(pip), "Unit 5");
  await save(home, { playerIds: [pip], words: WEEK, fresh: false, name: "  " });
  assert.equal(await name(pip), "Spelling List 4");
  // A name that may not be kept is refused, and nothing changes.
  assert.equal((await save(home, { playerIds: [pip], words: WEEK, fresh: false, name: "<b>" })).status, 400);
  assert.equal(await name(pip), "Spelling List 4");
});
