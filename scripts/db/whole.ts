// A whole arcade at once: everything it holds, to hand to its grown-ups
// (exportArcade), and all of it gone (deleteArcade). The one module that
// reads across every table of an arcade, and the only code that deletes a
// ticket row: the ledger is never changed row by row, but an arcade's
// grown-ups may take the whole arcade away.
//
// Erasable TypeScript only, like schema.ts: `node --test` imports it as is.

import { asc, eq, inArray } from "drizzle-orm";
import type { Db } from "./players.ts";
import { rungNow } from "./spelling.ts";
import { answers, arcadeMembers, arcades, badgesEarned, levelOpens, levelStars, players, plays, prizes, rateWindows, redemptions, spellingLists, spellingProgress, spellingShares, spellingWords, ticketEvents } from "./schema.ts";

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export interface ArcadeExport {
  /** What this file is, for whoever opens it later. */
  about: string;
  exportedAt: string;
  arcade: { name: string; createdAt: string };
  /** The grown-ups by the name they typed. Never an account id or an email. */
  grownups: { name: string | null; role: string; since: string }[];
  prizes: { name: string; picture: string; cost: number; badge: string | null; addedAt: string; removedAt: string | null }[];
  players: {
    name: string;
    character: string;
    colour: string | null;
    joinedAt: string;
    retiredAt: string | null;
    tickets: number;
    stars: { game: string; level: string; stars: number; at: string }[];
    levelsOpenedByHand: { game: string; level: string; at: string }[];
    badges: { badge: string; at: string }[];
    ticketLedger: { change: number; reason: string; note: string | null; at: string }[];
    prizesHandedOver: { prize: string; cost: number; at: string }[];
    /** Spelling Hive: every list a grown-up gave them, in use (`retiredAt` null) or kept from an earlier week (`filledAt`: when every word of it, as it was then, first stood at the top), each word a core word or a trick word (`kind`), and whether the list is shared by link (the link itself is in Grown-ups, Spelling), and how far each word has been taken. The spoken clips are not here: they are made from these words. */
    spellingLists: { name: string | null; sharedByLink: boolean; startedAt: string; retiredAt: string | null; filledAt: string | null; words: { word: string; kind: string; sentence: string | null }[] }[];
    spellingWords: { word: string; rung: number; writtenByHand: boolean; at: string }[];
    plays: {
      game: string;
      level: string;
      mode: string;
      skill: string;
      score: number;
      right: number;
      wrong: number;
      bestCombo: number;
      timeMs: number;
      finished: boolean;
      stars: number;
      at: string;
      answers: { game: string; asked: string; answered: number | string | null; correct: boolean; ms: number }[];
    }[];
  }[];
}

/** Everything one arcade holds, as plain data, or null when there is no such
 *  arcade. Names and what was played: no account ids, no emails, no PIN. */
