// Plays, answers, stars and hand-opened levels: the only code that reads or
// writes those tables.
// Every function says whose rows it means.
//
// Erasable TypeScript only, like schema.ts: `node --test` imports it as is.

import { and, asc, desc, eq, gt, gte, isNull, lt, or, sql } from "drizzle-orm";
import type { BadgeFacts } from "../../web/shared/badges.ts";
import type { BoardKind, PlayConfig, Settled } from "../../web/shared/play.ts";
import type { Db } from "./players.ts";
import { answers, levelOpens, levelStars, players, plays } from "./schema.ts";

/** Which high score table: a game, and one set-up of it. */
export interface BoardKey extends PlayConfig {
  gameId: string;
}

export interface BoardRow {
  playId: number;
  playerId: string;
  name: string;
  avatar: string;
  colour: string | null;
  score: number;
  timeMs: number;
  right: number;
  at: Date;
}

export interface RecordedPlay {
  playId: number;
  /** The level's stars before and after this play. */
  starsBefore: number;
  starsAfter: number;
}

/**
 * Store one settled play: the play, its answers, and the level's stars if
 * this play raised them. One transaction, so a play is never half there. A
 * round already stored for this player cannot be stored again (the unique
 * index on their round ids throws); ask playOfRound() first.
 */
export async function recordPlay(db: Db, playerId: string, key: BoardKey, s: Settled, roundId: string): Promise<RecordedPlay> {
  return db.transaction(async (tx) => {
    const [{ id: playId }] = await tx
      .insert(plays)
      .values({ playerId, gameId: key.gameId, level: key.level, mode: key.mode, skill: key.skill, score: s.score, rightCount: s.right, wrongCount: s.wrong, bestCombo: s.bestCombo, timeMs: s.timeMs, finished: s.finished, stars: s.stars, roundId })
      .returning({ id: plays.id });
    if (s.answers.length) {
      await tx.insert(answers).values(s.answers.map((a) => ({ playId, playerId, gameId: key.gameId, fact: a.fact, given: typeof a.given === "number" ? a.given : null, givenText: typeof a.given === "string" ? a.given : null, correct: a.correct, ms: a.ms })));
    }
    const mine = and(eq(levelStars.playerId, playerId), eq(levelStars.gameId, key.gameId), eq(levelStars.level, key.level));
    const [had] = await tx.select({ stars: levelStars.stars }).from(levelStars).where(mine);
    const starsBefore = had?.stars ?? 0;
    if (s.stars > starsBefore) {
      await tx
        .insert(levelStars)
        .values({ playerId, gameId: key.gameId, level: key.level, stars: s.stars })
        .onConflictDoUpdate({ target: [levelStars.playerId, levelStars.gameId, levelStars.level], set: { stars: sql`greatest(${levelStars.stars}, excluded.stars)`, earnedAt: sql`now()` } });
    }
    return { playId, starsBefore, starsAfter: Math.max(starsBefore, s.stars) };
  });
}

export interface StoredPlay extends RecordedPlay {
  key: BoardKey;
  score: number;
  right: number;
  wrong: number;
  bestCombo: number;
  timeMs: number;
  finished: boolean;
}

/**
 * The play one of a player's rounds was stored as, or null when it has not
 * been. The level's stars before it are the most an earlier play of the
 * level earned: stars come only from plays, and a player's plays are
 * recorded one at a time (lockPlayer), so a lower id is an earlier play.
 */
export async function playOfRound(db: Db, playerId: string, roundId: string): Promise<StoredPlay | null> {
  const [row] = await db
    .select({ playId: plays.id, gameId: plays.gameId, level: plays.level, mode: plays.mode, skill: plays.skill, score: plays.score, right: plays.rightCount, wrong: plays.wrongCount, bestCombo: plays.bestCombo, timeMs: plays.timeMs, finished: plays.finished, stars: plays.stars })
    .from(plays)
    .where(and(eq(plays.playerId, playerId), eq(plays.roundId, roundId)));
  if (!row) return null;
  const { gameId, level, mode, skill, stars, ...told } = row;
  const [{ starsBefore }] = await db
    .select({ starsBefore: sql<number>`coalesce(max(${plays.stars}), 0)::int` })
    .from(plays)
    .where(and(eq(plays.playerId, playerId), eq(plays.gameId, gameId), eq(plays.level, level), lt(plays.id, row.playId)));
  return { ...told, key: { gameId, level, mode, skill }, starsBefore, starsAfter: Math.max(starsBefore, stars) };
}

/** The id of the latest play stored for this player, in any game; 0 when
 *  there is none. Ids only grow, so it changes whenever a play is stored. */
