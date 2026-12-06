import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { badgeById, newBadges } from "../badges.ts";
import { ticketLines } from "../tickets.ts";
import { seeded } from "../deal.ts";
import { GAMES } from "../games.ts";
import { guestReply } from "../guest.ts";
import type { AnswerInput } from "../play.ts";
import { RuleError } from "../play.ts";
import { RULES } from "../rules.ts";
import { sayUrl, wordById } from "../sightwords/words.ts";
import { LETTERS, OWN_SOUNDS, PAIRS, SPEECH_DIR, allClips, letterClip, letterUrl, soundClip, soundUrl, soundUrls, soundsOf } from "./letters.ts";
import { LIST_MAX, RUNGS, TOP_RUNG, WORD_MAX, cleanWord, type Rung } from "./list.ts";
import { askFor, blanksFor, roundPlan, testPlan, writePlan } from "./pick.ts";
import { FULL_HIVE_BONUS, REVIEW_POOL, KIND_CODE, MADE_MAX, MIN_ANSWER_MS, ROUND_WORDS, SAMPLE_WORDS, WRITE_PAY, answerText, climb, climbed, kindAt, mayAsk, parseAnswer, pay, roundLength, sealedBy, settle, starsFor } from "./rules.ts";
import { PACE, advance, lettersOf, lookMs, madeOf, sealable, startSession, typedKind, waited, type Session, type SessionEvent } from "./session.ts";

const CONFIG = { level: "list", mode: "practice", skill: "hive" };
const WORDS = ["their", "there", "two", "friend", "because", "said", "people", "would", "could", "night"];
const refused = (fn: () => unknown, what: RegExp) => assert.throws(fn, (e) => e instanceof RuleError && what.test(e.message));
const play = (s: Session, ...events: SessionEvent[]) => events.reduce(advance, s);

test("the game is listed, live, with rules; its ids are the ones stored on plays; a guest's words are ones the arcade already says", () => {
  const game = GAMES.find((g) => g.id === "spelling-hive")!;
  assert.deepEqual([game.status, game.group], ["live", "reading"]);
  const rules = RULES["spelling-hive"];
  assert.deepEqual([rules.levels.map((l) => l.id), rules.modes.map((m) => [m.id, m.board]), rules.skills.map((s) => s.id)], [["list"], [["practice", null], ["test", null], ["write", null], ["review", null]], ["hive"]]);
  assert.deepEqual(KIND_CODE, { copy: "c", fill: "f", fix: "x", look: "l", spell: "s", write: "w" });
  assert.equal(new Set(SAMPLE_WORDS).size, SAMPLE_WORDS.length);
  for (const w of SAMPLE_WORDS) {
    assert.equal(cleanWord(w), w);
    assert.ok(fs.existsSync(new URL(`../../public${sayUrl(wordById(w)!)}`, import.meta.url)), `${w} has a clip`);
  }
});

test("every letter a word may hold has a clip that says its name; what is not a letter has none", () => {
  assert.equal(LETTERS.join(""), "abcdefghijklmnopqrstuvwxyz");
  const manifest = JSON.parse(fs.readFileSync(new URL(`../../public/${SPEECH_DIR}/manifest.json`, import.meta.url), "utf8")) as { clips: Record<string, { kind: string; letter: string }> };
  assert.deepEqual(Object.keys(manifest.clips).sort(), allClips().sort());
  for (const letter of LETTERS) {
    assert.ok(fs.statSync(new URL(`../../public${letterUrl(letter)}`, import.meta.url)).size > 1000, `${letter} has a clip`);
    assert.deepEqual([manifest.clips[letterClip(letter)].kind, manifest.clips[letterClip(letter)].letter], ["letter", letter]);
    assert.equal(cleanWord(letter.repeat(2)), letter.repeat(2), "and is a letter a word may hold");
  }
  for (const not of ["", "A", "ab", "1", "é", "-"]) assert.equal(letterUrl(not), null);
});

test("every letter and pair has a sound with a clip on disk: Sound Machine's, or one of the game's own", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL(`../../public/${SPEECH_DIR}/manifest.json`, import.meta.url), "utf8")) as { clips: Record<string, { kind: string; unit: string }> };
  for (const unit of [...LETTERS, ...PAIRS]) {
    const url = soundUrl(unit);
    assert.ok(url && fs.statSync(new URL(`../../public${url}`, import.meta.url)).size > 500, `${unit} has a sound`);
  }
  for (const unit of OWN_SOUNDS) assert.deepEqual([manifest.clips[soundClip(unit)].kind, manifest.clips[soundClip(unit)].unit, soundUrl(unit)], ["letter-sound", unit, `/${SPEECH_DIR}/sound-${unit}.mp3`]);
  // c is the hard one, ck and a lone q are k; a pair is not the sum of its letters.
  assert.equal(soundUrl("c"), soundUrl("k"));
  assert.equal(soundUrl("ck"), soundUrl("k"));
  assert.equal(soundUrl("q"), soundUrl("k"));
  assert.notEqual(soundUrl("sh"), soundUrl("s"));
  for (const not of ["", "A", "ab", "1", "é", "constructor"]) assert.equal(soundUrl(not), null);
  assert.equal(new Set(soundUrls()).size, soundUrls().length);
  assert.ok(soundUrls().length >= 26);
});

