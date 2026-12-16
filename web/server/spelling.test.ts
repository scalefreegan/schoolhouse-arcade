import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { SHARE_TOKEN_RE, shareLink, shareTokenFrom, type SharedSpellingReply, clipUrl, type ErrorReply, type GrownupSpellingReply, type HiveReply, type Player } from "../shared/wire.ts";
import { createArcade, homeArcade } from "../../scripts/db/arcades.ts";
import { countInWindow } from "../../scripts/db/limits.ts";
import { SITE_SPEECH_KEY, speechKey } from "../../scripts/db/whole.ts";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { wrap } from "./api.ts";
import { setArcadeResolver } from "./arcade.ts";
import { setDb } from "./db.ts";
import { handleGrownup } from "./grownup.ts";
import { handlePlayers } from "./players.ts";
import { clipKey, setSpeech, speechReady, ssmlOf, type ToSay } from "./speech.ts";
import { MAX_OWNED_ARCADES } from "../shared/arcades.ts";
import { CLIPS_PER_DAY, SITE_CLIPS_PER_DAY, handleSpelling, hearSpelling, saveSpelling } from "./spelling.ts";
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

/** Every clip there is: each arcade's own (sentences) and the whole site's words. */
const CLIPS = "(select key from spelling_clips union all select key from spelling_word_clips) as every_clip";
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
  assert.equal(await count(CLIPS), 5);
  // Each clip is served as the sound it is.
  const their = saved.body.lists[pip].words[0];
  const got = await clip(home, their.clip);
  assert.equal(got.status, 200);
  assert.equal(text(got.body), "mp3:word:their");
  assert.equal(text((await clip(home, their.sentenceClip!)).body), "mp3:sentence:Their dog is big.");
  assert.equal(clipUrl(their.clip), `/api/spelling/clip/${their.clip}`);
});

test("a word already said is not said again; a list put right stays the same list; a sentence nothing says is dropped, and a word is kept", async (t) => {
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
  assert.equal(await count(CLIPS), 5, "their, there, too and the new sentence; and two, which no list says: a word is kept for good");
  assert.equal(await count("spelling_clips"), 1, "the arcade's own is its one sentence: the two reworded or taken out are gone");
});

test("a new week retires the list in use and keeps it, with its clips", async (t) => {
  const { home, join, save, read, count, query } = await arcade(t);
  const pip = await join(home, "PIP");
  await save(home, { playerIds: [pip], words: WEEK, fresh: true });
  await query(`insert into spelling_progress (player_id, word, rung, ladder) values ($1, 'there', 3, 5)`, [pip]);
  const next = await save(home, { playerIds: [pip], words: [{ word: "there" }, { word: "ship" }, { word: "fish" }], fresh: true });
  assert.equal(next.status, 200);
  assert.deepEqual(next.body.lists[pip].words.map((w) => [w.word, w.rung]), [["there", 3], ["ship", 0], ["fish", 0]], "a word that comes back keeps its place on the ladder");
  assert.deepEqual(await query(`select (retired_at is null) as in_use, count(*)::int as n from spelling_lists group by 1 order by 1`), [{ in_use: false, n: 1 }, { in_use: true, n: 1 }]);
  assert.equal(await count(CLIPS), 7, "last week's five are still said by the list that was kept");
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
  assert.deepEqual([await count("spelling_lists"), await count("spelling_words"), await count(CLIPS)], [0, 0, 0]);
  assert.equal((await request(grownup, "POST", "/spelling", {}, { host: "localhost:38900", "x-schoolhouse-arcade": "1", [ARCADE_HEADER]: home, "x-grownup-pin": PIN })).status, 405);
});

