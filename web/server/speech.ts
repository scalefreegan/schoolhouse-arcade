import { createHash } from "node:crypto";
import { HttpError } from "./http.ts";

// The arcade's voice, at run time: the one place the server calls out to
// make speech. Every other game's clips are made ahead of time
// (scripts/speech/) and served as files; a spelling list is typed by a
// grown-up on a Sunday night, so its words and sentences are said by the
// same voice when the list is saved (web/server/spelling.ts), kept in the
// database, and served from there. Nothing a child types or says comes
// here: only what a grown-up typed, behind the PIN.
//
// The key is AZURE_SPEECH_KEY, with AZURE_SPEECH_REGION, in the environment
// and nowhere else (docs/HOSTING.md). Without them a list cannot be saved,
// and the screen says so. A test never calls out: setSpeech().

/** The voice every other clip in the arcade was made with (scripts/speech/build.mjs). */
export const VOICE = "en-US-SaraNeural";
/** What is asked for and kept: an mp3 small enough to keep in a row. */
const FORMAT = "audio-24khz-48kbitrate-mono-mp3";
/** How long one clip may take. */
const CLIP_MS = 10_000;
/** How many clips are asked for at once. */
const AT_ONCE = 4;

export type SpeechKind = "word" | "sentence";
export interface ToSay {
  text: string;
  kind: SpeechKind;
}

/** Makes one clip: the bytes of an mp3. */
export type Speech = (say: ToSay) => Promise<Uint8Array>;

let standIn: Speech | null = null;

/** Tests hand in their own voice; null puts the real one back. */
export function setSpeech(speech: Speech | null): void {
  standIn = speech;
}

/** The name a clip is kept under: the voice, how it is asked for, and the text. The same text is the same clip. */
export function clipKey({ text, kind }: ToSay): string {
  return createHash("sha256").update(`${VOICE}\n${FORMAT}\n${kind}\n${text}`).digest("hex").slice(0, 32);
}

const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** What the voice is sent. A word is a sentence of its own, so it falls at the end as a word said alone does. */
export function ssmlOf({ text, kind }: ToSay): string {
  const inner = kind === "word" ? `${escape(text)}.` : escape(text);
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US"><voice name="${VOICE}">${inner}</voice></speak>`;
}

/** Whether this server can make speech: a stand-in is set, or the key and region are there. */
export function speechReady(env: NodeJS.ProcessEnv = process.env): boolean {
  return standIn !== null || (!!env.AZURE_SPEECH_KEY?.trim() && /^[a-z0-9]+$/.test(env.AZURE_SPEECH_REGION?.trim() ?? ""));
}

const NOT_SET_UP = "The arcade's voice is not set up on this server, so a list cannot be saved yet.";
const NO_ANSWER = "The arcade's voice did not answer. Nothing was saved: try again in a minute.";

async function azure(say: ToSay): Promise<Uint8Array> {
  const key = process.env.AZURE_SPEECH_KEY?.trim();
  const region = process.env.AZURE_SPEECH_REGION?.trim() ?? "";
  if (!key || !/^[a-z0-9]+$/.test(region)) throw new HttpError(503, NOT_SET_UP, "no_voice");
  let res: Response;
  try {
    res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: "POST",
      headers: { "Ocp-Apim-Subscription-Key": key, "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": FORMAT, "User-Agent": "schoolhouse-arcade" },
      body: ssmlOf(say),
      signal: AbortSignal.timeout(CLIP_MS),
    });
  } catch (e) {
    // Never the text: it is what a grown-up typed.
    console.error(`speech: no answer (${e instanceof Error ? e.name : "error"})`);
    throw new HttpError(502, NO_ANSWER, "voice_down");
  }
  if (!res.ok) {
    console.error(`speech: the service answered ${res.status}`);
    throw new HttpError(502, NO_ANSWER, "voice_down");
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    console.error(`speech: the answer broke off (${e instanceof Error ? e.name : "error"})`);
    throw new HttpError(502, NO_ANSWER, "voice_down");
  }
  if (!bytes.length) throw new HttpError(502, NO_ANSWER, "voice_down");
  return bytes;
}

export interface Made {
  /** The clips that were made, whether or not all were. */
  clips: { key: string; audio: Uint8Array }[];
  /** Why the rest were not, when one failed: nothing more was asked for after it. */
  failed: unknown;
}

/**
 * Make these clips, a few at a time. When one fails, no more are asked
 * for, and what was made so far is still handed back (it was paid for: the
 * caller keeps and counts it, so a second try does not pay twice).
 */
export async function makeClips(say: ToSay[]): Promise<Made> {
  if (say.length && !speechReady()) throw new HttpError(503, NOT_SET_UP, "no_voice");
  const speech = standIn ?? azure;
  const clips: { key: string; audio: Uint8Array }[] = [];
  let failed: unknown = null;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (failed === null && next < say.length) {
      const one = say[next++];
      try {
        clips.push({ key: clipKey(one), audio: await speech(one) });
      } catch (e) {
        failed ??= e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, say.length) }, worker));
  return { clips, failed };
}