test("what has been made is sounded a letter at a time, a pair side by side as one, an empty place parting it", () => {
  const units = (made: string) => soundsOf([...made].map((c) => (c === "_" ? null : c))).map((u) => [u.from, u.to]);
  assert.deepEqual(units("ship"), [[0, 1], [2, 2], [3, 3]]);
  assert.deepEqual(units("duck"), [[0, 0], [1, 1], [2, 3]]);
  assert.deepEqual(units("quit"), [[0, 1], [2, 2], [3, 3]]);
  assert.deepEqual(units("match"), [[0, 0], [1, 1], [2, 2], [3, 4]], "left to right: t, then ch");
  assert.deepEqual(units("s_h"), [[0, 0], [2, 2]], "a gap between them: two letters");
  assert.deepEqual(units("_s"), [[1, 1]]);
  assert.deepEqual(units("hs"), [[0, 0], [1, 1]], "the other way round is no pair");
  assert.deepEqual(units(""), []);
  assert.equal(soundsOf(["s", "h"])[0].url, soundUrl("sh"));
  assert.equal(soundsOf(["t", "h", "e", "i", "r"]).length, 4, "their: th, e, i, r (the usual sounds, not the word's)");
});

test("an answer is written as its rung and the letters made, and read back the same; anything else is not an answer", () => {
  for (const kind of [...RUNGS, "write"] as const) assert.deepEqual(parseAnswer(answerText(kind, "thier")), { kind, made: "thier", written: false });
  assert.equal(answerText("spell", "their", true), "s:their+");
  assert.deepEqual(parseAnswer("s:their+"), { kind: "spell", made: "their", written: true });
  for (const bad of ["c:their+", "w:their+", "s:their++", "s:+", "+"]) assert.equal(parseAnswer(bad), null, bad);
  for (const bad of ["", "s", "s:", ":their", "q:their", "s:Their", "s:the ir", "s:their:x", `s:${"a".repeat(MADE_MAX + 1)}`, "spell:their"]) assert.equal(parseAnswer(bad), null, bad);
});

test("the ladder: a right answer is a rung up from where it was asked and never down; a miss is one rung down, never under the floor", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9, -1].map(kindAt), ["copy", "fill", "fix", "look", "spell", "spell", "spell", "copy"]);
  assert.deepEqual(RUNGS.map((kind, i) => climb(i, kind, true)), [1, 2, 3, 4, TOP_RUNG]);
  assert.equal(TOP_RUNG, 5);
  assert.equal(climb(TOP_RUNG, "spell", true), TOP_RUNG);
  assert.equal(climb(3, "copy", true), 3, "a word copied on a screen that fell behind keeps what it had");
  assert.equal(climb(0, "spell", true), TOP_RUNG, "typed right from hearing it is the top, from anywhere");
  assert.deepEqual([5, 4, 3, 1, 0].map((r) => climb(r, "spell", false)), [4, 3, 2, 0, 0]);
  // Looked at, hidden and typed right: one rung up, to where it is only heard. Missed: back to its mixed-up letters.
  assert.deepEqual([climb(3, "look", true), climb(3, "look", false), climb(TOP_RUNG, "look", true)], [4, 2, TOP_RUNG]);
  const now = climbed({ their: 2, two: 5 }, [
    { fact: "their", given: "x:their" },
    { fact: "two", given: "s:too" },
    { fact: "new", given: "c:new" },
    { fact: "odd", given: 7 },
  ]);
  assert.deepEqual(now, { their: 3, two: 4, new: 1 });
});

test("a round is up to eight of the list's words, none twice, each on its own rung; a word still climbing comes before one at the top", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const list = WORDS.map((word, i) => ({ word, rung: i % (TOP_RUNG + 1) }));
    const plan = roundPlan(list, seeded(seed));
    assert.equal(plan.length, ROUND_WORDS);
    assert.equal(new Set(plan.map((p) => p.word)).size, ROUND_WORDS);
    for (const p of plan) assert.equal(p.kind, kindAt(list.find((w) => w.word === p.word)!.rung));
    // Ten words, two at the top: all eight still climbing are asked.
    assert.ok(plan.every((p) => list.find((w) => w.word === p.word)!.rung < TOP_RUNG));
  }
  assert.equal(roundPlan(WORDS.slice(0, 3).map((word) => ({ word, rung: 0 })), seeded(1)).length, 3, "a short list is asked whole");
  const done = roundPlan(WORDS.map((word) => ({ word, rung: TOP_RUNG })), seeded(2));
  assert.deepEqual([done.length, new Set(done.map((p) => p.kind)).size, done[0].kind], [ROUND_WORDS, 1, "spell"], "a full hive is still played");
  assert.deepEqual([roundLength(3), roundLength(8), roundLength(LIST_MAX)], [3, 8, 8]);
  const orders = new Set(Array.from({ length: 12 }, (_, seed) => roundPlan(WORDS.map((word) => ({ word, rung: 0 })), seeded(seed)).map((p) => p.word).join(" ")));
  assert.ok(orders.size > 6, "and no two rounds are the same mix");
});

