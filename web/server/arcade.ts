import type { IncomingMessage } from "node:http";
import { homeArcade } from "../../scripts/db/arcades.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./http.ts";

// Which arcade a request acts in: the one place that is decided. Every route
// asks this, and passes the answer to every function that finds a player or
// a prize or reads across players, so a request never reaches another
// arcade's rows.
//
// For now it is Home, the household migration 0006 made for the rows from
// before there were arcades: one arcade, as before. Grown-up sign-in
// (arc-vhp.5) replaces this with the signed-in grown-up's arcade. Nothing is
// cached between requests: a hosted function remembers nothing anyway.

export type ArcadeResolver = (req: IncomingMessage, db: Db) => Promise<string>;

let resolver: ArcadeResolver | null = null;

/** Decide arcades another way, or null for the default (tests: two arcades). */
export function setArcadeResolver(fn: ArcadeResolver | null): void {
  resolver = fn;
}

/** The arcade this request acts in. */
export async function arcadeOf(req: IncomingMessage, db: Db): Promise<string> {
  if (resolver) return resolver(req, db);
  const home = await homeArcade(db);
  if (!home) throw new HttpError(503, "The arcade is not set up yet.");
  return home;
}
