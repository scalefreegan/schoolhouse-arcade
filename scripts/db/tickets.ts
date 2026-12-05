// Tickets: the only code that reads or writes the ticket ledger. A balance
// is the sum of a player's rows; rows are only ever added.
//
// Erasable TypeScript only, like schema.ts: `node --test` imports it as is.

import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import type { TicketLine, TicketReason } from "../../web/shared/tickets.ts";
import type { Db } from "./players.ts";
import { players, ticketEvents } from "./schema.ts";

export interface TicketEntry {
  /** Positive is earned, negative is spent or taken away. */
  delta: number;
  reason: TicketReason;
  playId?: number;
  redemptionId?: number;
  note?: string;
}

/** How many tickets a player has. */
export async function balanceOf(db: Db, playerId: string): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`coalesce(sum(${ticketEvents.delta}), 0)::int` }).from(ticketEvents).where(eq(ticketEvents.playerId, playerId));
  return n;
}

/** Every balance in an arcade, by player id (a player with no rows is absent). */
export async function balances(db: Db, arcadeId: string): Promise<Record<string, number>> {
  const rows = await db
    .select({ playerId: ticketEvents.playerId, n: sql<number>`sum(${ticketEvents.delta})::int` })
    .from(ticketEvents)
    .innerJoin(players, eq(players.id, ticketEvents.playerId))
    .where(eq(players.arcadeId, arcadeId))
    .groupBy(ticketEvents.playerId);
  return Object.fromEntries(rows.map((r) => [r.playerId, r.n]));
}

/** Write rows to a player's ledger. A row worth nothing is not written. */
export async function addTickets(db: Db, playerId: string, entries: TicketEntry[]): Promise<void> {
  const rows = entries.filter((e) => e.delta !== 0).map((e) => ({ playerId, delta: e.delta, reason: e.reason, playId: e.playId ?? null, redemptionId: e.redemptionId ?? null, note: e.note ?? null }));
  if (rows.length) await db.insert(ticketEvents).values(rows);
}

/** What one of a player's plays paid, line by line, in the order it was paid. */
/** Whether any of these plays of a player was paid for its round (a `play` row worth something). */
export async function anyPaid(db: Db, playerId: string, playIds: number[]): Promise<boolean> {
  if (!playIds.length) return false;
  const [row] = await db
    .select({ id: ticketEvents.id })
    .from(ticketEvents)
    .where(and(eq(ticketEvents.playerId, playerId), eq(ticketEvents.reason, "play"), inArray(ticketEvents.playId, playIds), gt(ticketEvents.delta, 0)))
    .limit(1);
  return !!row;
}

export async function linesOf(db: Db, playerId: string, playId: number): Promise<TicketLine[]> {
  const rows = await db
    .select({ reason: ticketEvents.reason, amount: ticketEvents.delta, note: ticketEvents.note })
    .from(ticketEvents)
    .where(and(eq(ticketEvents.playerId, playerId), eq(ticketEvents.playId, playId)))
    .orderBy(asc(ticketEvents.id));
  return rows.map(({ reason, amount, note }) => ({ reason: reason as TicketReason, amount, ...(reason === "badge" && note ? { badge: note } : {}) }));
}

export interface LedgerRow {
  id: number;
  playerId: string;
  name: string;
  delta: number;
  reason: string;
  note: string | null;
  at: Date;
}

/** The latest ledger rows across an arcade's players, newest first: what a grown-up reads. */
export async function recentLedger(db: Db, arcadeId: string, limit = 40): Promise<LedgerRow[]> {
  return db
    .select({ id: ticketEvents.id, playerId: ticketEvents.playerId, name: players.name, delta: ticketEvents.delta, reason: ticketEvents.reason, note: ticketEvents.note, at: ticketEvents.createdAt })
    .from(ticketEvents)
    .innerJoin(players, eq(players.id, ticketEvents.playerId))
    .where(eq(players.arcadeId, arcadeId))
    .orderBy(desc(ticketEvents.id))
    .limit(limit);
}