test("what each rung shows: the word can always be made from it, with only as much help as the rung gives", () => {
  const longest = "a".repeat(WORD_MAX);
  for (const word of [...WORDS, "at", "see", "eee", "banana", longest]) {
    for (let seed = 1; seed <= 12; seed++) {
      const letters = [...word].sort().join("");
      const copy = askFor(word, "copy", seeded(seed));
      assert.ok(copy.fixed.every((c) => c === null));
      assert.equal(copy.tray.length, word.length + 2);
      assert.equal([...copy.tray].sort().join("").length, word.length + 2);
      for (const c of new Set(word)) assert.ok(copy.tray.filter((t) => t === c).length === [...word].filter((x) => x === c).length, `copy ${word}: only the word's own ${c}s`);

      const fill = askFor(word, "fill", seeded(seed));
      const holes = fill.fixed.filter((c) => c === null).length;
      assert.equal(holes, blanksFor(word.length));
      assert.ok(holes >= 1 && holes < word.length, `fill ${word}: something shown, something missing`);
      fill.fixed.forEach((c, i) => assert.ok(c === null || c === word[i]));
      const missing = [...word].filter((_, i) => fill.fixed[i] === null);
      assert.equal(fill.tray.length, holes + 2);
      for (const c of missing) assert.ok(fill.tray.includes(c));

      const fix = askFor(word, "fix", seeded(seed));
      assert.equal([...fix.tray].sort().join(""), letters);
      if (new Set(word).size > 1) assert.notEqual(fix.tray.join(""), word, `fix ${word}: never handed over in order`);

      // Look and Spell put nothing on the screen to make the word from: it is typed.
      for (const typed of ["look", "spell"] as const) assert.deepEqual(askFor(word, typed, seeded(seed)), { fixed: [...word].map(() => null), tray: [] });
    }
  }
});

test("settle judges what was made against the word, for any rung, and refuses what could not be a round of this list", () => {
  // Each word stands where it is asked: their on copy, because on fill, friend on fix, the rest at the top.
  const stands: Record<string, number> = { their: 0, because: 1, friend: 2 };
  const given = { words: WORDS.map((word) => ({ word, rung: stands[word] ?? TOP_RUNG })) };
  const answers: AnswerInput[] = [
    { fact: "their", given: "c:their", ms: 3000 },
    { fact: "there", given: "s:there", ms: 200 },
    { fact: "two", given: "s:too", ms: 4000 },
    { fact: "friend", given: "x:friend", ms: 2500.4 },
    { fact: "because", given: "f:because", ms: 5000 },
    { fact: "said", given: "s:said", ms: 5000 },
    { fact: "people", given: "s:people", ms: 5000 },
    { fact: "would", given: "s:would", ms: 5000 },
  ];
  const all = settle(CONFIG, answers, given);
  assert.deepEqual([all.right, all.wrong, all.finished, all.stars, all.bestCombo, all.board], [7, 1, true, 2, 5, null]);
  assert.equal(all.score, 100 + 120 + (100 + 120 + 140 + 160 + 180));
  assert.deepEqual(all.answers.map((a) => a.ms), [3000, MIN_ANSWER_MS, 4000, 2500, 5000, 5000, 5000, 5000]);
  assert.equal(all.timeMs, 30500);
  assert.equal(pay(CONFIG, all), 1 + 2 + 1 + 1 + 2 + 2 + 2, "one for a word made with help, two for one typed from hearing it");
  const some = settle(CONFIG, answers.slice(0, 3), given);
  assert.deepEqual([some.finished, some.stars, some.right], [false, 0, 2]);
  assert.deepEqual([settle(CONFIG, [], given).finished, settle(CONFIG, [], given).score], [false, 0]);

  // A short list is a short round, and is finished when all of it is asked.
  const three = { words: ["their", "there", "two"].map((word) => ({ word, rung: 4 })) };
  const short = settle(CONFIG, answers.slice(0, 3), three);
  assert.deepEqual([short.finished, short.stars], [true, 1]);
  assert.deepEqual([starsFor(8, 8), starsFor(7, 8), starsFor(5, 8), starsFor(4, 8), starsFor(3, 3), starsFor(2, 3), starsFor(1, 3), starsFor(0, 0)], [3, 2, 1, 0, 3, 1, 0, 0]);

  refused(() => settle(CONFIG, [{ fact: "night", given: "s:night", ms: 1 }], three), /not a word on the list/);
  // The rung is the server's to say: a word may be asked on the rung it stands on or a lower one, never a higher.
  const low = { words: [{ word: "their", rung: 1 }, { word: "there", rung: 0 }, { word: "two", rung: 2 }] };
  for (const [fact, kind] of [["their", "x"], ["their", "s"], ["there", "f"], ["two", "l"], ["two", "s"]]) refused(() => settle(CONFIG, [{ fact, given: `${kind}:${fact}`, ms: 1 }], low), /not that far up its ladder/);
  const under = settle(CONFIG, [{ fact: "their", given: "c:their", ms: 1 }, { fact: "there", given: "c:there", ms: 1 }, { fact: "two", given: "x:two", ms: 1 }], low);
  assert.deepEqual([under.right, pay(CONFIG, under)], [3, 3]);
  assert.deepEqual(climbed({ their: 1, there: 0, two: 2 }, under.answers), { their: 1, there: 1, two: 3 }, "a word copied from a rung up stays where it was");
  // Look: the word was shown first, so it pays as a word made with help, and may not be asked as one only heard.
  const looked = { words: [{ word: "their", rung: 3 }, { word: "there", rung: 3 }] };
  const seen = settle(CONFIG, [{ fact: "their", given: "l:their", ms: 1 }, { fact: "there", given: "l:their", ms: 1 }], looked);
  assert.deepEqual([seen.right, seen.wrong, pay(CONFIG, seen)], [1, 1, 1]);
  assert.deepEqual(climbed({ their: 3, there: 3 }, seen.answers), { their: 4, there: 2 });
  // A word on Look may be asked as Spell, the harder ask (and how a screen from before Look asks it): typed right it is at the top, and pays so.
  const heard = settle(CONFIG, [{ fact: "their", given: "s:their", ms: 1 }, { fact: "there", given: "s:thier", ms: 1 }], looked);
  assert.deepEqual([heard.right, pay(CONFIG, heard), climbed({ their: 3, there: 3 }, heard.answers)], [1, 2, { their: TOP_RUNG, there: 2 }]);
  assert.deepEqual([mayAsk("spell", 3), mayAsk("spell", 2), mayAsk("look", 2), mayAsk("look", 3), mayAsk("copy", 5), mayAsk("spell", 4)], [true, false, false, true, true, true]);
  refused(() => settle(CONFIG, [{ fact: "their", given: "l:their+", ms: 1 }], looked), /how the word was asked/);
  refused(() => settle(CONFIG, [answers[0], answers[0]], given), /once in a round/);
  refused(() => settle(CONFIG, [...answers, { fact: "could", given: "s:could", ms: 1 }], given), /not a round/);
  refused(() => settle(CONFIG, [{ fact: "their", given: 5, ms: 1 }], given), /how the word was asked/);
  refused(() => settle(CONFIG, [{ fact: "their", given: "their", ms: 1 }], given), /how the word was asked/);
  refused(() => settle(CONFIG, [{ fact: "their", given: `s:${"a".repeat(40)}`, ms: 1 }], given), /how the word was asked/);
  for (const ms of [-1, Number.NaN, 11 * 60_000]) refused(() => settle(CONFIG, [{ fact: "their", given: "s:their", ms }], given), /time is out of range/);
  refused(() => settle({ ...CONFIG, level: "a" }, [], given), /no level/);
  refused(() => settle({ ...CONFIG, mode: "quiz" }, [], given), /no game/);
  refused(() => settle({ ...CONFIG, skill: "easy" }, [], given), /no skill/);
  for (const none of [{ words: [] }, {}, null]) refused(() => settle(CONFIG, [], none), /no spelling list/);
});