export async function exportArcade(db: Db, arcadeId: string, now: Date = new Date()): Promise<ArcadeExport | null> {
  const [arcade] = await db.select({ name: arcades.name, createdAt: arcades.createdAt }).from(arcades).where(eq(arcades.id, arcadeId));
  if (!arcade) return null;
  const grownups = await db
    .select({ name: arcadeMembers.name, role: arcadeMembers.role, createdAt: arcadeMembers.createdAt })
    .from(arcadeMembers)
    .where(eq(arcadeMembers.arcadeId, arcadeId))
    .orderBy(asc(arcadeMembers.createdAt), asc(arcadeMembers.userId));
  const shelf = await db.select().from(prizes).where(eq(prizes.arcadeId, arcadeId)).orderBy(asc(prizes.createdAt), asc(prizes.id));
  const who = await db.select().from(players).where(eq(players.arcadeId, arcadeId)).orderBy(asc(players.createdAt), asc(players.id));
  const ids = who.map((p) => p.id);
  // Only ever this arcade's players: every row below is reached through them.
  const of = async <T>(rows: () => Promise<T[]>): Promise<T[]> => (ids.length ? rows() : []);
  const allPlays = await of(() => db.select().from(plays).where(inArray(plays.playerId, ids)).orderBy(asc(plays.id)));
  const allAnswers = await of(() => db.select().from(answers).where(inArray(answers.playerId, ids)).orderBy(asc(answers.id)));
  const allStars = await of(() => db.select().from(levelStars).where(inArray(levelStars.playerId, ids)).orderBy(asc(levelStars.earnedAt)));
  const allOpens = await of(() => db.select().from(levelOpens).where(inArray(levelOpens.playerId, ids)).orderBy(asc(levelOpens.openedAt)));
  const allBadges = await of(() => db.select().from(badgesEarned).where(inArray(badgesEarned.playerId, ids)).orderBy(asc(badgesEarned.earnedAt)));
  const allTickets = await of(() => db.select().from(ticketEvents).where(inArray(ticketEvents.playerId, ids)).orderBy(asc(ticketEvents.id)));
  const allWon = await of(() => db.select().from(redemptions).where(inArray(redemptions.playerId, ids)).orderBy(asc(redemptions.id)));

  const allLists = await of(() => db.select().from(spellingLists).where(inArray(spellingLists.playerId, ids)).orderBy(asc(spellingLists.createdAt), asc(spellingLists.id)));
  const listIds = allLists.map((l) => l.id);
  const allListWords = listIds.length ? await db.select().from(spellingWords).where(inArray(spellingWords.listId, listIds)).orderBy(asc(spellingWords.position)) : [];
  const sharedIds = new Set(listIds.length ? (await db.select({ listId: spellingShares.listId }).from(spellingShares).where(inArray(spellingShares.listId, listIds))).map((r) => r.listId) : []);
  const allSpelt = await of(() => db.select({ playerId: spellingProgress.playerId, word: spellingProgress.word, rung: rungNow, sealed: spellingProgress.sealed, updatedAt: spellingProgress.updatedAt }).from(spellingProgress).where(inArray(spellingProgress.playerId, ids)).orderBy(asc(spellingProgress.word)));

  const answersOf = new Map<number, typeof allAnswers>();
  for (const a of allAnswers) answersOf.set(a.playId, [...(answersOf.get(a.playId) ?? []), a]);

  return {
    about: "Schoolhouse Arcade: everything kept for one arcade. Times are UTC.",
    exportedAt: now.toISOString(),
    arcade: { name: arcade.name, createdAt: arcade.createdAt.toISOString() },
    grownups: grownups.map((g) => ({ name: g.name, role: g.role, since: g.createdAt.toISOString() })),
    prizes: shelf.map((p) => ({ name: p.name, picture: p.icon, cost: p.cost, badge: p.badge, addedAt: p.createdAt.toISOString(), removedAt: iso(p.retiredAt) })),
    players: who.map((p) => {
      const ledger = allTickets.filter((t) => t.playerId === p.id);
      return {
        name: p.name,
        character: p.avatar,
        colour: p.colour,
        joinedAt: p.createdAt.toISOString(),
        retiredAt: iso(p.retiredAt),
        tickets: ledger.reduce((sum, t) => sum + t.delta, 0),
        stars: allStars.filter((s) => s.playerId === p.id).map((s) => ({ game: s.gameId, level: s.level, stars: s.stars, at: s.earnedAt.toISOString() })),
        levelsOpenedByHand: allOpens.filter((o) => o.playerId === p.id).map((o) => ({ game: o.gameId, level: o.level, at: o.openedAt.toISOString() })),
        badges: allBadges.filter((b) => b.playerId === p.id).map((b) => ({ badge: b.badgeId, at: b.earnedAt.toISOString() })),
        ticketLedger: ledger.map((t) => ({ change: t.delta, reason: t.reason, note: t.note, at: t.createdAt.toISOString() })),
        prizesHandedOver: allWon.filter((w) => w.playerId === p.id).map((w) => ({ prize: w.prizeName, cost: w.cost, at: w.createdAt.toISOString() })),
        spellingLists: allLists
          .filter((l) => l.playerId === p.id)
          .map((l) => ({ name: l.name, sharedByLink: sharedIds.has(l.id), startedAt: l.createdAt.toISOString(), retiredAt: iso(l.retiredAt), filledAt: iso(l.fullAt), words: allListWords.filter((w) => w.listId === l.id).map((w) => ({ word: w.word, kind: w.kind, sentence: w.sentence })) })),
        spellingWords: allSpelt.filter((w) => w.playerId === p.id).map((w) => ({ word: w.word, rung: w.rung ?? 0, writtenByHand: w.sealed, at: w.updatedAt.toISOString() })),
        plays: allPlays
          .filter((pl) => pl.playerId === p.id)
          .map((pl) => ({
            game: pl.gameId,
            level: pl.level,
            mode: pl.mode,
            skill: pl.skill,
            score: pl.score,
            right: pl.rightCount,
            wrong: pl.wrongCount,
            bestCombo: pl.bestCombo,
            timeMs: pl.timeMs,
            finished: pl.finished,
            stars: pl.stars,
            at: pl.createdAt.toISOString(),
            answers: (answersOf.get(pl.id) ?? []).map((a) => ({ game: a.gameId, asked: a.fact, answered: a.givenText ?? a.given, correct: a.correct, ms: a.ms })),
          })),
      };
    }),
  };
}

/** The key a player's round starts are counted under (web/server/plays.ts). */
export const roundStartKey = (playerId: string): string => `round-start:${playerId}`;

/** The key an arcade's spoken clips made in a day are counted under (web/server/spelling.ts). */
export const speechKey = (arcadeId: string): string => `speech:${arcadeId}`;
/** The key every arcade's new clips in a day are counted under together: the whole site's ceiling. Nobody's row: it stays when an arcade goes. */
export const SITE_SPEECH_KEY = "speech:site";

/**
 * Delete an arcade and every row of it, in one transaction: its players and
 * all that hangs off them (plays, answers, stars, opened levels, tickets,
 * badges, prizes handed over, spelling lists and how far each word was
 * taken), its shelf, its grown-ups' links, its invites, its spoken clips,
 * its PIN's lock, and what was counted for it (its players' round starts,
 * its clips made in a day). `name` must be the
 * arcade's name as it stands, read under a lock: of a rename and a delete at
 * once, the delete only goes through against the name it was shown.
 * Returns "gone" when there is no such arcade, "name" when the name is not
 * its name (nothing is deleted), else "deleted". There is no undo.
 */
export async function deleteArcade(db: Db, arcadeId: string, name: string): Promise<"deleted" | "gone" | "name"> {
  return db.transaction(async (tx) => {
    const [arcade] = await tx.select({ name: arcades.name }).from(arcades).where(eq(arcades.id, arcadeId)).for("update");
    if (!arcade) return "gone";
    if (arcade.name !== name) return "name";
    const who = await tx.select({ id: players.id }).from(players).where(eq(players.arcadeId, arcadeId));
    // rate_windows has no foreign key (its key is text): by hand.
    await tx.delete(rateWindows).where(inArray(rateWindows.key, [speechKey(arcadeId), ...who.map((p) => roundStartKey(p.id))]));
    // The players first: their rows cascade (schema.ts), and the hand-overs
    // that point at the shelf go with them, before the shelf itself.
    await tx.delete(players).where(eq(players.arcadeId, arcadeId));
    // The arcade: its prizes, grown-ups, invites, spoken clips and PIN lock cascade.
    await tx.delete(arcades).where(eq(arcades.id, arcadeId));
    return "deleted";
  });
}
