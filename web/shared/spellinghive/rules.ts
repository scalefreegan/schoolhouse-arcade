// Spelling Hive's rules: how an answer is written, how it is judged, what a
// round is worth, and how a word moves on its ladder. The browser steps
// through them to draw the round; the server replays the same answers
// through the same functions and stores what it gets. docs/PRD.md has them
// in words.
//
// Unlike every other cabinet, the words are not the arcade's: they are the
// player's own list, typed by a grown-up and kept in the database. So
// settle() is handed the list (`given`): the server reads it for the player
// before it judges (web/server/plays.ts), and a guest, who has none, is
// judged against the sample list below.
//
// An answer is `<kind>:<what was made>`: `c:their`, `s:thier`; `s:their+`
// when a word typed right was then written by hand too; `w:their` for a
// word written in a Write it round. The kind is
// the rung it was asked on (copy, fill, fix, look, spell), which may not be
// above the rung the word stands on (but for Spell on Look: mayAsk()); what was made is the
// letters the child put together, whichever way that rung has them do it.
// Every kind is judged the same way: it is right when what was made is the
// word (`fact`). It is stored as text (`answers.given_text`).
//
// Pure, and run by Node as is.

import { RuleError, type AnswerInput, type GameRules, type JudgedAnswer, type PlayConfig, type Settled } from "../play.ts";
import { MAX_ANSWER_MS, countedMs } from "../soundmachine/rules.ts";
import { RUNGS, TOP_RUNG, WORD_MAX, type Rung } from "./list.ts";

export { MAX_ANSWER_MS, MIN_ANSWER_MS, countedMs } from "../soundmachine/rules.ts";

/** practice: some of the list's words, each on its own rung. test: every word, heard and typed. write: some of them, written by hand. */
export type Mode = "practice" | "test" | "write";

/** Ids are stored on plays: never rename one. One level and one skill: the list is the level. */
export const LEVELS: GameRules["levels"] = [{ id: "list", title: "My words", blurb: "This week's list" }];
export const MODES: GameRules["modes"] = [
  { id: "practice", title: "Practice", blurb: "Each word, a step at a time", board: null },
  { id: "test", title: "Test", blurb: "Every word, typed", board: null },
  { id: "write", title: "Write it", blurb: "By hand, with a finger", board: null },
  { id: "review", title: "Review", blurb: "Words from before", board: null },
];
export const SKILLS: GameRules["skills"] = [{ id: "hive", title: "Hive", blurb: "" }];

/** The most words one Practice round asks. A shorter list is asked whole. */
export const ROUND_WORDS = 8;
/** How many words a round of this list asks: Practice and Write it up to ROUND_WORDS, the Test every one. */
export const roundLength = (listed: number, mode: string = "practice"): number => (mode === "test" ? listed : Math.min(ROUND_WORDS, listed));

/** A right answer, and what each right answer before it in a row adds. */
export const POINTS = 100;
export const STREAK_BONUS = 20;

/** A round as it stands after some words. */
export interface Tally {
  right: number;
  wrong: number;
  streak: number;
  bestStreak: number;
  score: number;
  /** Time words spent waiting, in ms. */
  ms: number;
}

export function startTally(): Tally {
  return { right: 0, wrong: 0, streak: 0, bestStreak: 0, score: 0, ms: 0 };
}

/** What the next right answer is worth. */
export function pointsFor(t: Tally): number {
  return POINTS + STREAK_BONUS * t.streak;
}

/** The round after one more word. `correct` is already judged. The session and settle() both use it, so they cannot disagree. */
export function stepTally(t: Tally, a: { correct: boolean; ms: number }): Tally {
  if (!a.correct) return { ...t, wrong: t.wrong + 1, streak: 0, ms: t.ms + a.ms };
  const streak = t.streak + 1;
  return { ...t, right: t.right + 1, streak, bestStreak: Math.max(t.bestStreak, streak), score: t.score + pointsFor(t), ms: t.ms + a.ms };
}

/** How a word can be asked: on one of the ladder's rungs, or to be written by hand. */
export type Kind = Rung | "write";

/** How a kind is written on an answer. Stored: never change one. */
export const KIND_CODE: Record<Kind, string> = { copy: "c", fill: "f", fix: "x", look: "l", spell: "s", write: "w" };
const KIND_OF: Record<string, Kind> = Object.fromEntries((Object.keys(KIND_CODE) as Kind[]).map((k) => [KIND_CODE[k], k]));

/** The longest thing a child can make: a word and a few letters too many. */
export const MADE_MAX = WORD_MAX + 2;
const MADE = new RegExp(`^[a-z]{1,${MADE_MAX}}$`);
/** After a word typed from hearing: it was then written by hand too, and the child said it matched. */
const WRITTEN = "+";

/** An answer as it is stored. */
export function answerText(kind: Kind, made: string, written = false): string {
  return `${KIND_CODE[kind]}:${made}${written ? WRITTEN : ""}`;
}