test("a guest plays the sample list, scored in the browser: nothing is handed to settle, the words are the arcade's own, and any rung may be asked", () => {
  const answers = SAMPLE_WORDS.map((w) => ({ fact: w, given: answerText("copy", w), ms: 2000 }));
  const { reply, stars } = guestReply(RULES["spelling-hive"], CONFIG, answers, {});
  assert.deepEqual([reply.right, reply.finished, reply.starsAfter, stars.list], [SAMPLE_WORDS.length, true, 3, 3]);
  refused(() => settle(CONFIG, [{ fact: "friend", given: "s:friend", ms: 1 }]), /not a word on the list/);
  assert.equal(settle(CONFIG, [{ fact: "said", given: "s:said", ms: 1 }]).right, 1);
});

/** Make `made` on the word up now, by its tiles or its keys. */
function make(s: Session, made: string): Session {
  const ask = s.ask!;
  if (ask.kind === "write") return advance(s, { type: "ink", inked: true });
  if (typedKind(ask.kind)) return [...made].reduce((at, letter) => advance(at, { type: "key", letter }), s);
  let at = s;
  ask.fixed.forEach((shown, i) => {
    if (shown !== null) return;
    const tile = ask.tray.findIndex((t, n) => t === made[i] && !at.placed.includes(n));
    at = advance(at, { type: "place", tile: tile >= 0 ? tile : ask.tray.findIndex((_, n) => !at.placed.includes(n)) });
  });
  return at;
}

