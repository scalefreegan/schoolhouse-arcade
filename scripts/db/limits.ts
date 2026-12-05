// Limits that must hold across every server instance, so they live in the
// database: the only code that reads or writes the pin_guards and
// rate_windows tables. A hosted function remembers nothing between
// requests, and two requests may land on two instances; a count kept in
// memory would reset whenever either happened.
//
// Erasable TypeScript only, like schema.ts: `node --test` imports it as is.

import { and, eq, lt, sql } from "drizzle-orm";
import type { Db } from "./players.ts";
import { pinGuards, rateWindows } from "./schema.ts";

/** Until when an arcade's PIN may not be tried, or null when it may. */
export async function pinLockedUntil(db: Db, arcadeId: string): Promise<Date | null> {
  const [row] = await db.select({ until: pinGuards.lockedUntil }).from(pinGuards).where(eq(pinGuards.arcadeId, arcadeId));
  return row?.until ?? null;
}

/**
 * Count one wrong PIN try for an arcade, all at once in the database (two
 * tries at the same moment both count). The `max`th wrong try in a row
 * locks the PIN until `lockUntil` and starts the count again. Returns
 * whether this try locked it.
 */
export async function countWrongPin(db: Db, arcadeId: string, max: number, lockUntil: Date): Promise<boolean> {
  const [row] = await db
    .insert(pinGuards)
    .values({ arcadeId, fails: 1, lockedUntil: null })
    .onConflictDoUpdate({ target: pinGuards.arcadeId, set: { fails: sql`${pinGuards.fails} + 1` } })
    .returning({ fails: pinGuards.fails });
  if ((row?.fails ?? 0) < max) return false;
  await db.update(pinGuards).set({ fails: 0, lockedUntil: lockUntil }).where(eq(pinGuards.arcadeId, arcadeId));
  return true;
}

/** Forget an arcade's wrong tries and any lock: the right PIN was given, or a new one chosen. */
export async function clearPinGuard(db: Db, arcadeId: string): Promise<void> {
  await db.delete(pinGuards).where(eq(pinGuards.arcadeId, arcadeId));
}

/**
 * Count one more of `key` in the window of `windowMs` that `now` falls in,
 * and return how many there have been in it, this one included. That key's
 * older windows are deleted on the way, so the table holds one row per key
 * that was busy lately. `by` counts several at once, or none (0: only ask
 * how many there have been).
 */
export async function countInWindow(db: Db, key: string, windowMs: number, now: number, by: number = 1): Promise<number> {
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  await db.delete(rateWindows).where(and(eq(rateWindows.key, key), lt(rateWindows.windowStart, windowStart)));
  const [row] = await db
    .insert(rateWindows)
    .values({ key, windowStart, count: by })
    .onConflictDoUpdate({ target: [rateWindows.key, rateWindows.windowStart], set: { count: sql`${rateWindows.count} + ${by}` } })
    .returning({ count: rateWindows.count });
  return row?.count ?? by;
}
