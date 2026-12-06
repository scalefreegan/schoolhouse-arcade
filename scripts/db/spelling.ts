// Spelling Hive's lists: the only code that reads or writes spelling_lists,
// spelling_words, spelling_progress and spelling_clips. A list is a
// player's; a player is always one found in the arcade by the caller
// (players.ts), and whatever reads across players takes the arcade id.
//
// Erasable TypeScript only, like schema.ts: `node --test` imports it as is.

import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, notInArray, sql } from "drizzle-orm";
import { LADDER, PLAIN_KIND, cleanKind, defaultListName, type WordKind } from "../../web/shared/spellinghive/list.ts";
import type { Db } from "./players.ts";
import { players, spellingClips, spellingLists, spellingProgress, spellingShares, spellingWordClips, spellingWords } from "./schema.ts";

/**
 * A word's rung as today's ladder counts it: the only way a rung is read.
 * The ladder had four rungs (copy, fill, fix, spell) until "look" came
 * between fix and spell: a row written on that ladder has its spell (3)
 * and its top (4) one higher now, so no word lost a step it had climbed.
 * Null where the word has no row (it stands at the bottom).
 */
export const rungNow = sql<number | null>`case when ${spellingProgress.ladder} < 5 and ${spellingProgress.rung} >= 3 then ${spellingProgress.rung} + 1 else ${spellingProgress.rung} end`.mapWith((v) => (v === null ? null : Number(v)));
const below = (top: number) => sql`coalesce(${rungNow}, 0) < ${top}`;

/** A word as it is kept: its spelling, its kind (core or trick: shared/spellinghive/list.ts), its sentence, and the clips that say them (spelling_clips.key). */
export interface WordRow {
  word: string;
  kind: WordKind;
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
  name: string;
  createdAt: Date;
  words: HiveWord[];
}

/** A kind as the table holds it. */
const kindOf = (kept: string): WordKind => cleanKind(kept) ?? PLAIN_KIND;

const inUse = (playerId: string) => and(eq(spellingLists.playerId, playerId), isNull(spellingLists.retiredAt));

