// Spelling Hive's lists: the only code that reads or writes spelling_lists,
// spelling_words, spelling_progress and spelling_clips. A list is a
// player's; a player is always one found in the arcade by the caller
// (players.ts), and whatever reads across players takes the arcade id.
//
// Erasable TypeScript only, like schema.ts: `node --test` imports it as is.

import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { Db } from "./players.ts";
import { players, spellingClips, spellingLists, spellingProgress, spellingWords } from "./schema.ts";

/** A word as it is kept: its spelling, its sentence, and the clips that say them (spelling_clips.key). */
export interface WordRow {
  word: string;
  sentence: string | null;
  clip: string;
  sentenceClip: string | null;
}

/** A word of a list with how far its player has taken it. */
export interface HiveWord extends WordRow {
  rung: number;
  sealed: boolean;
}

export interface HiveList {
  id: string;
  createdAt: Date;
  words: HiveWord[];
}

const inUse = (playerId: string) => and(eq(spellingLists.playerId, playerId), isNull(spellingLists.retiredAt));

/** The lists in use of some players, with each word's place on the ladder, by player id. */
async function listsOf(db: Db, playerIds: string[]): Promise<Record<string, HiveList>> {
  if (!playerIds.length) return {};
  const rows = await db
    .select({
      playerId: spellingLists.playerId,
      id: spellingLists.id,
      createdAt: spellingLists.createdAt,
      word: spellingWords.word,
      sentence: spellingWords.sentence,
      clip: spellingWords.clip,
      sentenceClip: spellingWords.sentenceClip,
      rung: spellingProgress.rung,
      sealed: spellingProgress.sealed,
    })
    .from(spellingLists)
    .innerJoin(spellingWords, eq(spellingWords.listId, spellingLists.id))
    .leftJoin(spellingProgress, and(eq(spellingProgress.playerId, spellingLists.playerId), eq(spellingProgress.word, spellingWords.word)))
    .where(and(inArray(spellingLists.playerId, playerIds), isNull(spellingLists.retiredAt)))
    .orderBy(asc(spellingLists.playerId), asc(spellingWords.position));
  const out: Record<string, HiveList> = {};
  for (const r of rows) {
    const list = (out[r.playerId] ??= { id: r.id, createdAt: r.createdAt, words: [] });
    list.words.push({ word: r.word, sentence: r.sentence, clip: r.clip, sentenceClip: r.sentenceClip, rung: r.rung ?? 0, sealed: r.sealed ?? false });
  }
  return out;
}

/** A player's list in use, or null when a grown-up has not given them one. */
export async function listOf(db: Db, playerId: string): Promise<HiveList | null> {
  return (await listsOf(db, [playerId]))[playerId] ?? null;
}

/** Every list in use in an arcade, by player id: one query, however many players. */
export async function listsIn(db: Db, arcadeId: string): Promise<Record<string, HiveList>> {
  const who = await db.select({ id: players.id }).from(players).where(eq(players.arcadeId, arcadeId));
  return listsOf(
    db,
    who.map((p) => p.id),
  );
}

/** How a list is given: `new` starts a new week; `same` puts the list in
 *  use right in place; `new-unless-same` is for a player handed someone
 *  else's list: theirs is kept as an old one, unless it already was these
 *  words in this order (then only its sentences are put right). */
export type SaveHow = "new" | "same" | "new-unless-same";

/**
 * Give a player a list. A new week retires the list in use (and keeps it)
 * and these words are a new one. Put right in place, the list in use keeps
 * its id and its words become these. A player with no list gets a new one
 * either way. Inside the caller's transaction, which holds the player's lock.
 */
