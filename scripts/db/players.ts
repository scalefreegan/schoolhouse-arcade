// Players: the only code that reads or writes the players table.
//
// A player belongs to one arcade, and every function here is asked for it:
// a player id from a request is untrusted, and another arcade's player is
// treated as one that does not exist. The rest of a player's rows (plays,
// tickets, badges, …) are reached only through a player found here, so
// their functions take the player id alone.
//
// Erasable TypeScript only, like schema.ts: `node --test` imports it as is.

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema.ts";
import { players } from "./schema.ts";

/** The server's pool-backed handle and the tests' PGlite one both fit. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface PlayerRow {
  id: string;
  name: string;
  avatar: string;
  colour: string | null;
  createdAt: Date;
}

const columns = { id: players.id, name: players.name, avatar: players.avatar, colour: players.colour, createdAt: players.createdAt };

const mine = (arcadeId: string, id: string) => and(eq(players.arcadeId, arcadeId), eq(players.id, id), isNull(players.retiredAt));

/** Everyone on the arcade's picker, in the order they joined. */
export async function listPlayers(db: Db, arcadeId: string): Promise<PlayerRow[]> {
  return db.select(columns).from(players).where(and(eq(players.arcadeId, arcadeId), isNull(players.retiredAt))).orderBy(asc(players.createdAt), asc(players.id));
}

/** One player on the arcade's picker, or null (unknown id, another arcade's, or retired). */
export async function findPlayer(db: Db, arcadeId: string, id: string): Promise<PlayerRow | null> {
  const [row] = await db.select(columns).from(players).where(mine(arcadeId, id));
  return row ?? null;
}

export async function createPlayer(db: Db, arcadeId: string, input: { name: string; avatar: string; colour: string | null }): Promise<PlayerRow> {
  const [row] = await db.insert(players).values({ ...input, arcadeId }).returning(columns);
  return row;
}

/**
 * Several players at once, all or none, in the order given: each joins a
 * millisecond after the one before, since the picker is in joining order.
 */
export async function createPlayers(db: Db, arcadeId: string, inputs: { name: string; avatar: string; colour: string | null }[]): Promise<PlayerRow[]> {
  if (!inputs.length) return [];
  const rows = await db
    .insert(players)
    .values(inputs.map((input, i) => ({ ...input, arcadeId, createdAt: sql`now() + ${i} * interval '1 millisecond'` })))
    .returning(columns);
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/** How many players are on the arcade's picker. */
export async function countPlayers(db: Db, arcadeId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(players).where(and(eq(players.arcadeId, arcadeId), isNull(players.retiredAt)));
  return row.n;
}

/** Change a player's name, or their character and its colour (together). Null when there is no such player. */
export async function updatePlayer(db: Db, arcadeId: string, id: string, patch: { name?: string; look?: { avatar: string; colour: string | null } }): Promise<PlayerRow | null> {
  if (patch.name === undefined && patch.look === undefined) return findPlayer(db, arcadeId, id);
  const [row] = await db
    .update(players)
    .set({ ...(patch.name === undefined ? {} : { name: patch.name }), ...(patch.look === undefined ? {} : { avatar: patch.look.avatar, colour: patch.look.colour }) })
    .where(mine(arcadeId, id))
    .returning(columns);
  return row ?? null;
}

/**
 * Hold a player's row until the transaction ends, and return it (null for an
 * unknown or retired player). Whatever reads a balance and then spends or
 * pays against it takes this first, so two such changes to one player
 * happen one after the other.
 */
export async function lockPlayer(tx: Db, arcadeId: string, id: string): Promise<PlayerRow | null> {
  const [row] = await tx.select(columns).from(players).where(mine(arcadeId, id)).for("update");
  return row ?? null;
}

/** Take a player off the picker. Their plays, tickets and high scores stay. False when there was none. */
export async function retirePlayer(db: Db, arcadeId: string, id: string): Promise<boolean> {
  const rows = await db.update(players).set({ retiredAt: sql`now()` }).where(mine(arcadeId, id)).returning({ id: players.id });
  return rows.length > 0;
}
