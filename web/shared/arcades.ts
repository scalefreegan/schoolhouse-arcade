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

// ---------- More grown-ups: invites ----------
// An arcade's owner invites another adult by a link; they sign in with their
// own account and join. The PIN stays the arcade's one PIN.

/** An invite runs out this many days after it is made. */
export const INVITE_DAYS = 7;
/** Open (unused, uncancelled, in date) invites one arcade may have at once. */
export const MAX_OPEN_INVITES = 5;
/** Grown-ups one arcade may have, its owner included. */
export const MAX_MEMBERS = 10;
/** What the other grown-ups call one who joins ("Dad"). */
export const MEMBER_NAME_MAX = 20;

/** A joiner's name with its spaces tidied, or null when empty or too long. */
export function cleanMemberName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim();
  return name.length >= 1 && [...name].length <= MEMBER_NAME_MAX ? name : null;
}

/** An invite token as the link carries it: 32 random bytes, base64url. */
export const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
