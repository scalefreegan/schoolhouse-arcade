// Spelling Hive: what a spelling list may be. A grown-up types it each week,
// behind the PIN, for one player or several; the server checks it with
// these rules before it keeps it, and the editor uses the same ones so a
// list is put right before it is sent. docs/PRD.md has it in words.
//
// A word is its spelling, lower case, letters only: it is what a child is
// asked to make, it is stored on answers, and it names the word's place on
// the ladder (spelling_progress), so the same word in a later week keeps
// what was learned.
//
// Pure, and run by Node as is: explicit .ts imports, erasable syntax only.

/** The fewest and the most words one list holds. */
export const LIST_MIN = 3;
export const LIST_MAX = 20;
/** The shortest and the longest word. */
export const WORD_MIN = 2;
export const WORD_MAX = 12;
/** The longest sentence said with a word, in characters. */
export const SENTENCE_MAX = 80;

/**
 * The two kinds of word a list holds, as a school's spelling sheet has
 * them: a core word follows the week's pattern (ship, fish); a trick word
 * does not, and is learned by heart (said, was). Both are asked the same
 * way, on the same ladder: the kind only says which group a word is shown
 * in. Stored (spelling_words.kind): never rename one.
 */
export const KINDS = ["core", "trick"] as const;
export type WordKind = (typeof KINDS)[number];
/** What a word is when nothing says: every list from before there were kinds. */
export const PLAIN_KIND: WordKind = "core";

/** A kind as sent, or null if it is not one. Not said at all is a core word. */
export function cleanKind(sent: unknown): WordKind | null {
  if (sent === undefined || sent === null) return PLAIN_KIND;
  return KINDS.find((k) => k === sent) ?? null;
}

/** The longest name a list has, in characters. */
export const LIST_NAME_MAX = 40;
/** What a name may hold: letters, digits, spaces and plain punctuation. */
const LIST_NAME = /^[A-Za-z0-9 ,.'!?#:()&-]+$/;

/** A list's name as typed, made ready (spaces closed up), or null for none typed. `false` if it may not be kept. */
export function cleanListName(typed: unknown): string | null | false {
  if (typed === undefined || typed === null) return null;
  if (typeof typed !== "string") return false;
  const name = typed.replace(/\s+/g, " ").trim();
  if (!name) return null;
  return name.length <= LIST_NAME_MAX && LIST_NAME.test(name) ? name : false;
}

/** The name a list is given when a grown-up types none: the player's first is "Spelling List 1", their next "Spelling List 2". */
export const defaultListName = (nth: number): string => `Spelling List ${nth}`;

export interface ListWord {
  word: string;
  kind: WordKind;
  /** Said after the word, as a teacher does on a test ("Their dog is big."). Null: the word alone. */
  sentence: string | null;
}

const WORD = new RegExp(`^[a-z]{${WORD_MIN},${WORD_MAX}}$`);
/** What a sentence may hold: letters, digits, spaces and plain punctuation. Nothing that could be markup for the voice. */
const SENTENCE = /^[A-Za-z0-9 ,.'!?-]+$/;

/** A word as typed, made ready: trimmed and lower case. Null if it is not a word a list may hold. */
export function cleanWord(typed: unknown): string | null {
  if (typeof typed !== "string") return null;
  const word = typed.trim().toLowerCase();
  return WORD.test(word) ? word : null;
}

/** A sentence as typed, made ready (spaces closed up), or null for none. `false` if it may not be kept. */
export function cleanSentence(typed: unknown): string | null | false {
  if (typed === undefined || typed === null) return null;
  if (typeof typed !== "string") return false;
  const sentence = typed.replace(/\s+/g, " ").trim();
  if (!sentence) return null;
  return sentence.length <= SENTENCE_MAX && SENTENCE.test(sentence) ? sentence : false;
}

/**
 * A list as sent, made ready: its words in order, or a sentence saying what
 * is wrong with it (for a grown-up to read). Each word once.
 */
export function cleanList(sent: unknown): ListWord[] | string {
  if (!Array.isArray(sent)) return "Send the list's words.";
  if (sent.length < LIST_MIN) return `A list has at least ${LIST_MIN} words.`;
  if (sent.length > LIST_MAX) return `A list has at most ${LIST_MAX} words.`;
  const out: ListWord[] = [];
  for (const [i, one] of sent.entries()) {
    const entry = (typeof one === "object" && one !== null ? one : {}) as { word?: unknown; sentence?: unknown; kind?: unknown };
    const word = cleanWord(entry.word);
    const shown = typeof entry.word === "string" && entry.word.trim() ? `"${entry.word.trim().slice(0, 20)}"` : `Word ${i + 1}`;
    if (!word) return `${shown}: a word is ${WORD_MIN} to ${WORD_MAX} letters, with no spaces, capitals or marks.`;
    if (out.some((w) => w.word === word)) return `"${word}" is in the list twice.`;
    const sentence = cleanSentence(entry.sentence);
    if (sentence === false) return `The sentence for "${word}": up to ${SENTENCE_MAX} letters, with only . , ' ! ? and -`;
    const kind = cleanKind(entry.kind);
    if (!kind) return `"${word}" is a core word or a trick word.`;
    out.push({ word, kind, sentence });
  }
  return out;
}

/**
 * Words from typed or pasted text: one on a line, or several on a line with
 * commas or spaces between. What is not a word (a number, a heading) is
 * left out and told in `skipped`; a word twice is kept once.
 */
export function wordsFrom(text: string): { words: string[]; skipped: string[] } {
  const words: string[] = [];
  const skipped: string[] = [];
  for (const piece of text.split(/[\s,;]+/)) {
    if (!piece) continue;
    // A list copied from a sheet often carries its numbers and full stops: "1. cat"
    const bare = piece.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, "");
    const word = cleanWord(bare);
    if (!word) {
      if (bare) skipped.push(piece);
      continue;
    }
    if (!words.includes(word)) words.push(word);
  }
  return { words, skipped };
}

/** What is said for a word, in the order it is said: the word, its sentence if it has one, and the word again. */
export function spokenOf(w: Pick<ListWord, "word" | "sentence">): string[] {
  return w.sentence ? [w.word, w.sentence, w.word] : [w.word, w.word];
}

/**
 * The ladder's rungs, lowest first. A rung's place is stored
 * (spelling_progress.rung) beside how many rungs the ladder had when it was
 * written (spelling_progress.ladder), so a rung may be added and a row from
 * before still be read aright (rungNow in scripts/db/spelling.ts): "look"
 * came between fix and spell, and a row written on the ladder of four has
 * its spell and its top one higher. Never take a rung out or move one.
 */
export const RUNGS = ["copy", "fill", "fix", "look", "spell"] as const;
export type Rung = (typeof RUNGS)[number];
/** A word that has been typed right from hearing it: its cell is full of honey. */
export const TOP_RUNG = RUNGS.length;
/** How many rungs the ladder has: written beside every rung stored. */
export const LADDER = RUNGS.length;
