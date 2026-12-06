// A round as it is played, one event at a time: a word is said, the child
// makes it (tiles tapped into its places, or letters typed), and presses OK.
// The screen (web/src/games/spellinghive/Round.tsx) sends events and draws
// the Session; scoring is rules.ts and is not repeated here.
//
// Pure: time and randomness arrive inside the events. Run by Node as is.

import { seeded } from "../deal.ts";
import type { AnswerInput } from "../play.ts";
import { askFor, roundPlan, testPlan, writePlan, type Asked, type Planned } from "./pick.ts";
import { MADE_MAX, answerText, countedMs, pointsFor, startTally, stepTally, type Kind, type Tally } from "./rules.ts";

/** start: before the first word. ask: a word is waiting. right / wrong: its
 *  answer is being shown. done: the round is over. */
export type Phase = "start" | "ask" | "right" | "wrong" | "paused" | "done";

/**
 * How long an answer stays up before the next word may come, in ms, and the
 * pause before the results. None of it is word time. A right answer moves
 * on by itself after `right`; a wrong one waits for the player, but not
 * less than `wrong`. The session itself refuses a next word sooner, and the
 * server's clock check (web/server/plays.ts) counts on that: each is longer
 * than MIN_ANSWER_MS, so a whole round always takes longer on the wall than
 * its answers claim, even when every answer was quicker than the floor.
 */
export const PACE = { right: 1_300, wrong: 1_400, done: 900 } as const;

/** A word is said this long after its question is drawn (the screen settles first). */
export const SAY_DELAY_MS = 250;

/**
 * The longest the screen waits for an answered word to be said (ms from
 * when the answer went up) before it moves on as if it had been: the round
 * must not wait for good on a clip that will not come.
 */
export const REVEAL_WAIT_MS = 4_000;

/**
 * Look, then type: how long a word is up to be looked at before it is
 * hidden (ms), longer for a longer word. It is word time like any other
 * (the word is waiting), and no wait the round adds: a letter typed hides
 * the word at once.
 */
export const LOOK_MS = 2_000;
export const LOOK_LETTER_MS = 250;
export const lookMs = (word: string): number => LOOK_MS + LOOK_LETTER_MS * word.length;

/** Whether the screen may move on from an answer: the word has been said, or REVEAL_WAIT_MS has passed since it went up. */
export function revealDone(o: { said: boolean; shownAt: number; now: number }): boolean {
  return o.said || o.now - o.shownAt >= REVEAL_WAIT_MS;
}

/** A word of the round: what is asked, and where it stood when the round began. */
export interface RoundWord extends Planned {
  rung: number;
  /** It has its wax already (written by hand at the top, some time before). */
  sealed: boolean;
}

export interface Session {
  /** practice, test or write (rules.ts). */
  mode: string;
  /** The round's words, in the order they come up. */
  plan: RoundWord[];
  tally: Tally;
  /** Every answer so far, as it will be sent to the server. */
  answers: AnswerInput[];
  /** The word being asked (null before the first), and what is on the screen for it. */
  ask: (RoundWord & Asked) | null;
  /** For each place in the word: which tile of the tray stands there (its index), or null. */
  placed: (number | null)[];
  /** Spell it, and Look: the letters typed so far. */
  typed: string;
  /** Look: the word is up to be looked at. Once hidden it stays hidden. */
  shown: boolean;
  /** Written by hand: there is ink on the pad. */
  inked: boolean;
  /** The answer on show was then written by hand too, and marked as matching. */
  sealedNow: boolean;
  phase: Phase;
  /** When the word up now started waiting, on the events' clock (ms). */
  wordStart: number;
  /** Word time banked: before a pause, or the word's final time once answered. */
  held: number;
  /** When the answer on show went up. */
  shownAt: number;
  /** The answer just given, while it is shown. */
  last: { made: string; correct: boolean; gained: number } | null;
  /** The pause box is open: the next word waits behind it. */
  wantPause: boolean;
  /** Goes up on every change of phase, so the screen can time what follows. */
  seq: number;
}