test("a sentence's clip is its own arcade's; a word's is the whole site's, said once", async (t) => {
  const { home, club, join, save, clip, said } = await arcade(t);
  const pip = await join(home, "PIP");
  const saved = await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  const { clip: word, sentenceClip } = saved.body.lists[pip].words[0];
  const sentence = sentenceClip!;
  assert.equal((await clip(home, word)).status, 200);
  assert.equal((await clip(home, sentence)).status, 200);
  assert.equal((await clip(club, sentence)).status, 404, "another arcade's sentence");
  assert.equal((await clip(club, word)).status, 200, "a word is nobody's");
  for (const bad of ["nope", "../../etc/passwd", word.toUpperCase(), `${word}0`]) assert.equal((await clip(home, bad)).status, 404, bad);
  assert.equal((await request(spelling, "GET", "/", undefined, { host: "localhost:38900", "x-schoolhouse-arcade": "1" })).status, 404);
  assert.equal((await request(spelling, "POST", `/clip/${word}`, {}, { host: "localhost:38900", "x-schoolhouse-arcade": "1" })).status, 405);
  // The same list in the other arcade: its words are there already; only its sentences are said, and are its own.
  said.length = 0;
  const roo = await join(club, "ROO");
  await save(club, { playerIds: [roo], words: WEEK, fresh: false });
  assert.deepEqual(said.map((s) => s.kind), ["sentence", "sentence"], "no word was said twice");
  assert.equal((await clip(club, sentence)).status, 200);
});