/** An answer read back, or null if it is not one written as `answerText` writes them. */
export function parseAnswer(text: string): { kind: Kind; made: string; written: boolean } | null {
  const written = text.endsWith(WRITTEN);
  const [code, made, ...more] = (written ? text.slice(0, -1) : text).split(":");
  const kind = KIND_OF[code];
  if (!kind || more.length || made === undefined || !MADE.test(made) || (written && kind !== "spell")) return null;
  return { kind, made, written };
}

/** The rung a word is asked on when it stands at `rung`: the top is asked as the last rung is. */
export function kindAt(rung: number): Rung {
  return RUNGS[Math.max(0, Math.min(RUNGS.length - 1, Math.trunc(rung)))];
}

/**
 * Where a word stands after one answer.
 * Practice: right is at least the rung above the one it was asked on (never
 * down: a word asked low keeps what it had); a miss is one rung down, and no
 * lower than the bottom.
 * The Test: right is the top, from anywhere; a miss takes nothing.
 * Written by hand: nothing moves. The arcade cannot read handwriting.
 */
export function climb(rung: number, kind: Kind, correct: boolean, mode: string = "practice"): number {
  if (kind === "write" || mode === "write") return rung;
  if (mode === "test") return correct ? TOP_RUNG : rung;
  if (!correct) return Math.max(0, rung - 1);
  return Math.min(TOP_RUNG, Math.max(rung, RUNGS.indexOf(kind) + 1));
}

/**
 * Whether a word standing at `rung` may be asked as `kind`: on its own rung
 * or a lower one. And a word on Look may be asked as Spell: nothing is
 * shown, so it is the harder ask and gives nothing away. That is also how a
 * screen loaded before Look was a rung asks such a word (to it, the rung
 * after Fix is Spell), and its round is not refused for it.
 */
export function mayAsk(kind: Rung, rung: number): boolean {
  const own = kindAt(rung);
  return RUNGS.indexOf(kind) <= RUNGS.indexOf(own) || (own === "look" && kind === "spell");
}

type Answered = { fact: string; given: unknown; correct?: boolean };

/** Every word's place after a play's answers, from where each stood (a word not there stood at the bottom). */
export function climbed(rungs: Record<string, number>, answers: Answered[], mode: string = "practice"): Record<string, number> {
  const out = { ...rungs };
  for (const a of answers) {
    const read = typeof a.given === "string" ? parseAnswer(a.given) : null;
    if (!read) continue;
    out[a.fact] = climb(out[a.fact] ?? 0, read.kind, a.correct ?? read.made === a.fact, mode);
  }
  return out;
}

/**
 * The words a play seals with wax: written by hand (in a Write it round, or
 * after being typed right in Practice) while standing at the top of the
 * ladder, where `rungs` is each word's place after the play. The wax is
 * the child's own word for it and is only something to see: no ticket,
 * star or badge rests on it.
 */
export function sealedBy(rungs: Record<string, number>, answers: Answered[]): string[] {
  return answers.flatMap((a) => {
    const read = typeof a.given === "string" ? parseAnswer(a.given) : null;
    const byHand = !!read && read.made === a.fact && (read.kind === "write" || read.written);
    return byHand && (rungs[a.fact] ?? 0) >= TOP_RUNG ? [a.fact] : [];
  });
}

/** What settle() is handed: the words of the list the play is judged against. */
export interface HiveGiven {
  words: { word: string; rung: number }[];
  /** For Review: the words of the player's earlier lists that are not at the top (and not on the list in use), newest list first, up to REVIEW_POOL. */
  old?: { word: string; rung: number }[];
}

/** How many words from before Review draws its round from: the newest of them. */
export const REVIEW_POOL = 24;
/**
 * What filling a list pays, once for each list: paid by the play that takes
 * its last word to the top of its ladder (typed right from hearing, judged
 * by the server; never wax). web/server/spelling.ts.
 */
export const FULL_HIVE_BONUS = 25;

/**
 * A guest's list: words the arcade already says (Sight Word Sprint's clips),
 * since a guest sends nothing and nothing can be said for them.
 */
export const SAMPLE_WORDS = ["the", "said", "you", "was", "they", "have", "come", "what"];

function configOf(config: PlayConfig): void {
  if (!LEVELS.some((l) => l.id === config.level)) throw new RuleError(`Spelling Hive has no level "${config.level}".`);
  if (!MODES.some((m) => m.id === config.mode)) throw new RuleError(`Spelling Hive has no game "${config.mode}".`);
  if (!SKILLS.some((s) => s.id === config.skill)) throw new RuleError(`Spelling Hive has no skill "${config.skill}".`);
}

/** The list a play is judged against: each word and where it stands, or null where that is not known (a guest's). */
function givenOf(given: unknown, mode: string): Map<string, number | null> {
  if (mode === "review") {
    // Review is of a player's own earlier lists: a guest has none.
    const old = (given as HiveGiven | null | undefined)?.old;
    if (!Array.isArray(old) || !old.length) throw new RuleError("There is nothing to review. If the list was changed, start a new round.");
    return new Map(old.map((w) => [w.word, w.rung]));
  }
  if (given === undefined) return new Map(SAMPLE_WORDS.map((w) => [w, null]));
  const words = (given as HiveGiven | null)?.words;
  if (!Array.isArray(words) || !words.length) throw new RuleError("There is no spelling list to play. A grown-up adds one.");
  return new Map(words.map((w) => [w.word, w.rung]));
}

