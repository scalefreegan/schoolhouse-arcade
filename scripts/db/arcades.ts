// Arcades and their grown-ups: the only code that reads or writes the
// arcades and arcade_members tables. An arcade is one account, a family or
// a group; every player and prize belongs to one, and nothing is shared or
// shown between them. `kind` predates that: every arcade made is a
// "household" (Home is one); the value stays, since rows are keyed on it.
//
// Erasable TypeScript only, like schema.ts: `node --test` imports it as is.

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "./players.ts";
import { arcadeMembers, arcades, prizes } from "./schema.ts";

export const ARCADE_KINDS = ["household", "classroom"] as const;
export type ArcadeKind = (typeof ARCADE_KINDS)[number];

export const MEMBER_ROLES = ["owner", "grownup"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export interface ArcadeRow {
  id: string;
  kind: ArcadeKind;
  name: string;
  createdAt: Date;
}

const columns = { id: arcades.id, kind: arcades.kind, name: arcades.name, createdAt: arcades.createdAt };

/** The shelf a new arcade starts with, for a grown-up to edit or remove: the
 *  three examples migration 0002 put on the first one. */
export const EXAMPLE_PRIZES: readonly { name: string; icon: string; cost: number; badge: string | null }[] = [
  { name: "A candy", icon: "candy", cost: 100, badge: null },
  { name: "An ice cream", icon: "icecream", cost: 300, badge: null },
  { name: "A new video game", icon: "gamepad", cost: 2500, badge: "arcade-ace" },
];

/** Make an arcade, with the example prizes on its shelf, and its owner when
 *  one is given. `consent`: its maker confirmed they are a parent or
 *  guardian, or their school says it is OK (only that, and when, is kept). */
export async function createArcade(db: Db, input: { kind: ArcadeKind; name: string; owner?: string; consent?: boolean }): Promise<ArcadeRow> {
  if (!ARCADE_KINDS.includes(input.kind)) throw new Error(`no such kind of arcade: ${input.kind}`);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(arcades)
      .values({ kind: input.kind, name: input.name, ...(input.consent ? { consentAt: new Date() } : {}) })
      .returning(columns);
    await tx.insert(prizes).values(EXAMPLE_PRIZES.map((p) => ({ ...p, arcadeId: row.id })));
    if (input.owner) await tx.insert(arcadeMembers).values({ arcadeId: row.id, userId: input.owner, role: "owner" });
    return row as ArcadeRow;
  });
}

export async function findArcade(db: Db, id: string): Promise<ArcadeRow | null> {
  const [row] = await db.select(columns).from(arcades).where(eq(arcades.id, id));
  return (row as ArcadeRow | undefined) ?? null;
}

/**
 * Home: the household migration 0006 made for whatever the database already
 * held (the family's arcade from before there were arcades). The oldest
 * household, so a household made later never takes its place. Null only on a
 * database that has none.
 */
export async function homeArcade(db: Db): Promise<string | null> {
  const [row] = await db.select({ id: arcades.id }).from(arcades).where(eq(arcades.kind, "household")).orderBy(asc(arcades.createdAt), asc(arcades.id)).limit(1);
  return row?.id ?? null;
}

/** The arcades a grown-up belongs to, oldest first, with their role in each
 *  and whether its PIN has been chosen. */
export async function arcadesOf(db: Db, userId: string): Promise<(ArcadeRow & { role: MemberRole; pinSet: boolean })[]> {
  const rows = await db
    .select({ ...columns, role: arcadeMembers.role, pinSet: sql<boolean>`${arcades.pinHash} is not null` })
    .from(arcadeMembers)
    .innerJoin(arcades, eq(arcades.id, arcadeMembers.arcadeId))
    .where(eq(arcadeMembers.userId, userId))
    .orderBy(asc(arcades.createdAt), asc(arcades.id));
  return rows as (ArcadeRow & { role: MemberRole; pinSet: boolean })[];
}

/** A grown-up's role in one arcade, or null when they are not one of its grown-ups. */
export async function roleIn(db: Db, arcadeId: string, userId: string): Promise<MemberRole | null> {
  const [row] = await db
    .select({ role: arcadeMembers.role })
    .from(arcadeMembers)
    .where(and(eq(arcadeMembers.arcadeId, arcadeId), eq(arcadeMembers.userId, userId)));
  return (row?.role as MemberRole | undefined) ?? null;
}

/** Add a grown-up to an arcade. Adding one already there changes nothing. */
export async function addMember(db: Db, arcadeId: string, userId: string, role: MemberRole): Promise<void> {
  if (!MEMBER_ROLES.includes(role)) throw new Error(`no such role: ${role}`);
  await db.insert(arcadeMembers).values({ arcadeId, userId, role }).onConflictDoNothing();
}

/** The PIN's stored hash, or null when none has been chosen (or there is no such arcade). */
export async function pinHashOf(db: Db, arcadeId: string): Promise<string | null> {
  const [row] = await db.select({ hash: arcades.pinHash }).from(arcades).where(eq(arcades.id, arcadeId));
  return row?.hash ?? null;
}

/** Store the first PIN's hash. False, changing nothing, when the arcade has one
 *  already: of two first PINs at once, one wins. */
export async function addPinHash(db: Db, arcadeId: string, hash: string): Promise<boolean> {
  const rows = await db.update(arcades).set({ pinHash: hash }).where(and(eq(arcades.id, arcadeId), isNull(arcades.pinHash))).returning({ id: arcades.id });
  return rows.length > 0;
}

export async function setPinHash(db: Db, arcadeId: string, hash: string): Promise<void> {
  await db.update(arcades).set({ pinHash: hash }).where(eq(arcades.id, arcadeId));
}
