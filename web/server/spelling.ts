import type { IncomingMessage, ServerResponse } from "node:http";
import { MAX_PLAYERS } from "../shared/roster.ts";
import { cleanList, cleanListName, cleanSentence, cleanWord } from "../shared/spellinghive/list.ts";
import { TOP_RUNG } from "../shared/spellinghive/list.ts";
import { FULL_HIVE_BONUS, REVIEW_POOL, WRITE_PAY, WRITE_REST_MS, climbed, parseAnswer, sealedBy, type HiveGiven } from "../shared/spellinghive/rules.ts";
import type { GrownupSpellingReply, HearSpellingReply, HearSpellingRequest, HiveReply, SaveSpellingRequest, SpellingList, SpellingTest } from "../shared/wire.ts";
import type { PlayExtra } from "./playextra.ts";
import { lockArcade } from "../../scripts/db/arcades.ts";
import { countInWindow } from "../../scripts/db/limits.ts";
import { findPlayer, listPlayers, lockPlayer } from "../../scripts/db/players.ts";
import { finishedSince, latestIn } from "../../scripts/db/plays.ts";
import { anyPaid } from "../../scripts/db/tickets.ts";
import { addClips, addWordClips, clipOf, clipsHeld, dropUnsaidClips, fillLists, listOf, listsFilled, listsIn, oldWordsOf, saveList, setRungs, type HiveList, type WordRow } from "../../scripts/db/spelling.ts";
import { SITE_SPEECH_KEY, speechKey } from "../../scripts/db/whole.ts";
import { arcadeOf } from "./arcade.ts";
import { rawDb, type Db } from "./db.ts";
import { HttpError, isUuid, methodNotAllowed, pathSegments, queryParams, sendJson } from "./http.ts";
import { clipKey, makeClips, speechReady, type ToSay } from "./speech.ts";

// Spelling Hive's lists and their voice.
//   GET /api/spelling?player=        a player's own list in use, with each word's place on the ladder
//   GET /api/spelling/clip/<key>     one of the arcade's spoken clips (an mp3)
// and, behind the PIN (web/server/grownup.ts hands these on):
//   GET /api/grownup/spelling        every player's list in use, and how far each word has been taken
//   POST /api/grownup/spelling/say   have one word (and its sentence) said before its list is saved { word, sentence? }
//   PUT /api/grownup/spelling        give players a list { playerIds, words: [{ word, kind?, sentence? }], fresh, name? }
//
// Saving a list is what makes its clips: each word and sentence the arcade
// has not had said before is sent to the voice (speech.ts) first, and the
// list is kept only if every one came back. So a list that is there can
// always be said.

/** How many clips one arcade may have made in a day: a class's longest
 *  list, a sentence with every word, several times over, and a ceiling on
 *  what a mistake or a loop can spend. */
export const CLIPS_PER_DAY = 150;
/** And every arcade together: what the whole site may have said new in a
 *  day, so that no number of arcades can spend more of the voice than this.
 *  More than one grown-up's arcades can reach between them
 *  (MAX_OWNED_ARCADES of CLIPS_PER_DAY), so no one account can shut the
 *  voice for everybody; a test holds the two to that. */
export const SITE_CLIPS_PER_DAY = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A sentence heard and never saved is dropped once it is this old (hearSpelling()). */
const UNSAVED_KEPT_MS = 60 * 60 * 1000;

const toList = (l: HiveList): SpellingList => ({ name: l.name, startedAt: l.createdAt.toISOString(), words: l.words });

export async function grownupSpelling(db: Db, arcadeId: string): Promise<GrownupSpellingReply> {
  const [lists, latest] = [await listsIn(db, arcadeId), await latestIn(db, arcadeId, "spelling-hive", "test")];
  const tests: Record<string, SpellingTest> = {};
  for (const [id, play] of Object.entries(latest)) {
    const words: SpellingTest["words"] = {};
    for (const a of play.answers) {
      const read = a.given === null ? null : parseAnswer(a.given);
      if (read) words[a.fact] = { made: read.made, correct: a.correct };
    }
    tests[id] = { at: play.at.toISOString(), words };
  }
  return { lists: Object.fromEntries(Object.entries(lists).map(([id, l]) => [id, toList(l)])), tests, voice: speechReady() };
}

/**
 * Have said what nobody has said yet, and keep it: a plain word for the
 * whole site (it is recorded once, ever, whoever's list it is on), a
 * sentence for the arcade that typed it. Refused past the arcade's day
 * (CLIPS_PER_DAY) or the whole site's (SITE_CLIPS_PER_DAY): asked first,
 * counted after, so a try that fails spends nothing. What was made is kept
 * and counted even if one failed (it was paid for, and a second try then
 * asks only for the rest); the failure is thrown after.
 */
