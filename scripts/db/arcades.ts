// Arcades and their grown-ups: the only code that reads or writes the
// arcades, arcade_members and arcade_invites tables. An arcade is one account, a family or
// a group; every player and prize belongs to one, and nothing is shared or
// shown between them. `kind` predates that: every arcade made is a
// "household" (Home is one); the value stays, since rows are keyed on it.
//
// Erasable TypeScript only, like schema.ts: `node --test` imports it as is.

import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import type { Db } from "./players.ts";
import { arcadeInvites, arcadeMembers, arcades, prizes } from "./schema.ts";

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
 *  one is given. `consent`: its maker ticked "I'm an adult." (only that,
 *  and when, is kept). */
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
 * Hold an arcade for the rest of the caller's transaction: of two changes
 * that take this first, the second waits for the first to commit. For a
 * change that reads across the arcade and then writes (a spelling list's
 * clips, scripts/db/spelling.ts). False when there is no such arcade.
 */
export async function lockArcade(tx: Db, arcadeId: string): Promise<boolean> {
  const [row] = await tx.select({ id: arcades.id }).from(arcades).where(eq(arcades.id, arcadeId)).for("update");
  return !!row;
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

// ---------- Grown-ups and invites ----------

export interface MemberRow {
  userId: string;
  role: MemberRole;
  name: string | null;
  createdAt: Date;
}

/** An arcade's grown-ups, its owner first, then by when they joined. */
export async function membersOf(db: Db, arcadeId: string): Promise<MemberRow[]> {
  const rows = await db
    .select({ userId: arcadeMembers.userId, role: arcadeMembers.role, name: arcadeMembers.name, createdAt: arcadeMembers.createdAt })
    .from(arcadeMembers)
    .where(eq(arcadeMembers.arcadeId, arcadeId))
    .orderBy(sql`${arcadeMembers.role} = 'owner' desc`, asc(arcadeMembers.createdAt), asc(arcadeMembers.userId));
  return rows as MemberRow[];
}

/** Take a grown-up out of an arcade. Never its owner: false, changing nothing,
 *  when they are the owner or not one of its grown-ups. */
export async function removeMember(db: Db, arcadeId: string, userId: string): Promise<boolean> {
  const rows = await db
    .delete(arcadeMembers)
    .where(and(eq(arcadeMembers.arcadeId, arcadeId), eq(arcadeMembers.userId, userId), eq(arcadeMembers.role, "grownup")))
    .returning({ userId: arcadeMembers.userId });
  return rows.length > 0;
}

/** A grown-up names themself (cleanMemberName has tidied it): only their own
 *  row, in this arcade. False when they are not one of its grown-ups. */
export async function setMemberName(db: Db, arcadeId: string, userId: string, name: string): Promise<boolean> {
  const rows = await db
    .update(arcadeMembers)
    .set({ name })
    .where(and(eq(arcadeMembers.arcadeId, arcadeId), eq(arcadeMembers.userId, userId)))
    .returning({ userId: arcadeMembers.userId });
  return rows.length > 0;
}

/** The owner hands the arcade to another of its grown-ups, and stays as a
 *  grown-up. One transaction: there is never no owner, nor two (the
 *  arcade_members_one_owner index). False, changing nothing, when `from` is
 *  not its owner or `to` is not one of its other grown-ups. */
export async function handOverArcade(db: Db, arcadeId: string, from: string, to: string): Promise<boolean> {
  if (from === to) return false;
  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({ role: arcadeMembers.role })
      .from(arcadeMembers)
      .where(and(eq(arcadeMembers.arcadeId, arcadeId), eq(arcadeMembers.userId, to)))
      .for("update");
    if (target?.role !== "grownup") return false;
    const demoted = await tx
      .update(arcadeMembers)
      .set({ role: "grownup" })
      .where(and(eq(arcadeMembers.arcadeId, arcadeId), eq(arcadeMembers.userId, from), eq(arcadeMembers.role, "owner")))
      .returning({ userId: arcadeMembers.userId });
    if (!demoted.length) return false;
    await tx.update(arcadeMembers).set({ role: "owner" }).where(and(eq(arcadeMembers.arcadeId, arcadeId), eq(arcadeMembers.userId, to)));
    return true;
  });
}

export interface InviteRow {
  id: string;
  createdAt: Date;
  expiresAt: Date;
}

const isOpen = (now: Date) => and(isNull(arcadeInvites.usedAt), isNull(arcadeInvites.cancelledAt), gt(arcadeInvites.expiresAt, now));