test("a round, event by event: a word comes, tiles go to the first empty place and come back, OK waits for a whole word, and the next waits for the answer's time on show", () => {
  const list = [
    { word: "their", rung: 0 },
    { word: "there", rung: 1 },
    { word: "two", rung: 2 },
    { word: "said", rung: 3 },
    { word: "would", rung: 4 },
  ];
  let s = startSession(list, 7);
  assert.deepEqual([s.phase, s.plan.length, s.ask], ["start", 5, null]);
  assert.deepEqual(s.plan.map((p) => [p.kind, p.rung]).sort(), [["copy", 0], ["fill", 1], ["fix", 2], ["look", 3], ["spell", 4]].sort());
  let now = 1000;
  for (let i = 0; i < list.length; i++) {
    s = advance(s, { type: "next", now, seed: i + 1 });
    assert.equal(s.phase, "ask");
    const ask = s.ask!;
    assert.equal(madeOf(s), null, "nothing made yet");
    assert.equal(advance(s, { type: "go", now }), s, "OK does nothing until a word is made");
    // Look: the word is up until it has had its time or a letter is typed, and never comes back.
    assert.equal(s.shown, ask.kind === "look");
    if (ask.kind === "look") {
      const hidden = advance(s, { type: "hide" });
      assert.deepEqual([hidden.shown, hidden.phase, hidden.typed, madeOf(hidden)], [false, "ask", "", null]);
      assert.equal(advance(hidden, { type: "hide" }), hidden);
      assert.equal(advance(s, { type: "key", letter: "z" }).shown, false, "a letter typed hides it at once");
    } else assert.equal(advance(s, { type: "hide" }), s);
    if (typedKind(ask.kind)) {
      assert.equal(advance(s, { type: "place", tile: 0 }), s);
      assert.equal(advance(s, { type: "key", letter: "A" }), s);
      s = play(s, { type: "key", letter: "z" }, { type: "back" });
      assert.deepEqual([s.typed, s.shown], ["", false]);
      assert.equal(advance(s, { type: "back" }), s);
    } else {
      assert.equal(advance(s, { type: "key", letter: "a" }), s);
      const first = ask.fixed.findIndex((c) => c === null);
      const put = advance(s, { type: "place", tile: 0 });
      assert.equal(lettersOf(put)[first], ask.tray[0], "the first empty place");
      assert.equal(advance(put, { type: "place", tile: 0 }), put, "a tile is placed once");
      assert.deepEqual(advance(put, { type: "take", place: first }).placed, s.placed);
      assert.deepEqual(advance(put, { type: "back" }).placed, s.placed);
      assert.equal(advance(s, { type: "take", place: first }), s);
      assert.equal(advance(s, { type: "place", tile: 99 }), s);
    }
    // A tile the word has no room for changes nothing, and so is not said either (Round.tsx asks the session): on Fill it some places are shown, and stay "empty of a tile" for good.
    if (ask.kind === "fill") {
      let full = s;
      ask.tray.forEach((_, tile) => (full = advance(full, { type: "place", tile })));
      assert.equal(lettersOf(full).every((c) => c !== null), true);
      const spare = ask.tray.findIndex((_, n) => !full.placed.includes(n));
      assert.ok(spare >= 0 && full.placed.includes(null), "two tiles too many, and the shown places hold no tile");
      assert.equal(advance(full, { type: "place", tile: spare }), full);
    }
    // The second word is missed; the others are made right.
    const wrong = i === 1;
    s = make(s, wrong ? [...ask.word].reverse().join("") : ask.word);
    if (!wrong) assert.equal(madeOf(s), ask.word);
    now += 2500;
    s = advance(s, { type: "go", now });
    assert.equal(s.phase, wrong && madeOf(s) !== ask.word ? "wrong" : "right");
    const pace = PACE[s.phase as "right" | "wrong"];
    assert.equal(advance(s, { type: "next", now: now + pace - 1, seed: 9 }), s, "not before the answer has had its time");
    assert.equal(advance(s, { type: "place", tile: 1 }), s);
    assert.equal(advance(s, { type: "go", now }), s);
    now += pace;
  }
  s = advance(s, { type: "next", now, seed: 9 });
  assert.equal(s.phase, "done");
  assert.equal(s.answers.length, 5);
  assert.ok(s.answers.every((a) => a.ms === 2500));
  assert.ok(lookMs("at") < lookMs("because") && lookMs("because") <= 4000, "a longer word is up a little longer");
  assert.equal(advance(s, { type: "next", now: now + 5000, seed: 1 }), s);
});

test("pausing stops the word's time; a pause while an answer is shown holds the next word behind the box; one before the first word starts the round again", () => {
  const list = WORDS.map((word) => ({ word, rung: 4 }));
  let s = advance(startSession(list, 3), { type: "next", now: 0, seed: 1 });
  s = play(s, { type: "key", letter: "a" }, { type: "pause", now: 2000 });
  assert.deepEqual([s.phase, s.wantPause, waited(s, 60_000)], ["paused", true, 2000]);
  assert.equal(advance(s, { type: "key", letter: "b" }), s, "nothing is typed behind the box");
  s = advance(s, { type: "resume", now: 60_000 });
  assert.deepEqual([s.phase, s.typed, waited(s, 61_000)], ["ask", "a", 3000]);
  s = advance(s, { type: "go", now: 61_000 });
  assert.equal(s.answers[0].ms, 3000);
  const shown = advance(s, { type: "toggle", now: 61_100 });
  assert.deepEqual([shown.phase, shown.wantPause], [s.phase, true]);
  assert.equal(advance(shown, { type: "next", now: 70_000, seed: 2 }), shown);
  assert.equal(play(shown, { type: "toggle", now: 70_000 }, { type: "next", now: 70_000, seed: 2 }).phase, "ask");

  const early = advance(startSession(list, 3), { type: "pause", now: 0 });
  assert.equal(advance(early, { type: "next", now: 300, seed: 1 }), early);
  const back = advance(early, { type: "resume", now: 5000 });
  assert.deepEqual([back.phase, back.wantPause, back.seq], ["start", false, early.seq + 1]);
});

const TEST = { ...CONFIG, mode: "test" };

