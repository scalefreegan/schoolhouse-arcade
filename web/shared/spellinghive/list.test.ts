import assert from "node:assert/strict";
import { test } from "node:test";
import { LIST_MAX, LIST_MIN, RUNGS, SENTENCE_MAX, TOP_RUNG, cleanList, cleanSentence, cleanWord, spokenOf, wordsFrom } from "./list.ts";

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
    { word: "their", sentence: "Their dog is big." },
    { word: "there", sentence: null },
    { word: "two", sentence: null },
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
  assert.deepEqual([...RUNGS], ["copy", "fill", "fix", "spell"]);
  assert.equal(TOP_RUNG, 4);
});