async function sayNew(db: Db, arcadeId: string, missing: ToSay[], now: number): Promise<void> {
  if (!missing.length) return;
  if ((await countInWindow(db, speechKey(arcadeId), DAY_MS, now, 0)) + missing.length > CLIPS_PER_DAY) throw new HttpError(429, "This arcade has had a great many new words said today. Try again tomorrow.", "slow_down");
  if ((await countInWindow(db, SITE_SPEECH_KEY, DAY_MS, now, 0)) + missing.length > SITE_CLIPS_PER_DAY) throw new HttpError(429, "The arcade's voice has said all the new words it can today. Try again tomorrow.", "slow_down");
  const { clips, failed } = await makeClips(missing);
  const words = new Set(missing.filter((s) => s.kind === "word").map(clipKey));
  await addWordClips(db, clips.filter((c) => words.has(c.key)));
  await addClips(db, arcadeId, clips.filter((c) => !words.has(c.key)));
  if (clips.length) {
    await countInWindow(db, speechKey(arcadeId), DAY_MS, now, clips.length);
    await countInWindow(db, SITE_SPEECH_KEY, DAY_MS, now, clips.length);
  }
  if (failed !== null) throw failed;
}

/**
 * Have one word said, and its sentence, before its list is saved: a
 * grown-up hears how the voice says it while they type the list. What is
 * made is the very clip a save would make: kept for the arcade and counted
 * in its day, so saving the list then makes nothing again. A word is the
 * whole site's from then on; a sentence that no list comes to say is
 * dropped by the arcade's next save, or within the hour by its next hear.
 */
export async function hearSpelling(db: Db, arcadeId: string, body: Partial<HearSpellingRequest>, now: number = Date.now()): Promise<HearSpellingReply> {
  const text = cleanWord(body.word);
  if (!text) throw new HttpError(400, "Send a word a list can hold.");
  const said = cleanSentence(body.sentence);
  if (said === false) throw new HttpError(400, "That sentence cannot be kept in a list.");
  const word: ToSay = { text, kind: "word" };
  const sentence: ToSay | null = said ? { text: said, kind: "sentence" } : null;
  const say = sentence ? [word, sentence] : [word];
  // Sentences heard here and never saved do not pile up: those from an
  // earlier sitting go now (the arcade's next save would take them too).
  // Never the one asked for now: heard again, it is neither lost nor made twice.
  await db.transaction(async (tx) => {
    if (await lockArcade(tx, arcadeId)) await dropUnsaidClips(tx, arcadeId, new Date(now - UNSAVED_KEPT_MS), say.map(clipKey));
  });
  const held = new Set(await clipsHeld(db, arcadeId, say.map(clipKey)));
  await sayNew(db, arcadeId, say.filter((s) => !held.has(clipKey(s))), now);
  return { clip: clipKey(word), sentenceClip: sentence ? clipKey(sentence) : null };
}

/**
 * Give one player or several the same list. All of the lists or none:
 * every word is checked (shared/spellinghive/list.ts), every player is one
 * of this arcade's, and every clip is there before a list is written. The
 * first player is the one whose list was typed: `fresh` or not is about
 * their list. Anyone else it is given to never loses a list by it.
 */
export async function saveSpelling(db: Db, arcadeId: string, body: Partial<SaveSpellingRequest>, now: number = Date.now()): Promise<GrownupSpellingReply> {
  const sent = body.playerIds;
  if (!Array.isArray(sent) || sent.length === 0 || sent.length > MAX_PLAYERS) throw new HttpError(400, "Say whose list this is.");
  const here = new Set((await listPlayers(db, arcadeId)).map((p) => p.id));
  const playerIds = [...new Set(sent)];
  for (const id of playerIds) if (!isUuid(id) || !here.has(id)) throw new HttpError(404, "no such player");
  const list = cleanList(body.words);
  if (typeof list === "string") throw new HttpError(400, list);
  const name = cleanListName(body.name);
  if (name === false) throw new HttpError(400, "A list's name is up to 40 letters, digits and plain marks.");

  const rows: WordRow[] = [];
  const say = new Map<string, ToSay>();
  for (const w of list) {
    const word: ToSay = { text: w.word, kind: "word" };
    const sentence: ToSay | null = w.sentence ? { text: w.sentence, kind: "sentence" } : null;
    for (const s of sentence ? [word, sentence] : [word]) say.set(clipKey(s), s);
    rows.push({ word: w.word, kind: w.kind, sentence: w.sentence, clip: clipKey(word), sentenceClip: sentence ? clipKey(sentence) : null });
  }
  const held = new Set(await clipsHeld(db, arcadeId, [...say.keys()]));
  const missing = [...say].filter(([key]) => !held.has(key)).map(([, s]) => s);
  await sayNew(db, arcadeId, missing, now);

  // The player whose list was typed is the first; anyone it is also given
  // to keeps their own list as an old one (unless it was these very words).
  const [edited] = playerIds;
  await db.transaction(async (tx) => {
    // One save in an arcade at a time: what follows reads which clips the
    // arcade holds and which its lists say, then writes both.
    if (!(await lockArcade(tx, arcadeId))) throw new HttpError(404, "no such arcade");
    // A save that finished meanwhile may have dropped a clip this one found
    // held before it had the lock (the only list that said it was changed).
    const have = new Set(await clipsHeld(tx, arcadeId, [...say.keys()]));
    if ([...say.keys()].some((key) => !have.has(key))) throw new HttpError(409, "Another list was saved at the same moment. Save this one again.", "save_again");
    // Always in one order, so two saves for the same players cannot wait on each other.
    for (const playerId of [...playerIds].sort()) {
      if (!(await lockPlayer(tx, arcadeId, playerId))) throw new HttpError(404, "no such player");
      await saveList(tx, playerId, rows, body.fresh === true ? "new" : playerId === edited ? "same" : "new-unless-same", TOP_RUNG, name, typeof body.name === "string" && name === null);
    }
    await dropUnsaidClips(tx, arcadeId);
  });
  return grownupSpelling(db, arcadeId);
}

