// What an arcade (one account: a family or a group) may be called, shared
// by the make-an-arcade screen and the server that checks it. A grown-up
// makes every arcade the same way; each is stored with kind "household"
// (arcades.kind, scripts/db/arcades.ts), the kind Home has.

export const ARCADE_NAME_MAX = 40;

/** A grown-up may own this many arcades; more is a stuck button, not a school. */
export const MAX_OWNED_ARCADES = 5;

/** An arcade's name with its spaces tidied, or null when it is empty or too long. */
export function cleanArcadeName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim();
  return name.length >= 1 && [...name].length <= ARCADE_NAME_MAX ? name : null;
}

/** The header naming which of a grown-up's arcades a request acts in. */
export const ARCADE_HEADER = "x-arcade-id";
