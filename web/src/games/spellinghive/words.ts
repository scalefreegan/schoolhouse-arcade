import { SAMPLE_WORDS } from "../../../shared/spellinghive/rules.ts";
import { sayUrl, wordById } from "../../../shared/sightwords/words.ts";
import { clipUrl, type SpellingList } from "../../../shared/wire.ts";

// The hive as the screens know it: the list's words, where each stands on
// its ladder, and the clips that say it.

export interface HiveWord {
  word: string;
  rung: number;
  /** The clip that says the word. */
  clip: string;
  /** The word as it is asked: itself; or itself, its sentence, itself again. */
  say: string[];
}

/** A player's list, as the server sent it. */
export function hiveOf(list: SpellingList): HiveWord[] {
  return list.words.map((w) => {
    const clip = clipUrl(w.clip);
    return { word: w.word, rung: w.rung, clip, say: w.sentenceClip ? [clip, clipUrl(w.sentenceClip), clip] : [clip] };
  });
}

/** A guest's: the sample list, said with Sight Word Sprint's clips, each word wherever this visit has taken it. */
export function guestHive(rungs: Record<string, number>): HiveWord[] {
  return SAMPLE_WORDS.map((word) => {
    const clip = sayUrl(wordById(word)!);
    return { word, rung: rungs[word] ?? 0, clip, say: [clip] };
  });
}