test("the Test: every word of the list, each typed from hearing, whatever rung it stands on; right is the top and a miss takes nothing", () => {
  const list = WORDS.map((word, i) => ({ word, rung: i % (TOP_RUNG + 1) }));
  for (let seed = 1; seed <= 10; seed++) {
    const plan = testPlan(list, seeded(seed));
    assert.deepEqual(plan.map((p) => p.word).sort(), [...WORDS].sort());
    assert.ok(plan.every((p) => p.kind === "spell"));
  }
  assert.deepEqual([roundLength(3, "test"), roundLength(10, "test"), roundLength(LIST_MAX, "test"), roundLength(10, "practice")], [3, 10, LIST_MAX, 8]);
  assert.deepEqual([0, 2, 3, 5].map((r) => climb(r, "spell", true, "test")), [5, 5, 5, 5]);
  assert.deepEqual([0, 2, 3, 5].map((r) => climb(r, "spell", false, "test")), [0, 2, 3, 5]);
  assert.deepEqual(climbed({ their: 0, two: 3 }, [{ fact: "their", given: "s:their" }, { fact: "two", given: "s:too" }], "test"), { their: 5, two: 3 });

  const given = { words: list };
  const answers = WORDS.map((w, i) => ({ fact: w, given: `s:${i === 4 ? "x" : w}`, ms: 2000 }));
  const all = settle(TEST, answers, given);
  assert.deepEqual([all.right, all.wrong, all.finished, all.stars, all.board, pay(TEST, all)], [9, 1, true, 2, null, 18]);
  assert.equal(settle(TEST, answers.slice(0, 8), given).finished, false, "eight of ten is not the whole Test");
  refused(() => settle(TEST, [{ fact: "their", given: "c:their", ms: 1 }], given), /every word is typed/);
  refused(() => settle(TEST, [{ fact: "night", given: "x:night", ms: 1 }], given), /every word is typed/);
  refused(() => settle(TEST, [{ fact: "their", given: "l:their", ms: 1 }], given), /every word is typed/);
  refused(() => settle(TEST, [{ fact: "other", given: "s:other", ms: 1 }], given), /not a word on the list/);
  refused(() => settle(TEST, [answers[0], answers[0]], given), /once in a round/);
  // In Practice the same ten answers are too many, and a word low on its ladder may not be typed.
  refused(() => settle(CONFIG, answers, given), /not a round/);

  // What the screen plays is what the server scores, and the round fits the clock.
  for (const ms of [0, 2500]) {
    const { s, wall } = wholeRound(list, 11, (i) => i % 4 !== 1, ms, "test");
    assert.equal(s.plan.length, WORDS.length);
    const settled = settle(TEST, s.answers, given);
    assert.deepEqual([settled.finished, settled.score, settled.right, settled.timeMs], [true, s.tally.score, s.tally.right, s.tally.ms]);
    assert.ok(wall > settled.timeMs);
  }
});

const WRITE = { ...CONFIG, mode: "write" };

test("Write it: up to eight words written by hand, those at the top without wax first; nothing is judged, nothing climbs, a finished round is a flat pay and no stars", () => {
  const list = WORDS.map((word, i) => ({ word, rung: i < 3 ? TOP_RUNG : i % 3, sealed: i === 0 }));
  for (let seed = 1; seed <= 20; seed++) {
    const plan = writePlan(list, seeded(seed));
    assert.equal(plan.length, ROUND_WORDS);
    assert.ok(plan.every((p) => p.kind === "write"));
    const words = plan.map((p) => p.word);
    assert.ok(words.includes(WORDS[1]) && words.includes(WORDS[2]), "the two full cells without wax are always asked");
    assert.ok(!words.includes(WORDS[0]), "the sealed one waits: there are eight others");
  }
  assert.deepEqual(askFor("their", "write", seeded(1)), { fixed: [null, null, null, null, null], tray: [] });
  assert.deepEqual([climb(2, "write", true, "write"), climb(5, "write", true), climb(0, "write", true, "write")], [2, 5, 0]);

  const given = { words: list.map(({ word, rung }) => ({ word, rung })) };
  const answers = WORDS.slice(0, 8).map((w) => ({ fact: w, given: `w:${w}`, ms: 4000 }));
  const all = settle(WRITE, answers, given);
  // Not judged, so nobody's right answer: no score, no run, nothing a badge counts.
  assert.deepEqual([all.right, all.wrong, all.score, all.bestCombo, all.timeMs, all.finished, all.stars, pay(WRITE, all)], [0, 0, 0, 0, 32000, true, 0, WRITE_PAY]);
  assert.equal(pay(WRITE, settle(WRITE, answers.slice(0, 7), given)), 0, "an unfinished round pays nothing");
  assert.deepEqual(climbed(Object.fromEntries(list.map((w) => [w.word, w.rung])), all.answers, "write"), Object.fromEntries(list.map((w) => [w.word, w.rung])));
  // Wax: only for a word standing at the top.
  assert.deepEqual(sealedBy(Object.fromEntries(list.map((w) => [w.word, w.rung])), all.answers), WORDS.slice(0, 3));
  refused(() => settle(WRITE, [{ fact: "their", given: "w:thier", ms: 1 }], given), /written by hand/);
  refused(() => settle(WRITE, [{ fact: "their", given: "s:their", ms: 1 }], given), /written by hand/);
  refused(() => settle(WRITE, [{ fact: "their", given: "c:their", ms: 1 }], given), /written by hand/);
  // And nowhere else is a word sent as written.
  refused(() => settle(CONFIG, [{ fact: "their", given: "w:their", ms: 1 }], given), /written by hand in Write it/);
  refused(() => settle(TEST, [{ fact: "their", given: "w:their", ms: 1 }], given), /written by hand in Write it/);
  refused(() => settle(TEST, [{ fact: "their", given: "s:their+", ms: 1 }], given), /every word is typed/);

  // The session: a word waits for ink, a wiped pad is no answer, and the round settles and fits the clock.
  let s = advance(startSession(list, 3, "write"), { type: "next", now: 0, seed: 1 });
  assert.deepEqual([s.ask!.kind, madeOf(s)], ["write", null]);
  assert.equal(advance(s, { type: "go", now: 500 }), s);
  assert.equal(advance(s, { type: "key", letter: "a" }), s);
  s = advance(s, { type: "ink", inked: true });
  assert.equal(madeOf(s), s.ask!.word);
  assert.equal(madeOf(advance(s, { type: "ink", inked: false })), null);
  s = advance(s, { type: "go", now: 500 });
  assert.deepEqual([s.phase, s.answers[0].given, s.tally.right, s.tally.score, s.last!.gained], ["right", `w:${s.ask!.word}`, 0, 0, 0]);
  assert.equal(sealable(s), false);
  for (const ms of [0, 3000]) {
    const { s: done, wall } = wholeRound(list, 9, () => true, ms, "write");
    const settled = settle(WRITE, done.answers, given);
    assert.deepEqual([settled.finished, settled.right, settled.score, settled.timeMs], [true, done.tally.right, done.tally.score, done.tally.ms]);
    assert.deepEqual([done.tally.right, done.tally.score, done.answers.length], [0, 0, 8]);
    assert.ok(wall > settled.timeMs);
  }
});

