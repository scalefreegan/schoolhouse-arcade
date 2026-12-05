import type { IncomingMessage, ServerResponse } from "node:http";
import { MAX_PLAYERS } from "../shared/roster.ts";
import { cleanList } from "../shared/spellinghive/list.ts";
import type { GrownupSpellingReply, SaveSpellingRequest, SpellingList } from "../shared/wire.ts";
import { countInWindow } from "../../scripts/db/limits.ts";
import { listPlayers, lockPlayer } from "../../scripts/db/players.ts";
import { addClips, clipOf, clipsHeld, dropUnsaidClips, listsIn, saveList, type HiveList, type WordRow } from "../../scripts/db/spelling.ts";
import { speechKey } from "../../scripts/db/whole.ts";
import { arcadeOf } from "./arcade.ts";
import { rawDb, type Db } from "./db.ts";
import { HttpError, isUuid, methodNotAllowed, pathSegments } from "./http.ts";
import { clipKey, makeClips, speechReady, type ToSay } from "./speech.ts";

// Spelling Hive's lists and their voice.
//   GET /api/spelling/clip/<key>     one of the arcade's spoken clips (an mp3)
// and, behind the PIN (web/server/grownup.ts hands these on):
//   GET /api/grownup/spelling        every player's list in use, and how far each word has been taken
//   PUT /api/grownup/spelling        give players a list { playerIds, words: [{ word, sentence? }], fresh }
//
// Saving a list is what makes its clips: each word and sentence the arcade
// has not had said before is sent to the voice (speech.ts) first, and the
// list is kept only if every one came back. So a list that is there can
// always be said.

/** How many clips one arcade may have made in a day: a class's lists many
 *  times over, and a ceiling on what a mistake or a loop can spend. */
export const CLIPS_PER_DAY = 400;
const DAY_MS = 24 * 60 * 60 * 1000;

const toList = (l: HiveList): SpellingList => ({ startedAt: l.createdAt.toISOString(), words: l.words });

export async function grownupSpelling(db: Db, arcadeId: string): Promise<GrownupSpellingReply> {
  const lists = await listsIn(db, arcadeId);
  return { lists: Object.fromEntries(Object.entries(lists).map(([id, l]) => [id, toList(l)])), voice: speechReady() };
}

/**
 * Give one player or several the same list. All of it or none: every word
 * is checked (shared/spellinghive/list.ts), every player is one of this
 * arcade's, and every clip is made before anything is written.
 */
export async function saveSpelling(db: Db, arcadeId: string, body: Partial<SaveSpellingRequest>, now: number = Date.now()): Promise<GrownupSpellingReply> {
  const sent = body.playerIds;
  if (!Array.isArray(sent) || sent.length === 0 || sent.length > MAX_PLAYERS) throw new HttpError(400, "Say whose list this is.");
  const here = new Set((await listPlayers(db, arcadeId)).map((p) => p.id));
  const playerIds = [...new Set(sent)];
  for (const id of playerIds) if (!isUuid(id) || !here.has(id)) throw new HttpError(404, "no such player");
  const list = cleanList(body.words);
  if (typeof list === "string") throw new HttpError(400, list);

  const rows: WordRow[] = [];
  const say = new Map<string, ToSay>();
  for (const w of list) {
    const word: ToSay = { text: w.word, kind: "word" };
    const sentence: ToSay | null = w.sentence ? { text: w.sentence, kind: "sentence" } : null;
    for (const s of sentence ? [word, sentence] : [word]) say.set(clipKey(s), s);
    rows.push({ word: w.word, sentence: w.sentence, clip: clipKey(word), sentenceClip: sentence ? clipKey(sentence) : null });
  }
  const held = new Set(await clipsHeld(db, arcadeId, [...say.keys()]));
  const missing = [...say].filter(([key]) => !held.has(key)).map(([, s]) => s);
  if (missing.length) {
    // Asked first, counted after: a save that fails spends nothing of the day.
    if ((await countInWindow(db, speechKey(arcadeId), DAY_MS, now, 0)) + missing.length > CLIPS_PER_DAY) throw new HttpError(429, "This arcade has had a great many new words said today. Try again tomorrow.", "slow_down");
  }
  const made = await makeClips(missing);
  if (made.length) await countInWindow(db, speechKey(arcadeId), DAY_MS, now, made.length);

  await db.transaction(async (tx) => {
    await addClips(tx, arcadeId, made);
    for (const playerId of playerIds) {
      // One change to a player's list at a time.
      if (!(await lockPlayer(tx, arcadeId, playerId))) throw new HttpError(404, "no such player");
      await saveList(tx, playerId, rows, body.fresh === true);
    }
    // In the same transaction as the words: a clip is only dropped when the
    // lists that are committed do not say it.
    await dropUnsaidClips(tx, arcadeId);
  });
  return grownupSpelling(db, arcadeId);
}

const KEY = /^[0-9a-f]{32}$/;

export async function handleSpelling(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const [what, key, ...rest] = pathSegments(req);
  if (what !== "clip" || key === undefined || rest.length) throw new HttpError(404, "no such route");
  if (req.method !== "GET") return methodNotAllowed(res, "GET");
  const db = rawDb();
  const arcade = await arcadeOf(req, db);
  const audio = KEY.test(key) ? await clipOf(db, arcade, key) : null;
  if (!audio) throw new HttpError(404, "no such clip");
  // A key names its sound for good (speech.ts clipKey), and only this
  // arcade's grown-up's device may keep it.
  res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": audio.byteLength, "Cache-Control": "private, max-age=31536000, immutable" });
  res.end(Buffer.from(audio));
}
