import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { PIN_RE } from "../shared/prizes.ts";
import type { ErrorCode } from "../shared/wire.ts";
import { addPinHash, pinHashOf, setPinHash } from "../../scripts/db/arcades.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./http.ts";

// The grown-up PIN: four digits between a six-year-old and anything that
// costs real money. Each arcade has its own, kept on its row (arcades.pin_hash).
// It is stored only as a salted scrypt hash, sent on every
// request that needs it (the X-Grownup-Pin header) and checked here every
// time; the browser is never told "you are a grown-up now".
//
// Four digits is ten thousand guesses, so the guard below matters more than
// the hash: after a few wrong tries in a row nobody can try at all for a
// minute, in that arcade. It keeps a child out; it is not a safe. The wrong
// tries are counted in this process's memory, which a hosted function does not
// keep between requests: moving them to the database is arc-vhp.6.

export const PIN_HEADER = "x-grownup-pin";

/** Wrong tries in a row before the lock, and how long it lasts. */
export const MAX_TRIES = 5;
export const LOCK_MS = 60_000;

const guards = new Map<string, { fails: number; lockedUntil: number }>();

function guardOf(arcadeId: string): { fails: number; lockedUntil: number } {
  let g = guards.get(arcadeId);
  if (!g) guards.set(arcadeId, (g = { fails: 0, lockedUntil: 0 }));
  return g;
}

/** Forget the wrong tries: one arcade's, or every arcade's (tests). */
export function resetPinGuard(arcadeId?: string): void {
  if (arcadeId === undefined) guards.clear();
  else guards.delete(arcadeId);
}

/** The hash to store for a PIN someone typed. Anything but four digits is refused. */
function hashPin(pin: unknown): string {
  if (typeof pin !== "string" || !PIN_RE.test(pin)) throw new HttpError(400, "A PIN is four digits.");
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${scryptSync(pin, salt, 32).toString("hex")}`;
}

function matches(pin: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "hex");
  return timingSafeEqual(scryptSync(pin, Buffer.from(salt, "hex"), want.length), want);
}

export async function pinIsSet(db: Db, arcadeId: string): Promise<boolean> {
  return (await pinHashOf(db, arcadeId)) !== null;
}

const refuse = (status: number, message: string, code: ErrorCode) => new HttpError(status, message, code);

/** Who may choose an arcade's first PIN, there being no old one to ask for. */
export type FirstPinBy =
  /** Sign-in off (the Mac at home): whoever is at the Mac itself (origin.ts atThisMac). */
  | { signIn: false; atMac: boolean }
  /** Sign-in on: the arcade's owner, signed in. */
  | { signIn: true; owner: boolean };

/** Whether this request may choose the first PIN. */
export function mayChooseFirst(by: FirstPinBy): boolean {
  return by.signIn ? by.owner : by.atMac;
}

/**
 * Choose the first PIN. There is no old one to ask for, so who is asking
 * stands in for it (FirstPinBy). A PIN that appeared in the meantime stays;
 * it is never replaced from here.
 */
export async function setFirstPin(db: Db, arcadeId: string, by: FirstPinBy, pin: unknown): Promise<void> {
  if (!mayChooseFirst(by)) throw by.signIn ? refuse(403, "The arcade's owner chooses its first PIN.", "pin_owner") : refuse(403, "A grown-up chooses the PIN on the Mac.", "pin_at_mac");
  if (!(await addPinHash(db, arcadeId, hashPin(pin)))) throw refuse(409, "There is a PIN already.", "pin_taken");
  resetPinGuard(arcadeId);
}

/** Change the PIN. The caller has already checked the old one. */
export async function changePin(db: Db, arcadeId: string, pin: unknown): Promise<void> {
  await setPinHash(db, arcadeId, hashPin(pin));
  resetPinGuard(arcadeId);
}

/**
 * Let the request through only if it carries the grown-up PIN. Throws 401
 * (no PIN chosen yet, or the wrong one) or 429 (locked after too many wrong
 * tries). `now` is the clock, for the tests.
 */
export async function requirePin(db: Db, arcadeId: string, req: IncomingMessage, now: number = Date.now()): Promise<void> {
  const stored = await pinHashOf(db, arcadeId);
  const guard = guardOf(arcadeId);
  if (stored === null) throw refuse(401, "There is no grown-up PIN yet.", "pin_unset");
  if (now < guard.lockedUntil) throw refuse(429, `Too many wrong tries. Wait ${Math.ceil((guard.lockedUntil - now) / 1000)} seconds.`, "pin_locked");
  const sent = req.headers[PIN_HEADER];
  if (typeof sent === "string" && PIN_RE.test(sent) && matches(sent, stored)) {
    guard.fails = 0;
    return;
  }
  // A request with no PIN at all is a question ("is one needed?"), not a guess.
  if (sent !== undefined && ++guard.fails >= MAX_TRIES) {
    guard.fails = 0;
    guard.lockedUntil = now + LOCK_MS;
    throw refuse(429, `Too many wrong tries. Wait ${LOCK_MS / 1000} seconds.`, "pin_locked");
  }
  throw refuse(401, "That is not the grown-up PIN.", "pin_wrong");
}