/** Stars a finished round of `asked` words earns: all right, nearly all, most. */
export function starsFor(right: number, asked: number): number {
  if (asked <= 0) return 0;
  if (right >= asked) return 3;
  if (right >= Math.ceil(asked * 0.85)) return 2;
  return right >= Math.ceil(asked * 0.6) ? 1 : 0;
}

/**
 * Judge and score a whole play from its answers alone, against the list it
 * was played on. Refused: a word the list does not hold, or one word twice;
 * more words than a round asks; an answer that is not a kind and letters; a
 * time that cannot be. A time under MIN_ANSWER_MS is counted as
 * MIN_ANSWER_MS. In the Test, an answer that was not typed from hearing; in
 * Write it, one that is not the word marked as written (the arcade cannot
 * read handwriting, so there is nothing else an answer there can say); a
 * word written by hand anywhere else but after typing it in Practice.
 * And in Practice a word asked on a rung above the one it stands on:
 * the rung decides what a right answer pays and how far the word climbs,
 * so it is the server's to say, not the screen's. A rung below is let be
 * (it pays no more, and climb() never lowers a word for a right answer),
 * and so is Spell for a word standing on Look (mayAsk()).
 * Rungs move only with a play, and the round clock refuses a round if
 * another of the player's was stored since it started, so an honest screen
 * is never above where the server has the word.
 */
export function settle(config: PlayConfig, inputs: AnswerInput[], given?: unknown): Settled {
  configOf(config);
  const listed = givenOf(given, config.mode);
  const asks = roundLength(listed.size, config.mode);
  if (!Array.isArray(inputs) || inputs.length > asks) throw new RuleError("That is not a round of Spelling Hive.");
  const asked = new Set<string>();
  const answers: JudgedAnswer[] = [];
  let tally = startTally();
  for (const input of inputs) {
    const fact = typeof input?.fact === "string" ? input.fact : "";
    const stood = listed.get(fact);
    if (stood === undefined) throw new RuleError(`"${String(input?.fact).slice(0, 20)}" is not a word on the list. If the list was changed, start a new round.`);
    if (asked.has(fact)) throw new RuleError(`"${fact}" comes up once in a round.`);
    asked.add(fact);
    if (!Number.isFinite(input.ms) || input.ms < 0 || input.ms > MAX_ANSWER_MS) throw new RuleError("An answer's time is out of range.");
    const text = input.given;
    const read = typeof text === "string" && text.length <= MADE_MAX + 3 ? parseAnswer(text) : null;
    if (!read) throw new RuleError("An answer must be how the word was asked and the letters made.");
    if (config.mode === "write") {
      if (read.kind !== "write" || read.made !== fact) throw new RuleError("In Write it a word is written by hand.");
    } else if (read.kind === "write") throw new RuleError("A word is written by hand in Write it.");
    else if (config.mode === "test") {
      if (read.kind !== "spell" || read.written) throw new RuleError("In the Test every word is typed.");
    } else if (stood !== null && !mayAsk(read.kind, stood)) throw new RuleError(`"${fact}" is not that far up its ladder yet. Load the page again, then start a new round.`);
    const ms = countedMs(input.ms);
    const correct = read.made === fact;
    answers.push({ fact, given: text as string, ms, correct });
    // A word written by hand is not judged, so it is nobody's right answer:
    // its time is counted and nothing else (no score, no run, and so no
    // badge that counts right answers).
    tally = read.kind === "write" ? { ...tally, ms: tally.ms + ms } : stepTally(tally, { correct, ms });
  }
  const finished = answers.length === asks;
  return { answers, score: tally.score, right: tally.right, wrong: tally.wrong, bestCombo: tally.bestStreak, timeMs: tally.ms, finished, stars: finished && config.mode !== "write" ? starsFor(tally.right, asks) : 0, board: null };
}

/** Tickets for a right answer: one with help on the screen (tiles, or the word shown first), two typed from hearing alone. */
export const TICKETS_HELPED = 1;
export const TICKETS_SPELLED = 2;
/**
 * A finished Write it round pays this, whatever was written: it is not
 * judged. The server pays it once a day (not again within WRITE_REST_MS of
 * the last one it paid: web/server/spelling.ts); a guest is paid nothing anyway.
 */
export const WRITE_PAY = 5;
export const WRITE_REST_MS = 12 * 60 * 60 * 1000;

export function pay(config: PlayConfig, settled: Settled): number {
  if (config.mode === "write") return settled.finished ? WRITE_PAY : 0;
  let tickets = 0;
  for (const a of settled.answers) {
    if (!a.correct || typeof a.given !== "string") continue;
    tickets += parseAnswer(a.given)?.kind === "spell" ? TICKETS_SPELLED : TICKETS_HELPED;
  }
  return tickets;
}

export const spellingHiveRules: GameRules = { levels: LEVELS, modes: MODES, skills: SKILLS, settle, pay };
