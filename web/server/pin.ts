import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { PIN_RE } from "../shared/prizes.ts";
import type { ErrorCode } from "../shared/wire.ts";
import { addPinHash, lockArcade, pinHashOf, setPinHash } from "../../scripts/db/arcades.ts";
import { clearPinGuard, countWrongPin, pinLockedUntil } from "../../scripts/db/limits.ts";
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
// tries are counted in the database (scripts/db/limits.ts), not in memory:
// a hosted function forgets everything between requests, and two requests
// may reach two instances of it.

export const PIN_HEADER = "x-grownup-pin";

/** Wrong tries in a row before the lock, and how long it lasts. */
export const MAX_TRIES = 5;
export const LOCK_MS = 60_000;

/** Forget an arcade's wrong tries and any lock (a new PIN; tests). */
export async function resetPinGuard(db: Db, arcadeId: string): Promise<void> {
  await clearPinGuard(db, arcadeId);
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
  await clearPinGuard(db, arcadeId);
}

/** Change the PIN. The caller has already checked the old one. */
export async function changePin(db: Db, arcadeId: string, pin: unknown): Promise<void> {
  await setPinHash(db, arcadeId, hashPin(pin));
  await clearPinGuard(db, arcadeId);
}

/**
 * Let the request through only if it carries the grown-up PIN. Throws 401
 * (no PIN chosen yet, or the wrong one) or 429 (locked after too many wrong
 * tries). `now` is the clock, for the tests.
 *
 * One try at a time in an arcade: its row is held from reading the lock to
 * counting the try, so guesses sent all at once are judged in turn and the
 * sixth finds the lock the fifth made. Read first and counted after, with
 * nothing held, every guess of a burst would find no lock.
 *
 * The slow part, hashing what was sent, is done before the row is held: a
 * queue for the row holds database connections, which every arcade shares.
 * What the hash said is told to nobody until the lock has been read.
 */
export async function requirePin(db: Db, arcadeId: string, req: IncomingMessage, now: number = Date.now()): Promise<void> {
  const sent = req.headers[PIN_HEADER];
  const stored = await pinHashOf(db, arcadeId);
  if (stored === null) throw refuse(401, "There is no grown-up PIN yet.", "pin_unset");
  // Locked already: no need to hash, or to wait for the row, to say so.
  const locked = lockedFor(await pinLockedUntil(db, arcadeId), now);
  if (locked) throw locked;
  const right = isRight(sent, stored);
  // The refusal is handed out of the transaction and thrown after it: thrown
  // inside, it would undo the count it is about.
  const refused = await db.transaction((tx) => judgePin(tx, arcadeId, sent, { stored, right }, now));
  if (refused) throw refused;
}

const isRight = (sent: string | string[] | undefined, stored: string): boolean => typeof sent === "string" && PIN_RE.test(sent) && matches(sent, stored);

const lockedFor = (until: Date | null, now: number): HttpError | null => (until && now < until.getTime() ? refuse(429, `Too many wrong tries. Wait ${Math.ceil((until.getTime() - now) / 1000)} seconds.`, "pin_locked") : null);

/** Judge one try with the arcade held (requirePin): null to let it in, or why
 *  not. `checked`: the hash it was compared with, and whether it matched. */
async function judgePin(tx: Db, arcadeId: string, sent: string | string[] | undefined, checked: { stored: string; right: boolean }, now: number): Promise<HttpError | null> {
  await lockArcade(tx, arcadeId);
  const stored = await pinHashOf(tx, arcadeId);
  if (stored === null) return refuse(401, "There is no grown-up PIN yet.", "pin_unset");
  const locked = lockedFor(await pinLockedUntil(tx, arcadeId), now);
  if (locked) return locked;
  // The PIN was changed since it was compared: compare again with the new one.
  if (stored === checked.stored ? checked.right : isRight(sent, stored)) {
    // The right PIN ends a run of wrong ones.
    await clearPinGuard(tx, arcadeId);
    return null;
  }
  // A request with no PIN at all is a question ("is one needed?"), not a guess.
  if (sent !== undefined && (await countWrongPin(tx, arcadeId, MAX_TRIES, new Date(now + LOCK_MS)))) {
    return refuse(429, `Too many wrong tries. Wait ${LOCK_MS / 1000} seconds.`, "pin_locked");
  }
  return refuse(401, "That is not the grown-up PIN.", "pin_wrong");
}