export type SessionEvent =
  /** Bring up the next word (or end the round, if it is over). Ignored while
   *  an answer has not been up for its PACE. */
  | { type: "next"; now: number; seed: number }
  /** Put this tile of the tray (its index) in the first empty place. */
  | { type: "place"; tile: number }
  /** Take the tile out of this place, back to the tray. */
  | { type: "take"; place: number }
  /** Spell it, and Look: type a letter (which hides a word still up to be looked at); rub the last one out. */
  | { type: "key"; letter: string }
  /** Look: the word has been up long enough. It is hidden, and stays so. */
  | { type: "hide" }
  | { type: "back" }
  /** Written by hand: the pad has ink on it, or has been wiped. */
  | { type: "ink"; inked: boolean }
  /** The word just typed right has been written by hand too, and matches: it is sealed. Once, and only where sealable(). */
  | { type: "seal" }
  /** What is made is the answer. One try. Ignored until every place is full (or a letter is typed). */
  | { type: "go"; now: number }
  | { type: "pause"; now: number }
  | { type: "resume"; now: number }
  | { type: "toggle"; now: number };

/** A new round: its words are chosen here, from `seed`: Practice's each on the rung it stands on, the Test's every one typed. */
export function startSession(list: { word: string; rung: number; sealed?: boolean }[], seed: number, mode: string = "practice"): Session {
  const at = new Map(list.map((w) => [w.word, w]));
  const plan = mode === "test" ? testPlan(list, seeded(seed)) : mode === "write" ? writePlan(list, seeded(seed)) : roundPlan(list, seeded(seed));
  return {
    mode,
    plan: plan.map((p) => ({ ...p, rung: at.get(p.word)?.rung ?? 0, sealed: at.get(p.word)?.sealed ?? false })),
    tally: startTally(),
    answers: [],
    ask: null,
    placed: [],
    typed: "",
    shown: false,
    inked: false,
    sealedNow: false,
    phase: "start",
    wordStart: 0,
    held: 0,
    shownAt: 0,
    last: null,
    wantPause: false,
    seq: 0,
  };
}

/** How long the word up now has waited at `now`, in ms. */
export function waited(s: Session, now: number): number {
  return s.phase === "ask" ? s.held + Math.max(0, now - s.wordStart) : s.held;
}

/** The kinds made on the keyboard: heard and typed, or looked at, hidden and typed. */
export const typedKind = (kind: Kind): boolean => kind === "spell" || kind === "look";

/** The letter in each place as it stands: shown, placed, typed, or null for a place still empty. */
export function lettersOf(s: Session): (string | null)[] {
  const ask = s.ask;
  if (!ask) return [];
  if (typedKind(ask.kind)) return [...s.typed];
  return ask.fixed.map((shown, i) => shown ?? (s.placed[i] === null || s.placed[i] === undefined ? null : ask.tray[s.placed[i] as number]));
}

/**
 * Whether the word on show may be sealed: in Practice, typed right from
 * hearing (so it stands at the top), with no wax yet. The screen then
 * offers the pad, and waits for the player instead of moving on.
 */
export function sealable(s: Session): boolean {
  return s.phase === "right" && (s.mode === "practice" || s.mode === "review") && s.ask?.kind === "spell" && !s.ask.sealed && !s.sealedNow;
}

/** What has been made, once it can be given as the answer; else null. Written by hand, that is the word itself, once there is ink. */
export function madeOf(s: Session): string | null {
  if (s.ask?.kind === "write") return s.inked ? s.ask.word : null;
  const letters = lettersOf(s);
  if (!letters.length || letters.some((c) => c === null)) return null;
  return letters.join("");
}

function answer(s: Session, now: number): Session {
  const made = madeOf(s);
  if (s.phase !== "ask" || !s.ask || made === null) return s;
  const ms = countedMs(waited(s, now));
  const correct = made === s.ask.word;
  // Written by hand: not judged, so only its time is counted (as settle() counts it).
  const byHand = s.ask.kind === "write";
  return {
    ...s,
    answers: [...s.answers, { fact: s.ask.word, given: answerText(s.ask.kind, made), ms }],
    tally: byHand ? { ...s.tally, ms: s.tally.ms + ms } : stepTally(s.tally, { correct, ms }),
    last: { made, correct, gained: correct && !byHand ? pointsFor(s.tally) : 0 },
    held: ms,
    shownAt: now,
    phase: correct ? "right" : "wrong",
    seq: s.seq + 1,
  };
}