/** An arcade's open invites (not used, not cancelled, in date), oldest first. */
export async function openInvites(db: Db, arcadeId: string, now: Date = new Date()): Promise<InviteRow[]> {
  return db
    .select({ id: arcadeInvites.id, createdAt: arcadeInvites.createdAt, expiresAt: arcadeInvites.expiresAt })
    .from(arcadeInvites)
    .where(and(eq(arcadeInvites.arcadeId, arcadeId), isOpen(now)))
    .orderBy(asc(arcadeInvites.createdAt), asc(arcadeInvites.id));
}

/** Keep an invite: only the hash of its token. */
export async function addInvite(db: Db, input: { arcadeId: string; tokenHash: string; createdBy: string; expiresAt: Date }): Promise<InviteRow> {
  const [row] = await db
    .insert(arcadeInvites)
    .values(input)
    .returning({ id: arcadeInvites.id, createdAt: arcadeInvites.createdAt, expiresAt: arcadeInvites.expiresAt });
  return row;
}

/** Cancel one of an arcade's open invites. False when it is not that arcade's, or not open. */
export async function cancelInvite(db: Db, arcadeId: string, inviteId: string, now: Date = new Date()): Promise<boolean> {
  const rows = await db
    .update(arcadeInvites)
    .set({ cancelledAt: now })
    .where(and(eq(arcadeInvites.id, inviteId), eq(arcadeInvites.arcadeId, arcadeId), isOpen(now)))
    .returning({ id: arcadeInvites.id });
  return rows.length > 0;
}

/** The arcade an open invite is for, by its token's hash, or null. */
export async function inviteFor(db: Db, tokenHash: string, now: Date = new Date()): Promise<{ arcadeId: string; name: string; expiresAt: Date } | null> {
  const [row] = await db
    .select({ arcadeId: arcadeInvites.arcadeId, name: arcades.name, expiresAt: arcadeInvites.expiresAt })
    .from(arcadeInvites)
    .innerJoin(arcades, eq(arcades.id, arcadeInvites.arcadeId))
    .where(and(eq(arcadeInvites.tokenHash, tokenHash), isOpen(now)));
  return row ?? null;
}

export type JoinResult = { joined: string } | { already: string } | { refused: "gone" | "full" };

/**
 * Use an invite: its arcade gains this grown-up and the invite is spent, in
 * one transaction. Only the invite's own arcade, only while it is open, and
 * only once: of two at once, one wins. A grown-up already in the arcade
 * leaves the invite unspent.
 */
export async function acceptInvite(db: Db, input: { tokenHash: string; userId: string; name: string; maxMembers: number }, now: Date = new Date()): Promise<JoinResult> {
  return db.transaction(async (tx) => {
    const [invite] = await tx
      .select({ id: arcadeInvites.id, arcadeId: arcadeInvites.arcadeId })
      .from(arcadeInvites)
      .where(and(eq(arcadeInvites.tokenHash, input.tokenHash), isOpen(now)))
      .for("update");
    if (!invite) return { refused: "gone" } as const;
    const [member] = await tx
      .select({ role: arcadeMembers.role })
      .from(arcadeMembers)
      .where(and(eq(arcadeMembers.arcadeId, invite.arcadeId), eq(arcadeMembers.userId, input.userId)));
    if (member) return { already: invite.arcadeId };
    // The arcade's row, locked: two joining at once cannot both pass the count.
    await tx.select({ id: arcades.id }).from(arcades).where(eq(arcades.id, invite.arcadeId)).for("update");
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(arcadeMembers).where(eq(arcadeMembers.arcadeId, invite.arcadeId));
    if (n >= input.maxMembers) return { refused: "full" } as const;
    await tx.update(arcadeInvites).set({ usedAt: now, usedBy: input.userId }).where(eq(arcadeInvites.id, invite.id));
    await tx.insert(arcadeMembers).values({ arcadeId: invite.arcadeId, userId: input.userId, role: "grownup", name: input.name, consentAt: now });
    return { joined: invite.arcadeId };
  });
}

/** Give an arcade a new name (already tidied by cleanArcadeName). */
export async function renameArcade(db: Db, arcadeId: string, name: string): Promise<ArcadeRow | null> {
  const [row] = await db.update(arcades).set({ name }).where(eq(arcades.id, arcadeId)).returning(columns);
  return (row as ArcadeRow | undefined) ?? null;
}