test("a word typed right from hearing in Practice may be sealed: written by hand too, once, and the answer says so; the server takes it only at the top", () => {
  const list = [
    { word: "their", rung: 4 },
    { word: "there", rung: 5, sealed: true },
    { word: "two", rung: 0 },
    { word: "said", rung: 3 },
  ];
  let s = startSession(list, 2);
  let now = 0;
  const seen: Record<string, boolean> = {};
  while (s.answers.length < 4) {
    s = advance(s, { type: "next", now, seed: 5 });
    const word = s.ask!.word;
    assert.equal(sealable(s), false, "not before it is answered");
    assert.equal(advance(s, { type: "seal" }), s);
    s = advance(make(s, word), { type: "go", now: now + 2000 });
    seen[word] = sealable(s);
    if (word === "their") {
      const sealed = advance(s, { type: "seal" });
      assert.equal(sealed.answers.at(-1)!.given, "s:their+");
      assert.deepEqual(parseAnswer("s:their+")?.made, "their", "and it is still the word, spelled right (what the screen lights its lamp by)");
      assert.deepEqual(sealed.tally, s.tally);
      assert.equal(sealable(sealed), false);
      assert.equal(advance(sealed, { type: "seal" }), sealed, "once");
      s = sealed;
    }
    now += 2000 + PACE.right;
  }
  assert.deepEqual(seen, { their: true, there: false, two: false, said: false }, "only a word typed from hearing (not one looked at first), with no wax yet");
  const given = { words: list.map(({ word, rung }) => ({ word, rung })) };
  const settled = settle(CONFIG, s.answers, given);
  assert.deepEqual([settled.right, pay(CONFIG, settled)], [4, 2 + 2 + 1 + 1]);
  const after = climbed({ their: 4, there: 5, two: 0, said: 3 }, settled.answers);
  assert.deepEqual([after, sealedBy(after, settled.answers)], [{ their: 5, there: 5, two: 1, said: 4 }, ["their"]]);
  // A miss marked as written seals nothing; nor does a Test.
  assert.deepEqual(sealedBy({ their: 5 }, [{ fact: "their", given: "s:thier+" }]), []);
  assert.equal(sealable(advance(make(advance(startSession(list, 2, "test"), { type: "next", now: 0, seed: 1 }), "x"), { type: "go", now: 9 })), false);
});

/** A whole round played through the session: each word made right, or missed, as `right` says. */
function wholeRound(list: { word: string; rung: number }[], seed: number, right: (i: number) => boolean, ms = 2000, mode = "practice") {
  let s = startSession(list, seed, mode);
  let now = 0;
  const wall: number[] = [];
  while (s.phase !== "done") {
    s = advance(s, { type: "next", now, seed: seed + s.answers.length });
    if (s.phase === "done") break;
    const word = s.ask!.word;
    s = make(s, right(s.answers.length) ? word : typedKind(s.ask!.kind) ? `${word}x` : [...word].reverse().join(""));
    now += ms;
    s = advance(s, { type: "go", now });
    const pace = PACE[s.phase as "right" | "wrong"];
    wall.push(ms + pace);
    now += pace;
  }
  return { s, wall: wall.reduce((a, b) => a + b, 0) + PACE.done };
}

test("what the screen plays is what the server scores: a whole round's answers settle to the same numbers, on every rung", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const list = WORDS.map((word, i) => ({ word, rung: (i + seed) % (TOP_RUNG + 1) }));
    const { s } = wholeRound(list, seed, (i) => (i + seed) % 3 !== 0);
    const settled = settle(CONFIG, s.answers, { words: list });
    assert.equal(settled.finished, true);
    assert.deepEqual([settled.score, settled.right, settled.wrong, settled.bestCombo, settled.timeMs], [s.tally.score, s.tally.right, s.tally.wrong, s.tally.bestStreak, s.tally.ms]);
    // And the hive on the screen moves as the server moves it.
    const stood = Object.fromEntries(list.map((w) => [w.word, w.rung]));
    const now = climbed(stood, settled.answers);
    for (const [i, p] of s.plan.entries()) assert.equal(now[p.word], climb(p.rung, p.kind as Rung, settled.answers[i].correct));
  }
});