test("when the voice fails, or there is none, nothing is saved and nothing is counted against the day", async (t) => {
  const { home, join, save, count, setDown, db } = await arcade(t);
  const pip = await join(home, "PIP");
  setDown(true);
  const failed = await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  assert.equal(failed.status, 500, "a stand-in that throws is this server's error; the real voice answers 502 with a sentence");
  assert.deepEqual([await count("spelling_lists"), await count(CLIPS)], [0, 0]);
  assert.equal(await countInWindow(db, speechKey(home), DAY_MS, Date.now(), 0), 0);

  // No stand-in and no key: the server says the voice is not set up, and the editor is told so.
  setSpeech(null);
  assert.equal(speechReady(), false);
  const none = await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  assert.deepEqual([none.status, none.body.code], [503, "no_voice"]);
  assert.deepEqual([await count("spelling_lists"), await count(CLIPS)], [0, 0]);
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
  const kept = await count(CLIPS);
  assert.ok(kept >= 2 && kept <= 5, `the clips made before it broke are kept (${kept}), and the rest were never asked for`);
  assert.equal(said.length, kept);
  assert.equal(await count("spelling_lists"), 0, "but no list");
  assert.equal(await countInWindow(db, speechKey(home), DAY_MS, Date.now(), 0), kept, "and they count against the day");
  during.each = null;
  said.length = 0;
  assert.equal((await save(home, { playerIds: [pip], words, fresh: false })).status, 200);
  assert.equal(said.length, words.length - kept, "only the rest");
  assert.equal(await count(CLIPS), words.length);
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

test("a sentence's clip dropped by another save while this one was being said: this one is refused whole, and saves the next time", async (t) => {
  const { home, join, save, said, during, query, count } = await arcade(t);
  const [pip, max] = [await join(home, "PIP"), await join(home, "MAX")];
  const ship = { word: "ship", sentence: "The ship is big." };
  await save(home, { playerIds: [pip], words: [ship, { word: "fish" }, { word: "dish" }], fresh: false });
  // Max's save finds the sentence held and asks only for "wish". While that
  // is said, Pip's list stops saying the sentence (as another save would leave it).
  during.each = async () => {
    await query(`delete from spelling_clips where key = (select sentence_clip from spelling_words where word = 'ship' limit 1)`);
  };
  const lost = await save(home, { playerIds: [max], words: [ship, { word: "fish" }, { word: "wish" }], fresh: false });
  assert.deepEqual([lost.status, lost.body.code], [409, "save_again"]);
  assert.equal(await count("spelling_lists"), 1, "Max has no list pointing at a clip that is gone");
  during.each = null;
  said.length = 0;
  const again = await save(home, { playerIds: [max], words: [ship, { word: "fish" }, { word: "wish" }], fresh: false });
  assert.equal(again.status, 200);
  assert.deepEqual(said.map((s) => s.text), ["The ship is big."], "only what was lost is said again");
  const dangling = await query(`select w.word from spelling_words w where not exists (select 1 from ${CLIPS} where every_clip.key = w.clip) or (w.sentence_clip is not null and not exists (select 1 from spelling_clips c where c.key = w.sentence_clip))`);
  assert.deepEqual(dangling, [], "and every word and sentence of every list has its clip");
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
  assert.equal(await count(CLIPS), 5);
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

test("a word is heard before its list is saved: the clip a save would make, made once, behind the PIN; a sentence no list comes to say is dropped", async (t) => {
  const { db, home, club, as, join, save, clip, count, said, setDown } = await arcade(t);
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
  assert.equal((await clip(club, heard.body.sentenceClip!)).status, 404, "another arcade's sentence");
  // Heard again, and then saved: nothing is made twice.
  assert.equal((await hearIt(home, { word: "their", sentence: "Their dog is big." })).status, 200);
  assert.equal((await hearIt(home, { word: "moon" })).status, 200);
  assert.equal(said.length, 3);
  assert.equal((await save(home, { playerIds: [pip], words: WEEK, fresh: false })).status, 200);
  assert.deepEqual(said.map((s) => s.text).sort(), ["I have two cats.", "Their dog is big.", "moon", "their", "there", "two"], "the save asked only for what had not been heard");
  // "moon" was heard and is in no list: a word is kept all the same.
  assert.equal(await count(CLIPS), 6);
  assert.equal((await clip(home, clipKey({ text: "moon", kind: "word" }))).status, 200);
  // A sentence heard and not saved is the arcade's own: it goes at the next save,
  const up = clipKey({ text: "The moon is up.", kind: "sentence" });
  assert.equal((await hearIt(home, { word: "moon", sentence: "The moon is up." })).status, 200);
  assert.equal((await clip(home, up)).status, 200);
  assert.equal((await save(home, { playerIds: [pip], words: WEEK, fresh: false })).status, 200);
  assert.equal((await clip(home, up)).status, 404);
  // or, with no save, at a hear more than an hour on (not at one just after).
  const t0 = Date.now() + 5000;
  await hearSpelling(db, home, { word: "moon", sentence: "The moon is up." }, t0);
  await hearSpelling(db, home, { word: "soon", sentence: "See you soon." }, t0 + 60_000);
  assert.equal((await clip(home, up)).status, 200, "a minute on: still there to save");
  await hearSpelling(db, home, { word: "noon" }, t0 + 2 * 60 * 60 * 1000);
  assert.equal((await clip(home, up)).status, 404);
  // Heard again after it went: made again, and there to play (never dropped by the hear that returns it).
  const back = await hearSpelling(db, home, { word: "moon", sentence: "The moon is up." }, t0 + 2 * 60 * 60 * 1000 + 1);
  assert.equal((await clip(home, back.sentenceClip!)).status, 200);
  const sofar = said.length;
  const later = await hearSpelling(db, home, { word: "moon", sentence: "The moon is up." }, t0 + 5 * 60 * 60 * 1000);
  assert.equal((await clip(home, later.sentenceClip!)).status, 200, "hours on, heard again: it is there");
  assert.equal(said.length, sofar, "and was not said again");
  await save(home, { playerIds: [pip], words: WEEK, fresh: false });
  assert.equal(await count("spelling_clips"), 2, "the list's two sentences are all the arcade holds");
  // The voice down: told so, and nothing kept.
  setDown(true);
  assert.equal((await hearIt(home, { word: "boom" })).status, 500, "the stand-in voice throws; the real one answers 502");
  assert.equal(await count(CLIPS), 8);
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

test("the whole site's new clips in a day have a ceiling, whichever arcade asks", async (t) => {
  const { db, home, club, join, said } = await arcade(t);
  const [pip, roo] = [await join(home, "PIP"), await join(club, "ROO")];
  const now = Date.now();
  await saveSpelling(db, home, { playerIds: [pip], words: WEEK, fresh: false }, now);
  assert.equal(await countInWindow(db, SITE_SPEECH_KEY, DAY_MS, now, 0), 5);
  await countInWindow(db, SITE_SPEECH_KEY, DAY_MS, now, SITE_CLIPS_PER_DAY - 5 - 1);
  said.length = 0;
  // Another arcade, which has had nothing said today: two new words is one too many for the site.
  await assert.rejects(saveSpelling(db, club, { playerIds: [roo], words: [{ word: "their" }, { word: "ship" }, { word: "fish" }], fresh: false }, now), (e: { status?: number }) => e.status === 429);
  assert.equal(said.length, 0);
  // One is not; and words the site has cost nothing.
  await saveSpelling(db, club, { playerIds: [roo], words: [{ word: "their" }, { word: "there" }, { word: "ship" }], fresh: false }, now);
  assert.deepEqual(said.map((s) => s.text), ["ship"]);
  await assert.rejects(hearSpelling(db, club, { word: "fish" }, now), (e: { status?: number }) => e.status === 429);
  // Tomorrow is another day.
  await hearSpelling(db, club, { word: "fish" }, now + DAY_MS);
});

// PGlite has one connection and runs transactions one at a time, so this
// shows the check and the count are in one transaction or statement, not that
// Postgres's own locks hold between connections: after a change to them, run
// the same burst on a throwaway Postgres.
test("words asked for all at once cannot get past either day's ceiling, and one the voice did not make is given back", async (t) => {
  const { db, home, club, said, setDown } = await arcade(t);
  const now = Date.now();
  const word = (i: number) => `w${[...String(i).padStart(3, "0")].map((d) => "abcdefghij"[Number(d)]).join("")}`;
  const ask = async (who: string, from: number, n: number) => {
    const all = await Promise.allSettled(Array.from({ length: n }, (_, i) => hearSpelling(db, who, { word: word(from + i) }, now)));
    return all.filter((r) => r.status === "fulfilled").length;
  };
  const used = (key: string) => countInWindow(db, key, DAY_MS, now, 0);
  // The arcade's: room for three.
  await countInWindow(db, speechKey(home), DAY_MS, now, CLIPS_PER_DAY - 3);
  assert.equal(await ask(home, 0, 20), 3);
  assert.deepEqual([said.length, await used(speechKey(home)), await used(SITE_SPEECH_KEY)], [3, CLIPS_PER_DAY, 3], "and what was refused took nothing from the site's day");
  // The site's: room for two, in an arcade with its whole day left.
  await countInWindow(db, SITE_SPEECH_KEY, DAY_MS, now, SITE_CLIPS_PER_DAY - 3 - 2);
  said.length = 0;
  assert.equal(await ask(club, 100, 20), 2);
  assert.deepEqual([said.length, await used(speechKey(club)), await used(SITE_SPEECH_KEY)], [2, 2, SITE_CLIPS_PER_DAY], "nor what was refused by the site's from the arcade's");
  // Tomorrow, with the voice down: nothing is spent.
  setDown(true);
  await assert.rejects(hearSpelling(db, club, { word: "moon" }, now + DAY_MS));
  assert.deepEqual([await countInWindow(db, speechKey(club), DAY_MS, now + DAY_MS, 0), await countInWindow(db, SITE_SPEECH_KEY, DAY_MS, now + DAY_MS, 0)], [0, 0]);
});

test("one grown-up's arcades cannot between them use up the whole site's day", () => {
  assert.ok(MAX_OWNED_ARCADES * CLIPS_PER_DAY < SITE_CLIPS_PER_DAY);
});

test("a list is shared by link: another arcade looks at it and takes a copy, and nothing is said again", async (t) => {
  const { home, club, as, join, save, read, clip, said, query } = await arcade(t);
  const [pip, roo, kit] = [await join(home, "PIP"), await join(club, "ROO"), await join(club, "KIT")];
  const post = (a: string, path: string, body: unknown, pin = true) => request<Reply<GrownupSpellingReply>>(grownup, "POST", path, body, as(a, pin));
  const look = (a: string, token: string, pin = true) => request<Reply<SharedSpellingReply>>(grownup, "POST", "/spelling/shared", { token }, as(a, pin));
  const words = [{ word: "their", kind: "trick", sentence: "Their dog is big." }, { word: "ship" }, { word: "fish" }];
  await save(home, { playerIds: [pip], words, fresh: false, name: "Unit 3" });

  // Behind the PIN, for a player of this arcade who has a list.
  assert.equal((await post(home, "/spelling/share", { playerId: pip, on: true }, false)).status, 401);
  assert.equal((await post(club, "/spelling/share", { playerId: pip, on: true })).status, 404, "another arcade's player");
  assert.equal((await post(club, "/spelling/share", { playerId: roo, on: true })).status, 409, "no list to share");
  const shared = await post(home, "/spelling/share", { playerId: pip, on: true });
  assert.equal(shared.status, 200);
  const token = shared.body.shares[pip];
  assert.match(token, SHARE_TOKEN_RE);
  assert.equal((await post(home, "/spelling/share", { playerId: pip, on: true })).body.shares[pip], token, "shared already: the same link");
  assert.equal(shareTokenFrom(shareLink("https://example.test", token)), token);
  assert.equal(shareTokenFrom(` ${token} `), token);
  assert.equal(shareTokenFrom("https://example.test/#/list/nope"), null);

  // Whoever has the link reads the name and the words: nothing of the player, no id.
  assert.equal((await look(club, token, false)).status, 401);
  const seen = await look(club, token);
  assert.deepEqual(seen.body, { name: "Unit 3", words: [{ word: "their", kind: "trick", sentence: "Their dog is big." }, { word: "ship", kind: "core", sentence: null }, { word: "fish", kind: "core", sentence: null }] });
  assert.ok(!JSON.stringify(seen.body).includes(pip) && !JSON.stringify(seen.body).includes("PIP"));
  for (const bad of ["nope", "a".repeat(22), `${token}x`]) assert.equal((await look(club, bad)).status, 404, bad);

  // A copy for two players of the other arcade: the voice is not asked for anything.
  said.length = 0;
  assert.equal((await post(club, "/spelling/import", { token, playerIds: [roo, kit] }, false)).status, 401);
  assert.equal((await post(club, "/spelling/import", { token, playerIds: [pip] })).status, 404, "only for players of the arcade that asks");
  const got = await post(club, "/spelling/import", { token, playerIds: [roo, kit] });
  assert.equal(got.status, 200);
  assert.equal(said.length, 0, "the words are the site's, the sentence was copied");
  for (const id of [roo, kit]) {
    assert.equal(got.body.lists[id].name, "Unit 3");
    assert.deepEqual(got.body.lists[id].words.map((w) => `${w.word}:${w.kind}:${w.rung}`), ["their:trick:0", "ship:core:0", "fish:core:0"]);
  }
  assert.deepEqual(got.body.shares, {}, "a copy is not itself shared");
  const sentence = got.body.lists[roo].words[0].sentenceClip!;
  assert.equal((await clip(club, sentence)).status, 200, "the copied sentence plays in the arcade that took it");
  // Taken again: the same words, so the list in use is put right in place, not doubled.
  await post(club, "/spelling/import", { token, playerIds: [roo] });
  assert.deepEqual(await query(`select count(*)::int as n from spelling_lists where player_id = $1`, [roo]), [{ n: 1 }]);

  // A copy: the first list changing does not reach it; the link gives the list as it is now.
  await save(home, { playerIds: [pip], words: [...words, { word: "dish" }], fresh: false });
  assert.equal((await read(club)).body.lists[roo].words.length, 3);
  assert.equal((await look(club, token)).body.words.length, 4);
  // The copy outlives the first arcade's sentence: reworded there, it still plays here.
  await save(home, { playerIds: [pip], words: [{ word: "their", kind: "trick" }, { word: "ship" }, { word: "fish" }], fresh: false });
  assert.equal((await clip(home, sentence)).status, 404);
  assert.equal((await clip(club, sentence)).status, 200);

  // Switched off: the link leads nowhere, for looking and for copying; shared again, it is a new link.
  const off = await post(home, "/spelling/share", { playerId: pip, on: false });
  assert.deepEqual(off.body.shares, {});
  assert.equal((await look(club, token)).status, 404);
  assert.equal((await post(club, "/spelling/import", { token, playerIds: [kit] })).status, 404);
  assert.notEqual((await post(home, "/spelling/share", { playerId: pip, on: true })).body.shares[pip], token);
  // A new week retires the list: its link ends with it (there would be no way left to switch it off).
  const kept = (await read(home)).body.shares[pip];
  assert.equal((await look(club, kept)).status, 200);
  await save(home, { playerIds: [pip], words: [{ word: "moon" }, { word: "soon" }, { word: "noon" }], fresh: true });
  assert.deepEqual((await read(home)).body.shares, {}, "the new week's list is not shared");
  assert.equal((await look(club, kept)).status, 404);
  assert.equal((await post(club, "/spelling/import", { token: kept, playerIds: [kit] })).status, 404);
  assert.deepEqual(await query(`select count(*)::int as n from spelling_shares`), [{ n: 0 }]);
  // A player retired: their list's link ends too.
  const last = (await post(home, "/spelling/share", { playerId: pip, on: true })).body.shares[pip];
  assert.equal((await look(club, last)).status, 200);
  assert.equal((await request(grownup, "DELETE", `/players/${pip}`, undefined, as(home, true))).status, 200);
  assert.equal((await look(club, last)).status, 404);
  assert.deepEqual(await query(`select count(*)::int as n from spelling_shares`), [{ n: 0 }]);
  // A token is never in an address: the route with one in its path is no route.
  assert.equal((await request(grownup, "GET", `/spelling/shared/${last}`, undefined, as(club, true))).status, 404);
});