/**
 * What a play of Spelling Hive is judged against and what it sets off
 * (web/server/plays.ts): the words of the player's list in use, read before
 * the play is judged; and, in the play's own transaction, each word asked
 * moved on its ladder (shared/spellinghive/rules.ts climbed()), and sealed
 * if it was written by hand at the top (sealedBy()). The rungs
 * are read again there, under the player's lock, so two rounds cannot both
 * climb from the same place. The list is the one in use when the play is
 * posted: a round whose list was changed under it is refused (one round
 * lost, and the sentence says why), never judged against words that are
 * no longer the player's.
 */
export const spellingPlay: PlayExtra = {
  async given(db, playerId): Promise<HiveGiven> {
    const list = await listOf(db, playerId);
    if (!list) throw new HttpError(409, "There is no spelling list to play. A grown-up adds one.", "no_list");
    const old = await oldWordsOf(db, playerId, TOP_RUNG, REVIEW_POOL);
    return { words: list.words.map((w) => ({ word: w.word, rung: w.rung })), old: old.map((w) => ({ word: w.word, rung: w.rung })) };
  },
  // A finished Write it round is paid once a day: not again within
  // WRITE_REST_MS of the last one that was paid (a round that paid nothing
  // does not start the wait again). Nothing in it is judged, so without
  // the rest it would be tickets for scribbling.
  async pay(tx, playerId, settled, config) {
    if (config.mode !== "write") return null;
    if (!settled.finished) return 0;
    const lately = await finishedSince(tx, playerId, "spelling-hive", "write", new Date(Date.now() - WRITE_REST_MS));
    return (await anyPaid(tx, playerId, lately)) ? 0 : WRITE_PAY;
  },
  // Each word asked moves on its ladder (Review's are the words from
  // before). A list whose last word this play took to the top is full: its
  // bonus is paid now, once for that list, and the Full Hive badge can be
  // won. Honey only: a word is at the top by being typed right from
  // hearing, which the server judged. Wax decides nothing.
  async after(tx, playerId, settled, config) {
    const pool = config.mode === "review" ? await oldWordsOf(tx, playerId, TOP_RUNG, REVIEW_POOL) : ((await listOf(tx, playerId))?.words ?? []);
    const stood: Record<string, number> = Object.fromEntries(pool.map((w) => [w.word, w.rung]));
    const now = climbed(stood, settled.answers, config.mode);
    // Only the words this play asked, and only those still there to ask.
    const asked = settled.answers.filter((a) => a.fact in stood);
    await setRungs(tx, playerId, Object.fromEntries(asked.map((a) => [a.fact, now[a.fact]])), sealedBy(now, asked));
    const raised = asked.filter((a) => stood[a.fact] < TOP_RUNG && now[a.fact] >= TOP_RUNG).map((a) => a.fact);
    const filled = await fillLists(tx, playerId, raised, TOP_RUNG);
    return { facts: { hives: await listsFilled(tx, playerId) }, lines: Array.from({ length: filled }, () => ({ reason: "hive" as const, amount: FULL_HIVE_BONUS })) };
  },
};

const KEY = /^[0-9a-f]{32}$/;

export async function handleSpelling(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const [what, key, ...rest] = pathSegments(req);
  const db = rawDb();
  if (what === undefined) {
    // A player's own list, for their cabinet. Not behind the PIN: it is
    // what the game asks, and the player's device must have it.
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const arcade = await arcadeOf(req, db);
    const id = queryParams(req).get("player");
    if (!isUuid(id) || !(await findPlayer(db, arcade, id))) throw new HttpError(404, "no such player");
    const list = await listOf(db, id);
    return sendJson(res, 200, { list: list ? toList(list) : null, review: await oldWordsOf(db, id, TOP_RUNG, REVIEW_POOL) } satisfies HiveReply);
  }
  if (what !== "clip" || key === undefined || rest.length) throw new HttpError(404, "no such route");
  if (req.method !== "GET") return methodNotAllowed(res, "GET");
  const arcade = await arcadeOf(req, db);
  const audio = KEY.test(key) ? await clipOf(db, arcade, key) : null;
  if (!audio) throw new HttpError(404, "no such clip");
  // A key names its sound for good (speech.ts clipKey), and only this
  // arcade's grown-up's device may keep it.
  res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": audio.byteLength, "Cache-Control": "private, max-age=31536000, immutable" });
  res.end(Buffer.from(audio));
}