export async function saveList(tx: Db, playerId: string, words: WordRow[], how: SaveHow): Promise<string> {
  const [current] = await tx.select({ id: spellingLists.id }).from(spellingLists).where(inUse(playerId));
  let inPlace = how === "same";
  if (current && how === "new-unless-same") {
    const had = await tx.select({ word: spellingWords.word }).from(spellingWords).where(eq(spellingWords.listId, current.id)).orderBy(asc(spellingWords.position));
    inPlace = had.length === words.length && had.every((w, i) => w.word === words[i].word);
  }
  let id: string;
  if (current && inPlace) {
    id = current.id;
    await tx.delete(spellingWords).where(eq(spellingWords.listId, id));
  } else {
    if (current) await tx.update(spellingLists).set({ retiredAt: sql`now()` }).where(eq(spellingLists.id, current.id));
    [{ id }] = await tx.insert(spellingLists).values({ playerId }).returning({ id: spellingLists.id });
  }
  await tx.insert(spellingWords).values(words.map((w, position) => ({ listId: id, position, ...w })));
  return id;
}

/** Which of these clips an arcade already holds. */
export async function clipsHeld(db: Db, arcadeId: string, keys: string[]): Promise<string[]> {
  if (!keys.length) return [];
  const rows = await db
    .select({ key: spellingClips.key })
    .from(spellingClips)
    .where(and(eq(spellingClips.arcadeId, arcadeId), inArray(spellingClips.key, keys)));
  return rows.map((r) => r.key);
}

/** Keep clips for an arcade. One it already holds is left as it is. */
export async function addClips(db: Db, arcadeId: string, clips: { key: string; audio: Uint8Array }[]): Promise<void> {
  if (!clips.length) return;
  await db
    .insert(spellingClips)
    .values(clips.map((c) => ({ arcadeId, key: c.key, audio: c.audio })))
    .onConflictDoNothing();
}

/** One of an arcade's clips, or null: another arcade's key is not found here. */
export async function clipOf(db: Db, arcadeId: string, key: string): Promise<Uint8Array | null> {
  const [row] = await db
    .select({ audio: spellingClips.audio })
    .from(spellingClips)
    .where(and(eq(spellingClips.arcadeId, arcadeId), eq(spellingClips.key, key)));
  return row?.audio ?? null;
}

/**
 * Drop the clips of an arcade that none of its lists says any more (a word
 * taken out, a sentence reworded), in use or retired. Returns how many went.
 */
export async function dropUnsaidClips(db: Db, arcadeId: string): Promise<number> {
  const said = await db
    .select({ clip: spellingWords.clip, sentenceClip: spellingWords.sentenceClip })
    .from(spellingWords)
    .innerJoin(spellingLists, eq(spellingLists.id, spellingWords.listId))
    .innerJoin(players, eq(players.id, spellingLists.playerId))
    .where(eq(players.arcadeId, arcadeId));
  const keep = [...new Set(said.flatMap((w) => (w.sentenceClip ? [w.clip, w.sentenceClip] : [w.clip])))];
  const mine = eq(spellingClips.arcadeId, arcadeId);
  const gone = await db
    .delete(spellingClips)
    .where(keep.length ? and(mine, notInArray(spellingClips.key, keep)) : mine)
    .returning({ key: spellingClips.key });
  return gone.length;
}

/**
 * Move a player's words on the ladder: each to the rung given, and those
 * in `sealed` marked as written by hand (a mark once made is kept). Inside
 * the transaction of the play that moved them, which holds the player's lock.
 */
export async function setRungs(tx: Db, playerId: string, rungs: Record<string, number>, sealed: string[] = []): Promise<void> {
  const rows = Object.entries(rungs).map(([word, rung]) => ({ playerId, word, rung, sealed: sealed.includes(word) }));
  if (!rows.length) return;
  await tx
    .insert(spellingProgress)
    .values(rows)
    .onConflictDoUpdate({ target: [spellingProgress.playerId, spellingProgress.word], set: { rung: sql`excluded.rung`, sealed: sql`${spellingProgress.sealed} or excluded.sealed`, updatedAt: sql`now()` } });
}