export async function lastPlayOf(db: Db, playerId: string): Promise<number> {
  const [{ last }] = await db
    .select({ last: sql<number>`coalesce(max(${plays.id}), 0)::bigint` })
    .from(plays)
    .where(eq(plays.playerId, playerId));
  return Number(last);
}

/** A finished play with this set-up by one of the arcade's players. Callers join players. */
const onBoard = (arcadeId: string, key: BoardKey) => and(eq(players.arcadeId, arcadeId), eq(plays.gameId, key.gameId), eq(plays.level, key.level), eq(plays.mode, key.mode), eq(plays.skill, key.skill), eq(plays.finished, true));

/** Best first. Ties go to whoever got there first. */
const boardOrder = (kind: BoardKind) => (kind === "score" ? [desc(plays.score), asc(plays.id)] : [asc(plays.timeMs), asc(plays.id)]);

/** The top of an arcade's high score table. A player can hold several
 *  places, as on a real cabinet; a retired player keeps theirs. */
export async function board(db: Db, arcadeId: string, key: BoardKey, kind: BoardKind, limit = 10): Promise<BoardRow[]> {
  return db
    .select({ playId: plays.id, playerId: plays.playerId, name: players.name, avatar: players.avatar, colour: players.colour, score: plays.score, timeMs: plays.timeMs, right: plays.rightCount, at: plays.createdAt })
    .from(plays)
    .innerJoin(players, eq(players.id, plays.playerId))
    .where(onBoard(arcadeId, key))
    .orderBy(...boardOrder(kind))
    .limit(limit);
}

/** Where a finished play stands on its arcade's table (1 is the top). */
export async function rankOf(db: Db, arcadeId: string, key: BoardKey, kind: BoardKind, play: { playId: number; score: number; timeMs: number }): Promise<number> {
  const better =
    kind === "score"
      ? or(gt(plays.score, play.score), and(eq(plays.score, play.score), lt(plays.id, play.playId)))
      : or(lt(plays.timeMs, play.timeMs), and(eq(plays.timeMs, play.timeMs), lt(plays.id, play.playId)));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(plays).innerJoin(players, eq(players.id, plays.playerId)).where(and(onBoard(arcadeId, key), better));
  return n + 1;
}

export interface Best extends PlayConfig {
  /** The player's highest score with this set-up. */
  score: number;
  /** Their fastest time with it, in ms. */
  timeMs: number;
  plays: number;
}

/** A player's best finished play for every set-up of a game they have tried. */
export async function bestsOf(db: Db, playerId: string, gameId: string): Promise<Best[]> {
  return db
    .select({ level: plays.level, mode: plays.mode, skill: plays.skill, score: sql<number>`max(${plays.score})::int`, timeMs: sql<number>`min(${plays.timeMs})::int`, plays: sql<number>`count(*)::int` })
    .from(plays)
    .where(and(eq(plays.playerId, playerId), eq(plays.gameId, gameId), eq(plays.finished, true)))
    .groupBy(plays.level, plays.mode, plays.skill);
}

/** A player's stars per level of a game. */
export async function starsOf(db: Db, playerId: string, gameId: string): Promise<Record<string, number>> {
  const rows = await db.select({ level: levelStars.level, stars: levelStars.stars }).from(levelStars).where(and(eq(levelStars.playerId, playerId), eq(levelStars.gameId, gameId)));
  return Object.fromEntries(rows.map((r) => [r.level, r.stars]));
}

/** Every player of an arcade's stars at once: player id, then game id, then level. One query, however many players. */
export async function starsIn(db: Db, arcadeId: string): Promise<Record<string, Record<string, Record<string, number>>>> {
  const rows = await db
    .select({ playerId: levelStars.playerId, gameId: levelStars.gameId, level: levelStars.level, stars: levelStars.stars })
    .from(levelStars)
    .innerJoin(players, eq(players.id, levelStars.playerId))
    .where(and(eq(players.arcadeId, arcadeId), isNull(players.retiredAt)));
  const out: Record<string, Record<string, Record<string, number>>> = {};
  for (const r of rows) ((out[r.playerId] ??= {})[r.gameId] ??= {})[r.level] = r.stars;
  return out;
}

/** Every level a grown-up opened by hand in an arcade: player id, then game id, then the levels. One query. */
export async function opensIn(db: Db, arcadeId: string): Promise<Record<string, Record<string, string[]>>> {
  const rows = await db
    .select({ playerId: levelOpens.playerId, gameId: levelOpens.gameId, level: levelOpens.level })
    .from(levelOpens)
    .innerJoin(players, eq(players.id, levelOpens.playerId))
    .where(and(eq(players.arcadeId, arcadeId), isNull(players.retiredAt)));
  const out: Record<string, Record<string, string[]>> = {};
  for (const r of rows) ((out[r.playerId] ??= {})[r.gameId] ??= []).push(r.level);
  return out;
}

