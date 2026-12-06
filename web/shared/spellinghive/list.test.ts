import assert from "node:assert/strict";
import { test } from "node:test";
import { KINDS, LADDER, LIST_MAX, LIST_MIN, RUNGS, SENTENCE_MAX, TOP_RUNG, cleanKind, cleanList, cleanListName, defaultListName, LIST_NAME_MAX, cleanSentence, cleanWord, spokenOf, wordsFrom } from "./list.ts";

test("a word is two to twelve lower-case letters; capitals and spaces around it are put right", () => {
  assert.equal(cleanWord("  Friend "), "friend");
  for (const bad of ["", "a", "don't", "ice cream", "abcdefghijklm", "café", "c4t", 7, null, undefined]) assert.equal(cleanWord(bad), null, JSON.stringify(bad));
  assert.equal(cleanWord("abcdefghijkl"), "abcdefghijkl");
});

test("a sentence is optional, short, and plain text: nothing that could be markup for the voice", () => {
  assert.equal(cleanSentence("  Their   dog is big. "), "Their dog is big.");
  assert.equal(cleanSentence(""), null);
  assert.equal(cleanSentence("   "), null);
  assert.equal(cleanSentence(undefined), null);
  assert.equal(cleanSentence(null), null);
  assert.equal(cleanSentence("Is it two o'clock - yes!"), "Is it two o'clock - yes!");
  for (const bad of ["<break time='5s'/>", "a & b", 'say "hi"', "x".repeat(SENTENCE_MAX + 1), 5, {}]) assert.equal(cleanSentence(bad), false, JSON.stringify(bad));
  assert.equal(cleanSentence("x".repeat(SENTENCE_MAX)), "x".repeat(SENTENCE_MAX));
});

test("a list is three to twenty different words, in the order typed", () => {
  const list = cleanList([{ word: "Their", sentence: "Their dog is big." }, { word: "there" }, { word: " two ", sentence: "" }]);
  assert.deepEqual(list, [
    { word: "their", kind: "core", sentence: "Their dog is big." },
    { word: "there", kind: "core", sentence: null },
    { word: "two", kind: "core", sentence: null },
  ]);
  const words = (n: number) => Array.from({ length: n }, (_, i) => ({ word: `w${"abcdefghijklmnopqrstuvwxyz"[i]}x` }));
  assert.equal(typeof cleanList(words(LIST_MIN - 1)), "string");
  assert.equal(typeof cleanList(words(LIST_MAX + 1)), "string");
  assert.equal((cleanList(words(LIST_MAX)) as unknown[]).length, LIST_MAX);
  assert.match(cleanList([{ word: "cat" }, { word: "hat" }, { word: "Cat" }]) as string, /"cat" is in the list twice/);
  assert.match(cleanList([{ word: "cat" }, { word: "h4t" }, { word: "bat" }]) as string, /^"h4t"/);
  assert.match(cleanList([{ word: "cat" }, {}, { word: "bat" }]) as string, /^Word 2/);
  assert.match(cleanList([{ word: "cat", sentence: "<b>" }, { word: "hat" }, { word: "bat" }]) as string, /sentence for "cat"/);
  for (const bad of [undefined, null, "cat hat bat", { words: [] }]) assert.equal(typeof cleanList(bad), "string");
});

test("words are read out of pasted text: lines, commas, a sheet's numbering; what is not a word is told", () => {
  assert.deepEqual(wordsFrom("1. cat\n2. Hat\n3) bat,\nCAT  ship; fish."), { words: ["cat", "hat", "bat", "ship", "fish"], skipped: [] });
  assert.deepEqual(wordsFrom("Week 12\ndon't\nwas"), { words: ["week", "was"], skipped: ["don't"] });
  assert.deepEqual(wordsFrom(" \n "), { words: [], skipped: [] });
});

test("a word is said twice, with its sentence between when it has one", () => {
  assert.deepEqual(spokenOf({ word: "their", sentence: "Their dog is big." }), ["their", "Their dog is big.", "their"]);
  assert.deepEqual(spokenOf({ word: "cat", sentence: null }), ["cat", "cat"]);
});

test("the ladder's rungs are in the order their places are stored", () => {
  // "look" came between fix and spell: a row from the ladder of four is read one higher from its spell up (scripts/db/spelling.ts, rungNow).
  assert.deepEqual([...RUNGS], ["copy", "fill", "fix", "look", "spell"]);
  assert.deepEqual([TOP_RUNG, LADDER], [5, 5]);
});

test("a word is a core word or a trick word; one that does not say is a core word, and nothing else is a kind", () => {
  assert.deepEqual([...KINDS], ["core", "trick"], "stored on a list's words: never renamed");
  assert.equal(cleanKind(undefined), "core");
  assert.equal(cleanKind(null), "core");
  assert.equal(cleanKind("trick"), "trick");
  for (const bad of ["", "Trick", "sight", 1, {}, []]) assert.equal(cleanKind(bad), null, JSON.stringify(bad));
  const list = cleanList([{ word: "ship", kind: "core" }, { word: "said", kind: "trick", sentence: "She said yes." }, { word: "fish" }]);
  assert.deepEqual(list, [
    { word: "ship", kind: "core", sentence: null },
    { word: "said", kind: "trick", sentence: "She said yes." },
    { word: "fish", kind: "core", sentence: null },
  ]);
  assert.match(String(cleanList([{ word: "ship" }, { word: "said", kind: "hard" }, { word: "fish" }])), /"said" is a core word or a trick word/);
});

test("a list's name is optional, short and plain; with none it is numbered", () => {
  assert.equal(cleanListName("  Unit 3:   -nk and -ng "), "Unit 3: -nk and -ng");
  for (const none of ["", "   ", null, undefined]) assert.equal(cleanListName(none), null);
  for (const bad of ["<b>week</b>", "x".repeat(LIST_NAME_MAX + 1), 4, {}]) assert.equal(cleanListName(bad), false, JSON.stringify(bad));
  assert.equal(cleanListName("x".repeat(LIST_NAME_MAX)), "x".repeat(LIST_NAME_MAX));
  assert.equal(defaultListName(3), "Spelling List 3");
});
