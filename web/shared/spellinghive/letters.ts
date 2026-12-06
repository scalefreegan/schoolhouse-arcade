// Spelling Hive's letters: each said by its name ("ess", "aitch") when a
// child puts it in a word, as a word is spelled aloud, and then by its
// sound. A letter's name is true in any word; its sound is not (the h of
// "ship", the k of "knight", every letter of "their"), and a list holds any
// word a grown-up types. So a sound here is the letter's usual one (short
// vowels, hard c and g: Sound Machine's), with the pairs that make one
// sound (PAIRS) said as one where the letters stand together. It is a help
// for sounding out, never a judgement: nothing here knows the word.
// The clips are made by `npm run speech:build` (scripts/speech/build.mjs)
// and served as static files; most sounds are Sound Machine's own clips.
//
// Run by Node as is: explicit .ts imports, erasable syntax only.

import { TILE_SOUND, clipUrl as machineUrl, soundClip as machineClip } from "../soundmachine/words.ts";

/** Every letter a word may hold (list.ts cleanWord), in order. A letter is its clip's name: never change one. */
export const LETTERS: string[] = [..."abcdefghijklmnopqrstuvwxyz"];

/** Where the clips are, under web/public. */
export const SPEECH_DIR = "speech/spelling-hive";

/** The clip that says a letter's name. */
export const letterClip = (letter: string): string => `letter-${letter}`;

/** Two letters that make one sound where they stand together: Sound Machine's four, and qu. */
export const PAIRS: string[] = ["ch", "ck", "sh", "th", "qu"];

/** The sounds Sound Machine has no clip for, made for this game: five letters and qu ("kw"). A unit is its clip's name: never change one. */
export const OWN_SOUNDS: string[] = ["j", "v", "x", "y", "z", "qu"];

/** The clip of one of this game's own sounds. */
export const soundClip = (unit: string): string => `sound-${unit}`;

/** Every clip the game has of its own (a list's words are said by the server: web/server/spelling.ts). */
export function allClips(): string[] {
  return [...LETTERS.map(letterClip), ...OWN_SOUNDS.map(soundClip)];
}

/**
 * Where the browser fetches the sound of a letter or a pair from, or null
 * for what is neither: this game's own clip, or Sound Machine's (c is its
 * k; a q with no u after it is said as k too).
 */
export function soundUrl(unit: string): string | null {
  if (OWN_SOUNDS.includes(unit)) return `/${SPEECH_DIR}/${soundClip(unit)}.mp3`;
  const sound = unit === "q" ? "k" : Object.hasOwn(TILE_SOUND, unit) ? TILE_SOUND[unit] : undefined;
  return sound ? machineUrl(machineClip(sound)) : null;
}

/** A sound of what has been made: the places it covers (`from` to `to`, one place or a pair's two) and its clip. */
export interface SoundUnit {
  from: number;
  to: number;
  url: string;
}

/**
 * What has been made so far, as its sounds in order: a sound for each
 * letter, and one for a pair whose two letters stand side by side (a gap
 * between them, a place still empty, parts them). Read left to right, so
 * "tch" is t and ch. Empty places and what is not a letter have no sound.
 */
export function soundsOf(letters: readonly (string | null)[]): SoundUnit[] {
  const out: SoundUnit[] = [];
  for (let i = 0; i < letters.length; i++) {
    const a = letters[i];
    if (!a) continue;
    const b = letters[i + 1];
    const pair = b ? a + b : "";
    const url = PAIRS.includes(pair) ? soundUrl(pair) : null;
    if (url) out.push({ from: i, to: ++i, url });
    else {
      const one = soundUrl(a);
      if (one) out.push({ from: i, to: i, url: one });
    }
  }
  return out;
}

/** Every sound clip the game may ask for: for fetching before a round. */
export function soundUrls(): string[] {
  return [...new Set([...LETTERS, ...PAIRS].flatMap((u) => soundUrl(u) ?? []))];
}

/** Where the browser fetches a letter's name from, or null for what is not a letter. */
export function letterUrl(letter: string): string | null {
  return LETTERS.includes(letter) ? `/${SPEECH_DIR}/${letterClip(letter)}.mp3` : null;
}