function pause(s: Session, now: number): Session {
  if (s.phase === "done") return s;
  if (s.phase === "ask") return { ...s, wantPause: true, held: waited(s, now), phase: "paused", seq: s.seq + 1 };
  return s.wantPause ? s : { ...s, wantPause: true };
}

function resume(s: Session, now: number): Session {
  if (s.phase === "paused") return { ...s, wantPause: false, wordStart: now, phase: "ask", seq: s.seq + 1 };
  if (!s.wantPause) return s;
  // Paused before the first word: the "next" that would have brought it was
  // refused, and nothing else would send another. The step goes up, so the
  // screen starts the round again from here.
  return s.phase === "start" ? { ...s, wantPause: false, seq: s.seq + 1 } : { ...s, wantPause: false };
}

/** The session after one event. Returns the same object when nothing changed. */
export function advance(s: Session, ev: SessionEvent): Session {
  const ask = s.ask;
  switch (ev.type) {
    case "next": {
      // Only at the start or after an answer has had its time on show.
      if (s.phase !== "start" && s.phase !== "right" && s.phase !== "wrong") return s;
      if (s.phase !== "start" && ev.now - s.shownAt < PACE[s.phase]) return s;
      if (s.wantPause) return s;
      if (s.answers.length >= s.plan.length) return { ...s, phase: "done", last: null, seq: s.seq + 1 };
      const word = s.plan[s.answers.length];
      const asked = askFor(word.word, word.kind, seeded(ev.seed));
      return { ...s, ask: { ...word, ...asked }, placed: asked.fixed.map(() => null), typed: "", shown: word.kind === "look", inked: false, sealedNow: false, last: null, held: 0, wordStart: ev.now, phase: "ask", seq: s.seq + 1 };
    }

    case "place": {
      if (s.phase !== "ask" || !ask || typedKind(ask.kind)) return s;
      if (!Number.isInteger(ev.tile) || ev.tile < 0 || ev.tile >= ask.tray.length || s.placed.includes(ev.tile)) return s;
      const at = ask.fixed.findIndex((shown, i) => shown === null && s.placed[i] === null);
      if (at < 0) return s;
      return { ...s, placed: s.placed.map((p, i) => (i === at ? ev.tile : p)) };
    }
    case "take": {
      if (s.phase !== "ask" || !ask || typedKind(ask.kind) || ask.kind === "write" || s.placed[ev.place] === null || s.placed[ev.place] === undefined) return s;
      return { ...s, placed: s.placed.map((p, i) => (i === ev.place ? null : p)) };
    }
    case "key": {
      if (s.phase !== "ask" || !ask || !typedKind(ask.kind) || !/^[a-z]$/.test(ev.letter) || s.typed.length >= MADE_MAX) return s;
      return { ...s, typed: s.typed + ev.letter, shown: false };
    }
    case "hide":
      return s.shown ? { ...s, shown: false } : s;
    case "back": {
      if (s.phase !== "ask" || !ask) return s;
      if (typedKind(ask.kind)) return s.typed ? { ...s, typed: s.typed.slice(0, -1) } : s;
      // Tiles: the last one put down comes back.
      const last = s.placed.findLastIndex((p) => p !== null);
      return last < 0 ? s : { ...s, placed: s.placed.map((p, i) => (i === last ? null : p)) };
    }
    case "ink": {
      if (s.phase !== "ask" || ask?.kind !== "write" || s.inked === ev.inked) return s;
      return { ...s, inked: ev.inked };
    }
    case "seal": {
      if (!sealable(s) || !ask) return s;
      // The answer already given says so too: it is what the server reads.
      return { ...s, sealedNow: true, answers: s.answers.map((a, i) => (i === s.answers.length - 1 ? { ...a, given: answerText("spell", ask.word, true) } : a)) };
    }
    case "go":
      return answer(s, ev.now);

    case "pause":
      return pause(s, ev.now);
    case "resume":
      return resume(s, ev.now);
    case "toggle":
      return s.wantPause ? resume(s, ev.now) : pause(s, ev.now);
  }
}
