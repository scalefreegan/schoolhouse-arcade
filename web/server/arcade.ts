import type { IncomingMessage } from "node:http";
import { ARCADE_HEADER } from "../shared/arcades.ts";
import { arcadesOf, homeArcade, roleIn, type MemberRole } from "../../scripts/db/arcades.ts";
import { authOn, refuseHostedWithoutAuth, requireSession } from "./auth.ts";
import type { Db } from "./db.ts";
import { HttpError, isUuid } from "./http.ts";

// Which arcade a request acts in: the one place that is decided. Every route
// asks this, and passes the answer to every function that finds a player or
// a prize or reads across players, so a request never reaches another
// arcade's rows.
//
// With sign-in on (auth.ts), it is the signed-in grown-up's arcade: the one
// the request names in the X-Arcade-Id header, if they are one of its
// grown-ups, else their first. No session is 401 signed_out; a grown-up with
// no arcade yet is 409 no_arcade (the browser offers to make one); naming an
// arcade that is not theirs is 403 not_member.
//
// With sign-in off, on the Mac at home, it is Home, the household migration
// 0006 made for the rows from before there were arcades. Hosted, sign-in
// must be on: Home is never served to the internet. Nothing is cached
// between requests: a hosted function remembers nothing anyway.

export type ArcadeResolver = (req: IncomingMessage, db: Db) => Promise<string>;

let resolver: ArcadeResolver | null = null;

/** Decide arcades another way, or null for the default (tests: two arcades). */
export function setArcadeResolver(fn: ArcadeResolver | null): void {
  resolver = fn;
}

/** The arcade id a request names, or null when it names none. */
function named(req: IncomingMessage): string | null {
  const v = req.headers[ARCADE_HEADER];
  if (v === undefined || v === "") return null;
  if (typeof v !== "string" || !isUuid(v)) throw new HttpError(403, "That is not one of your arcades.", "not_member");
  return v.toLowerCase();
}

/** The signed-in grown-up's arcade for this request, and their role in it. */
async function signedInArcade(req: IncomingMessage, db: Db): Promise<{ arcadeId: string; role: MemberRole }> {
  const { userId } = await requireSession(req);
  const want = named(req);
  if (want) {
    const role = await roleIn(db, want, userId);
    if (!role) throw new HttpError(403, "That is not one of your arcades.", "not_member");
    return { arcadeId: want, role };
  }
  const [first] = await arcadesOf(db, userId);
  if (!first) throw new HttpError(409, "Make your arcade first.", "no_arcade");
  return { arcadeId: first.id, role: first.role };
}

async function home(db: Db): Promise<string> {
  refuseHostedWithoutAuth();
  const id = await homeArcade(db);
  if (!id) throw new HttpError(503, "The arcade is not set up yet.");
  return id;
}

/** The arcade this request acts in. */
export async function arcadeOf(req: IncomingMessage, db: Db): Promise<string> {
  if (resolver) return resolver(req, db);
  if (!authOn()) return home(db);
  return (await signedInArcade(req, db)).arcadeId;
}

/**
 * Who this request's grown-up is in the arcade it acts in: their role, or
 * null with sign-in off (the Mac at home, where there are no accounts). Asked
 * only where the role matters: choosing the first PIN is the owner's.
 */
export async function roleOf(req: IncomingMessage, db: Db, arcadeId: string): Promise<MemberRole | null> {
  if (!authOn()) return null;
  const { userId } = await requireSession(req);
  return roleIn(db, arcadeId, userId);
}
