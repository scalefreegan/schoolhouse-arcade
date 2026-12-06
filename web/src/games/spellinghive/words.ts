import { SAMPLE_WORDS } from "../../../shared/spellinghive/rules.ts";
import { sayUrl, wordById } from "../../../shared/sightwords/words.ts";
import { clipUrl, type SpellingList } from "../../../shared/wire.ts";

// The hive as the screens know it: the list's words, where each stands on
// its ladder, and the clips that say it.

export interface HiveWord {
  word: string;
  /** A trick word: the round says so, and asks it as any other. */
  trick: boolean;
  rung: number;
  /** Written by hand at the top of its ladder: its cell has wax. */
  sealed: boolean;
  /** The clip that says the word. */
  clip: string;
  /** The word as it is asked: itself; or itself, its sentence, itself again. */
  say: string[];
}

/** A player's list, as the server sent it. */
export function hiveOf(words: SpellingList["words"]): HiveWord[] {
  return words.map((w) => {
    const clip = clipUrl(w.clip);
    return { word: w.word, trick: w.kind === "trick", rung: w.rung, sealed: w.sealed, clip, say: w.sentenceClip ? [clip, clipUrl(w.sentenceClip), clip] : [clip] };
  });
}

/** A guest's: the sample list, said with Sight Word Sprint's clips, each word wherever this visit has taken it. */
export function guestHive(rungs: Record<string, number>, sealed: string[] = []): HiveWord[] {
  return SAMPLE_WORDS.map((word) => {
    const clip = sayUrl(wordById(word)!);
    return { word, trick: false, rung: rungs[word] ?? 0, sealed: sealed.includes(word), clip, say: [clip] };
  });
}

/** Whether the guide was left on, on this device: one of the game's last settings, like any game's. */
const GUIDE_KEY = "arcade.spelling-hive.guide";
export function guideKept(): boolean {
  try {
    return localStorage.getItem(GUIDE_KEY) === "1";
  } catch {
    return false;
  }
}
export function keepGuide(on: boolean): void {
  try {
    localStorage.setItem(GUIDE_KEY, on ? "1" : "0");
  } catch {
    // A browser that keeps nothing: the guide is as the round has it.
  }
}
