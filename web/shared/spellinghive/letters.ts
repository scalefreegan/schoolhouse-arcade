// Spelling Hive's letters: each said by its name ("ess", "aitch") when a
// child puts it in a word, as a word is spelled aloud. Names, not sounds:
// a letter's name is true in any word (the h of "ship", the k of "knight"),
// and its sound is not. The clips are made by `npm run speech:build`
// (scripts/speech/build.mjs) and served as static files.
//
// Run by Node as is: explicit .ts imports, erasable syntax only.

/** Every letter a word may hold (list.ts cleanWord), in order. A letter is its clip's name: never change one. */
export const LETTERS: string[] = [..."abcdefghijklmnopqrstuvwxyz"];

/** Where the clips are, under web/public. */
export const SPEECH_DIR = "speech/spelling-hive";

/** The clip that says a letter's name. */
export const letterClip = (letter: string): string => `letter-${letter}`;

/** Every clip the game has of its own (a list's words are said by the server: web/server/spelling.ts). */
export function allClips(): string[] {
  return LETTERS.map(letterClip);
}

/** Where the browser fetches a letter's name from, or null for what is not a letter. */
export function letterUrl(letter: string): string | null {
  return LETTERS.includes(letter) ? `/${SPEECH_DIR}/${letterClip(letter)}.mp3` : null;
}