/** The lists in use of some players, with each word's place on the ladder, by player id. */
async function listsOf(db: Db, playerIds: string[]): Promise<Record<string, HiveList>> {
  if (!playerIds.length) return {};
  const rows = await db
    .select({
      playerId: spellingLists.playerId,
      id: spellingLists.id,
      name: spellingLists.name,
      createdAt: spellingLists.createdAt,
      word: spellingWords.word,
      kind: spellingWords.kind,
      sentence: spellingWords.sentence,
      clip: spellingWords.clip,
      sentenceClip: spellingWords.sentenceClip,
      rung: rungNow,
      sealed: spellingProgress.sealed,
    })
    .from(spellingLists)
    .innerJoin(spellingWords, eq(spellingWords.listId, spellingLists.id))
    .leftJoin(spellingProgress, and(eq(spellingProgress.playerId, spellingLists.playerId), eq(spellingProgress.word, spellingWords.word)))
    .where(and(inArray(spellingLists.playerId, playerIds), isNull(spellingLists.retiredAt)))
    .orderBy(asc(spellingLists.playerId), asc(spellingWords.position));
  const out: Record<string, HiveList> = {};
  for (const r of rows) {
    const list = (out[r.playerId] ??= { id: r.id, name: r.name ?? "Spelling List", createdAt: r.createdAt, words: [] });
    list.words.push({ word: r.word, kind: kindOf(r.kind), sentence: r.sentence, clip: r.clip, sentenceClip: r.sentenceClip, rung: r.rung ?? 0, sealed: r.sealed ?? false });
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

/**
 * The words of a player's earlier lists that are below `top` on the ladder
 * and not on the list in use: what Review asks. Newest list first, each
 * word once (as its newest list has it), at most `limit`.
 */
export async function oldWordsOf(db: Db, playerId: string, top: number, limit: number): Promise<HiveWord[]> {
  const rows = await db
    .select({ word: spellingWords.word, kind: spellingWords.kind, sentence: spellingWords.sentence, clip: spellingWords.clip, sentenceClip: spellingWords.sentenceClip, rung: rungNow, sealed: spellingProgress.sealed })
    .from(spellingLists)
    .innerJoin(spellingWords, eq(spellingWords.listId, spellingLists.id))
    .leftJoin(spellingProgress, and(eq(spellingProgress.playerId, spellingLists.playerId), eq(spellingProgress.word, spellingWords.word)))
    .where(and(eq(spellingLists.playerId, playerId), isNotNull(spellingLists.retiredAt), below(top)))
    .orderBy(desc(spellingLists.createdAt), desc(spellingLists.id), asc(spellingWords.position));
  if (!rows.length) return [];
  const now = await db.select({ word: spellingWords.word }).from(spellingWords).innerJoin(spellingLists, eq(spellingLists.id, spellingWords.listId)).where(inUse(playerId));
  const seen = new Set(now.map((w) => w.word));
  const out: HiveWord[] = [];
  for (const r of rows) {
    if (seen.has(r.word)) continue;
    seen.add(r.word);
    out.push({ ...r, kind: kindOf(r.kind), rung: r.rung ?? 0, sealed: r.sealed ?? false });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Mark as full the lists of a player that these words have just filled
 * (one given already full was marked when it was saved: saveList()):
 * a list not marked before, holding one of `raised` (the words a play took
 * to `top`), with every word of it now at `top`. Returns how many: each is
 * marked once, ever, so its bonus is paid once. In use or kept from an
 * earlier week. Inside the play's transaction, after setRungs().
 */
export async function fillLists(tx: Db, playerId: string, raised: string[], top: number): Promise<number> {
  if (!raised.length) return 0;
  const open = and(eq(spellingLists.playerId, playerId), isNull(spellingLists.fullAt));
  const touched = await tx.selectDistinct({ id: spellingLists.id }).from(spellingLists).innerJoin(spellingWords, eq(spellingWords.listId, spellingLists.id)).where(and(open, inArray(spellingWords.word, raised)));
  if (!touched.length) return 0;
  const ids = touched.map((l) => l.id);
  const short = await tx
    .selectDistinct({ id: spellingWords.listId })
    .from(spellingWords)
    .leftJoin(spellingProgress, and(eq(spellingProgress.playerId, playerId), eq(spellingProgress.word, spellingWords.word)))
    .where(and(inArray(spellingWords.listId, ids), below(top)));
  const full = ids.filter((id) => !short.some((l) => l.id === id));
  if (!full.length) return 0;
  await tx
    .update(spellingLists)
    .set({ fullAt: sql`now()` })
    .where(and(open, inArray(spellingLists.id, full)));
  return full.length;
}

/** How many of a player's lists have been filled, ever. */
export async function listsFilled(db: Db, playerId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(spellingLists)
    .where(and(eq(spellingLists.playerId, playerId), isNotNull(spellingLists.fullAt)));
  return row?.n ?? 0;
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
 *
 * A list whose words all stand at `top` once saved has nothing left to
 * fill: it is marked full now (fillLists() marks, and pays, only a list a
 * play fills), so a later miss and recovery is not paid as filling it. A
 * list put right in place is the same list: a mark it has is kept.
 *
 * `name` is what the grown-up called it. With none, a new list is numbered
 * (the player's third list ever is "Spelling List 3"), and one put right in
 * place keeps the name it has, unless `numbered`: a name cleared, so the
 * list is numbered again.
 */
export async function saveList(tx: Db, playerId: string, words: WordRow[], how: SaveHow, top: number, name: string | null = null, numbered: boolean = false): Promise<string> {
  const [current] = await tx.select({ id: spellingLists.id }).from(spellingLists).where(inUse(playerId));
  /** How many lists the player has had, in use or kept. */
  const had = async () =>
    (
      await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(spellingLists)
        .where(eq(spellingLists.playerId, playerId))
    )[0]?.n ?? 0;
  let inPlace = how === "same";
  if (current && how === "new-unless-same") {
    const had = await tx.select({ word: spellingWords.word }).from(spellingWords).where(eq(spellingWords.listId, current.id)).orderBy(asc(spellingWords.position));
    inPlace = had.length === words.length && had.every((w, i) => w.word === words[i].word);
  }
  let id: string;
  if (current && inPlace) {
    id = current.id;
    await tx.delete(spellingWords).where(eq(spellingWords.listId, id));
    // The list in use is the player's newest: its number is how many they have had.
    const renamed = name ?? (numbered ? defaultListName(await had()) : null);
    if (renamed !== null) await tx.update(spellingLists).set({ name: renamed }).where(eq(spellingLists.id, id));
  } else {
    if (current) {
      // A list kept as an old one is no longer shared: its link was for the list in use, where it could be switched off.
      await tx.update(spellingLists).set({ retiredAt: sql`now()` }).where(eq(spellingLists.id, current.id));
      await tx.delete(spellingShares).where(eq(spellingShares.listId, current.id));
    }
    [{ id }] = await tx
      .insert(spellingLists)
      .values({ playerId, name: name ?? defaultListName((await had()) + 1) })
      .returning({ id: spellingLists.id });
  }
  await tx.insert(spellingWords).values(words.map((w, position) => ({ listId: id, position, ...w })));
  const [short] = await tx
    .select({ word: spellingWords.word })
    .from(spellingWords)
    .leftJoin(spellingProgress, and(eq(spellingProgress.playerId, playerId), eq(spellingProgress.word, spellingWords.word)))
    .where(and(eq(spellingWords.listId, id), below(top)))
    .limit(1);
  if (!short)
    await tx
      .update(spellingLists)
      .set({ fullAt: sql`now()` })
      .where(and(eq(spellingLists.id, id), isNull(spellingLists.fullAt)));
  return id;
}

/**
 * Which of these clips an arcade can already play: its own (a sentence, or
 * a word said for it before words were the whole site's) and the site's
 * words (spelling_word_clips).
 */
export async function clipsHeld(db: Db, arcadeId: string, keys: string[]): Promise<string[]> {
  if (!keys.length) return [];
  const own = await db
    .select({ key: spellingClips.key })
    .from(spellingClips)
    .where(and(eq(spellingClips.arcadeId, arcadeId), inArray(spellingClips.key, keys)));
  const site = await db.select({ key: spellingWordClips.key }).from(spellingWordClips).where(inArray(spellingWordClips.key, keys));
  return [...new Set([...own, ...site].map((r) => r.key))];
}

/** Keep clips for an arcade: its sentences. One it already holds is left as it is. */
export async function addClips(db: Db, arcadeId: string, clips: { key: string; audio: Uint8Array }[]): Promise<void> {
  if (!clips.length) return;
  await db
    .insert(spellingClips)
    .values(clips.map((c) => ({ arcadeId, key: c.key, audio: c.audio })))
    .onConflictDoNothing();
}

/** Keep the recordings of plain words for the whole site. One already there is left as it is. */
export async function addWordClips(db: Db, clips: { key: string; audio: Uint8Array }[]): Promise<void> {
  if (!clips.length) return;
  await db
    .insert(spellingWordClips)
    .values(clips.map((c) => ({ key: c.key, audio: c.audio })))
    .onConflictDoNothing();
}

/** A clip an arcade can play, or null: its own, or one of the site's words. Another arcade's sentence is not found here. */
export async function clipOf(db: Db, arcadeId: string, key: string): Promise<Uint8Array | null> {
  const [own] = await db
    .select({ audio: spellingClips.audio })
    .from(spellingClips)
    .where(and(eq(spellingClips.arcadeId, arcadeId), eq(spellingClips.key, key)));
  if (own) return own.audio;
  const [site] = await db.select({ audio: spellingWordClips.audio }).from(spellingWordClips).where(eq(spellingWordClips.key, key));
  return site?.audio ?? null;
}

/**
 * Drop the clips of an arcade's own that none of its lists says any more (a
 * sentence reworded or taken out), in use or retired. Returns how many
 * went. With `before`, only those made before then: a sentence a grown-up
 * has just heard, and not yet saved, is left. The site's words are never
 * dropped: a word that comes back is not recorded again. `spare`: keys
 * left alone whatever their age (what is being heard now).
 */
export async function dropUnsaidClips(db: Db, arcadeId: string, before?: Date, spare: string[] = []): Promise<number> {
  const said = await db
    .select({ clip: spellingWords.clip, sentenceClip: spellingWords.sentenceClip })
    .from(spellingWords)
    .innerJoin(spellingLists, eq(spellingLists.id, spellingWords.listId))
    .innerJoin(players, eq(players.id, spellingLists.playerId))
    .where(eq(players.arcadeId, arcadeId));
  const keep = [...new Set([...spare, ...said.flatMap((w) => (w.sentenceClip ? [w.clip, w.sentenceClip] : [w.clip]))])];
  const gone = await db
    .delete(spellingClips)
    .where(and(eq(spellingClips.arcadeId, arcadeId), keep.length ? notInArray(spellingClips.key, keep) : undefined, before ? lt(spellingClips.createdAt, before) : undefined))
    .returning({ key: spellingClips.key });
  return gone.length;
}

/**
 * Move a player's words on the ladder: each to the rung given, and those
 * in `sealed` marked as written by hand (a mark once made is kept). Inside
 * the transaction of the play that moved them, which holds the player's lock.
 */
export async function setRungs(tx: Db, playerId: string, rungs: Record<string, number>, sealed: string[] = []): Promise<void> {
  const rows = Object.entries(rungs).map(([word, rung]) => ({ playerId, word, rung, ladder: LADDER, sealed: sealed.includes(word) }));
  if (!rows.length) return;
  await tx
    .insert(spellingProgress)
    .values(rows)
    .onConflictDoUpdate({ target: [spellingProgress.playerId, spellingProgress.word], set: { rung: sql`excluded.rung`, ladder: sql`excluded.ladder`, sealed: sql`${spellingProgress.sealed} or excluded.sealed`, updatedAt: sql`now()` } });
}

/** The share tokens of some lists, by list id: only those that are shared. */
export async function sharesOf(db: Db, listIds: string[]): Promise<Record<string, string>> {
  if (!listIds.length) return {};
  const rows = await db.select({ listId: spellingShares.listId, token: spellingShares.token }).from(spellingShares).where(inArray(spellingShares.listId, listIds));
  return Object.fromEntries(rows.map((r) => [r.listId, r.token]));
}

/** Share a list under `token`, unless it is shared already: either way, the token it is shared under. */
export async function shareList(db: Db, listId: string, token: string): Promise<string> {
  await db.insert(spellingShares).values({ token, listId }).onConflictDoNothing({ target: spellingShares.listId });
  const [row] = await db.select({ token: spellingShares.token }).from(spellingShares).where(eq(spellingShares.listId, listId));
  return row.token;
}

/** Stop sharing every list of a player (one retired): their links read nothing from then on. */
export async function unshareListsOf(db: Db, playerId: string): Promise<void> {
  const lists = await db.select({ id: spellingLists.id }).from(spellingLists).where(eq(spellingLists.playerId, playerId));
  if (lists.length)
    await db.delete(spellingShares).where(
      inArray(
        spellingShares.listId,
        lists.map((l) => l.id),
      ),
    );
}

/** Stop sharing a list: its link reads nothing from then on. */
export async function unshareList(db: Db, listId: string): Promise<void> {
  await db.delete(spellingShares).where(eq(spellingShares.listId, listId));
}

/** A shared list as whoever holds its token may read it: its name and its words. And the arcade it is of, for the server alone (its sentences' clips are copied from there). */
export interface SharedList {
  name: string;
  arcadeId: string;
  words: WordRow[];
}

/**
 * The list shared under a token, or null. The one read here that crosses
 * arcades, and the token is what allows it: the list's name and words,
 * nothing of the player it is for. Never a list kept as an old one, nor a
 * retired player's: a share ends with its list's use.
 */
export async function sharedList(db: Db, token: string): Promise<SharedList | null> {
  const rows = await db
    .select({ name: spellingLists.name, arcadeId: players.arcadeId, word: spellingWords.word, kind: spellingWords.kind, sentence: spellingWords.sentence, clip: spellingWords.clip, sentenceClip: spellingWords.sentenceClip })
    .from(spellingShares)
    .innerJoin(spellingLists, eq(spellingLists.id, spellingShares.listId))
    .innerJoin(players, eq(players.id, spellingLists.playerId))
    .innerJoin(spellingWords, eq(spellingWords.listId, spellingLists.id))
    // Only a list in use, of a player still playing: those are the ones a grown-up sees, and can stop sharing.
    .where(and(eq(spellingShares.token, token), isNull(spellingLists.retiredAt), isNull(players.retiredAt)))
    .orderBy(asc(spellingWords.position));
  if (!rows.length) return null;
  return { name: rows[0].name ?? "Spelling List", arcadeId: rows[0].arcadeId, words: rows.map((r) => ({ word: r.word, kind: kindOf(r.kind), sentence: r.sentence, clip: r.clip, sentenceClip: r.sentenceClip })) };
}

/** Copy clips one arcade holds of its own (sentences) to another, by key. One the other holds already is left. Nothing is said again for a list that is shared. */
export async function copyClips(db: Db, from: string, to: string, keys: string[]): Promise<void> {
  if (!keys.length || from === to) return;
  const rows = await db
    .select({ key: spellingClips.key, audio: spellingClips.audio })
    .from(spellingClips)
    .where(and(eq(spellingClips.arcadeId, from), inArray(spellingClips.key, keys)));
  await addClips(db, to, rows);
}
