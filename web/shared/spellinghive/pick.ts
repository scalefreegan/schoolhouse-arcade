// What a round of Spelling Hive asks: which of the list's words, each on
// which rung, and what each rung puts on the screen (the letters shown, the
// tiles in the tray). The browser deals; the server judges only what was
// made (rules.ts), so nothing here is taken on trust.
//
// Pure given its random source, and run by Node as is.

import { shuffled, type Rng } from "../deal.ts";
import { TOP_RUNG } from "./list.ts";
import { ROUND_WORDS, kindAt, type Kind } from "./rules.ts";

export interface Planned {
  word: string;
  kind: Kind;
}

/**
 * A round's words, in the order they come: up to ROUND_WORDS of the list.
 * A word not yet at the top comes before one that is (there is more to
 * learn from it), and among those the order is by chance, so every round
 * is a different mix. Each is asked on the rung it stands on.
 */
export function roundPlan(list: { word: string; rung: number }[], rng: Rng): Planned[] {
  const mixed = shuffled(list, rng);
  const climbing = mixed.filter((w) => w.rung < TOP_RUNG);
  const done = mixed.filter((w) => w.rung >= TOP_RUNG);
  const picked = [...climbing, ...done].slice(0, ROUND_WORDS);
  return shuffled(picked, rng).map((w) => ({ word: w.word, kind: kindAt(w.rung) }));
}

/** The Test: every word of the list, by chance, each heard and typed. */
export function testPlan(list: { word: string }[], rng: Rng): Planned[] {
  return shuffled(list, rng).map((w) => ({ word: w.word, kind: "spell" }));
}

/**
 * Write it: up to ROUND_WORDS of the list, to be written by hand. A word
 * at the top that has no wax yet comes first (writing it seals it), then
 * the others not sealed, then the rest.
 */
export function writePlan(list: { word: string; rung: number; sealed?: boolean }[], rng: Rng): Planned[] {
  const mixed = shuffled(list, rng);
  const place = (w: { rung: number; sealed?: boolean }) => (w.sealed ? 2 : w.rung >= TOP_RUNG ? 0 : 1);
  const picked = [0, 1, 2].flatMap((n) => mixed.filter((w) => place(w) === n)).slice(0, ROUND_WORDS);
  return shuffled(picked, rng).map((w) => ({ word: w.word, kind: "write" }));
}

const VOWELS = "aeiou";
const ALPHABET = "abcdefghijklmnopqrstuvwxyz";

/** `n` letters that are none of `not`, vowels when `like` is a vowel (a wrong tile worth a look), by chance. */
function others(n: number, not: string, like: string, rng: Rng): string[] {
  const vowel = VOWELS.includes(like);
  const first = shuffled([...(vowel ? VOWELS : ALPHABET)].filter((c) => !not.includes(c)), rng);
  const rest = shuffled([...ALPHABET].filter((c) => !not.includes(c) && !first.includes(c)), rng);
  return [...first, ...rest].slice(0, n);
}

/** How many letters Fill it leaves out of a word this long: always at least one shown. */
export function blanksFor(length: number): number {
  return length <= 3 ? 1 : length <= 5 ? 2 : 3;
}

export interface Asked {
  /** For each place in the word: the letter shown there already, or null for a place to fill. */
  fixed: (string | null)[];
  /** The tiles to fill the places from, in the order shown. Empty for Spell it (a keyboard). */
  tray: string[];
}

/**
 * What a rung puts on the screen for a word.
 *   copy   every place empty; the word's letters and two more, mixed
 *   fill   some letters shown; the missing ones and two more, mixed
 *   fix    every place empty; the word's own letters, mixed (never already in order, when they can be mixed)
 *   look   every place empty; no tiles (the word is shown whole first, then hidden: session.ts)
 *   spell  every place empty; no tiles
 *   write  the same: the word is shown whole beside a pad to write it on
 */
export function askFor(word: string, kind: Kind, rng: Rng): Asked {
  const letters = [...word];
  const empty = letters.map(() => null);
  if (kind === "look" || kind === "spell" || kind === "write") return { fixed: empty, tray: [] };
  if (kind === "fix") {
    let tray = shuffled(letters, rng);
    // A few tries is enough for any word whose letters are not all one.
    for (let i = 0; i < 8 && tray.join("") === word; i++) tray = shuffled(letters, rng);
    if (tray.join("") === word && new Set(letters).size > 1) tray = [...letters.slice(1), letters[0]];
    return { fixed: empty, tray };
  }
  if (kind === "copy") return { fixed: empty, tray: shuffled([...letters, ...others(2, word, "b", rng)], rng) };
  const out = new Set(shuffled(letters.map((_, i) => i), rng).slice(0, blanksFor(letters.length)));
  const missing = letters.filter((_, i) => out.has(i));
  return { fixed: letters.map((c, i) => (out.has(i) ? null : c)), tray: shuffled([...missing, ...others(2, missing.join(""), missing[0], rng)], rng) };
}