test("a round played as fast as the screen allows still takes longer on the wall than its words claim (the server's clock check)", () => {
  // On every rung: Look's word is hidden by the first letter typed, so it adds no wait of its own to count on.
  for (const [right, rung] of [true, false].flatMap((r) => RUNGS.map((_, i) => [r, i] as const))) {
    const list = WORDS.map((word) => ({ word, rung }));
    const { s, wall } = wholeRound(list, 5, () => right, 0);
    const claimed = settle(CONFIG, s.answers, { words: list }).timeMs;
    assert.equal(claimed, ROUND_WORDS * MIN_ANSWER_MS);
    assert.ok(wall > claimed, `${wall} ms on the wall, ${claimed} ms claimed`);
  }
  assert.ok(PACE.right >= MIN_ANSWER_MS && PACE.wrong >= MIN_ANSWER_MS);
});

const REVIEW = { ...CONFIG, mode: "review" };

test("Review: a round of the words from before, each on its own rung, judged against them and not the list in use; a guest has none", () => {
  const old = WORDS.slice(0, 5).map((word, i) => ({ word, rung: i }));
  const given = { words: [{ word: "night", rung: 0 }], old };
  assert.ok(REVIEW_POOL >= ROUND_WORDS);
  const answers = old.map((w) => ({ fact: w.word, given: answerText(kindAt(w.rung), w.word), ms: 2000 }));
  const all = settle(REVIEW, answers, given);
  assert.deepEqual([all.right, all.finished, all.stars, pay(REVIEW, all)], [5, true, 3, 1 + 1 + 1 + 1 + 2]);
  assert.equal(settle(REVIEW, answers.slice(0, 4), given).finished, false, "five words from before is a round of five");
  assert.deepEqual(climbed(Object.fromEntries(old.map((w) => [w.word, w.rung])), all.answers, "review"), { their: 1, there: 2, two: 3, friend: 4, because: 5 });
  // The ladder's rules are Practice's: a miss steps down, a rung above its own is refused.
  assert.equal(climb(2, "fix", false, "review"), 1);
  refused(() => settle(REVIEW, [{ fact: "their", given: "s:their", ms: 1 }], given), /not that far up/);
  // Not a word of the list in use, not a word from nowhere, and nothing without words from before.
  refused(() => settle(REVIEW, [{ fact: "night", given: "c:night", ms: 1 }], given), /not a word on the list/);
  for (const none of [undefined, { words: given.words }, { words: given.words, old: [] }]) refused(() => settle(REVIEW, [], none), /nothing to review/);
  // And a word from before is not asked in Practice.
  refused(() => settle(CONFIG, [{ fact: "their", given: "c:their", ms: 1 }], given), /not a word on the list/);

  // The session plays them as Practice does, a word typed from hearing may be sealed, and what it plays is what settle() scores.
  const { s: done, wall } = wholeRound(old, 4, (i) => i !== 1, 2000, "review");
  const settled = settle(REVIEW, done.answers, given);
  assert.deepEqual([settled.finished, settled.right, settled.wrong, settled.score, settled.timeMs], [true, 4, 1, done.tally.score, done.tally.ms]);
  assert.ok(wall > settled.timeMs);
  let s = advance(startSession([{ word: "friend", rung: 4 }], 1, "review"), { type: "next", now: 0, seed: 1 });
  s = advance(make(s, "friend"), { type: "go", now: 2000 });
  assert.equal(sealable(s), true);
  assert.equal(settle(REVIEW, advance(s, { type: "seal" }).answers, { words: given.words, old: [{ word: "friend", rung: 4 }] }).right, 1);
});

test("a list filled is a ticket line of its own, between the stars and the badges; the Full Hive badge is for the first", () => {
  const lines = ticketLines({ base: 8, personalBest: false, newStars: 1, badges: [{ id: "full-hive", tickets: 25 }], extra: [{ reason: "hive", amount: FULL_HIVE_BONUS }] });
  assert.deepEqual(lines, [
    { reason: "play", amount: 8 },
    { reason: "star", amount: 20 },
    { reason: "hive", amount: 25 },
    { reason: "badge", amount: 25, badge: "full-hive" },
  ]);
  assert.deepEqual(ticketLines({ base: 8, personalBest: false, newStars: 0, badges: [] }), [{ reason: "play", amount: 8 }]);
  const facts = { plays: 3, right: 20, bestCombo: 4, cleanSprints: 0, stars: {} };
  const won = (f: object) => newBadges({ ...facts, ...f }, ["first-game"]).map((b) => b.id);
  assert.deepEqual([won({}), won({ hives: 0 }), won({ hives: 1 }), won({ hives: 3 })], [[], [], ["full-hive"], ["full-hive"]]);
  const badge = badgeById("full-hive")!;
  assert.deepEqual([badge.tickets, badge.sprite, badge.palette], [25, "comb", "r5"]);
});