export interface RecentAnswer {
  fact: string;
  correct: boolean;
  ms: number;
}

/** A player's latest answers in a game, newest first. */
export async function recentAnswers(db: Db, playerId: string, gameId: string, limit = 1500): Promise<RecentAnswer[]> {
  return db
    .select({ fact: answers.fact, correct: answers.correct, ms: answers.ms })
    .from(answers)
    .where(and(eq(answers.playerId, playerId), eq(answers.gameId, gameId)))
    .orderBy(desc(answers.id))
    .limit(limit);
}

/** The ids of the rounds of one game and mode a player has finished since a time: for a pay that comes once a day. */
export async function finishedSince(db: Db, playerId: string, gameId: string, mode: string, since: Date): Promise<number[]> {
  const rows = await db
    .select({ id: plays.id })
    .from(plays)
    .where(and(eq(plays.playerId, playerId), eq(plays.gameId, gameId), eq(plays.mode, mode), eq(plays.finished, true), gte(plays.createdAt, since)));
  return rows.map((r) => r.id);
}

export interface LatestPlay {
  at: Date;
  answers: { fact: string; given: string | null; correct: boolean }[];
}

/**
 * Each player's newest play of one game and mode in an arcade, with its
 * answers as text, by player id: what Grown-ups shows of a spelling test.
 * One query for the whole arcade.
 */
export async function latestIn(db: Db, arcadeId: string, gameId: string, mode: string): Promise<Record<string, LatestPlay>> {
  const newest = db
    .selectDistinctOn([plays.playerId], { id: plays.id, playerId: plays.playerId, at: plays.createdAt })
    .from(plays)
    .innerJoin(players, eq(players.id, plays.playerId))
    .where(and(eq(players.arcadeId, arcadeId), isNull(players.retiredAt), eq(plays.gameId, gameId), eq(plays.mode, mode)))
    .orderBy(plays.playerId, desc(plays.id))
    .as("newest");
  const rows = await db
    .select({ playerId: newest.playerId, at: newest.at, fact: answers.fact, given: answers.givenText, correct: answers.correct })
    .from(newest)
    .innerJoin(answers, eq(answers.playId, newest.id))
    .orderBy(asc(answers.id));
  const out: Record<string, LatestPlay> = {};
  for (const r of rows) (out[r.playerId] ??= { at: r.at, answers: [] }).answers.push({ fact: r.fact, given: r.given, correct: r.correct });
  return out;
}

/** The levels of a game a grown-up has opened for a player by hand. */
export async function opensOf(db: Db, playerId: string, gameId: string): Promise<string[]> {
  const rows = await db.select({ level: levelOpens.level }).from(levelOpens).where(and(eq(levelOpens.playerId, playerId), eq(levelOpens.gameId, gameId)));
  return rows.map((r) => r.level);
}

/** Open a level for a player ahead of the star that would open it. Doing it twice changes nothing. */
export async function openLevel(db: Db, playerId: string, gameId: string, level: string): Promise<void> {
  await db.insert(levelOpens).values({ playerId, gameId, level }).onConflictDoNothing();
}

/** What a player has done across every game: what the badges ask about. */
export async function tallyOf(db: Db, playerId: string): Promise<BadgeFacts> {
  const [t] = await db
    .select({
      // A round with nothing judged in it (Spelling Hive's Write it) is not one a badge counts.
      plays: sql<number>`(count(*) filter (where ${plays.finished} and ${plays.rightCount} + ${plays.wrongCount} > 0))::int`,
      right: sql<number>`coalesce(sum(${plays.rightCount}), 0)::int`,
      bestCombo: sql<number>`coalesce(max(${plays.bestCombo}), 0)::int`,
      cleanSprints: sql<number>`(count(*) filter (where ${plays.finished} and ${plays.mode} = 'sprint' and ${plays.wrongCount} = 0))::int`,
    })
    .from(plays)
    .where(eq(plays.playerId, playerId));
  const stars: BadgeFacts["stars"] = {};
  for (const r of await db.select({ gameId: levelStars.gameId, level: levelStars.level, stars: levelStars.stars }).from(levelStars).where(eq(levelStars.playerId, playerId))) {
    (stars[r.gameId] ??= {})[r.level] = r.stars;
  }
  return { ...t, stars };
}
