// A roster: several players added at once by a grown-up (a class, a club, a
// big family). Names come typed or pasted, one on each line; each player is
// given a look of their own, which they or a grown-up can change after.
//
// Erasable TypeScript only: the server and `node --test` import it as is.

import { CHARACTERS, PLAYER_NAME_MAX, cleanPlayerName, lookOf } from "./avatars.ts";

/** How many players one arcade holds: room for a class and its spares. */
export const MAX_PLAYERS = 40;

export interface Roster {
  /** The names that can be players, cleaned, in the order typed. */
  names: string[];
  /** What was typed that cannot be a name (too long), as typed. */
  bad: string[];
}

/** Names from what a grown-up typed: one on each line, or with commas between. Empty lines are nothing. */
export function rosterFrom(text: string): Roster {
  const names: string[] = [];
  const bad: string[] = [];
  for (const part of text.split(/[\n\r,;]+/)) {
    const typed = part.replace(/\s+/g, " ").trim();
    if (!typed) continue;
    const name = cleanPlayerName(typed);
    if (name) names.push(name);
    else bad.push(typed);
  }
  return { names, bad };
}

export interface RosterLook {
  avatar: string;
  colour: string;
}

/**
 * A look for each of `count` new players: no two alike, and none one a
 * player already there has, while there are looks left (72 of them); after
 * that they come round again. Characters take turns, so a class is not
 * twelve green aliens: the first twelve are each a different character.
 */
export function looksFor(count: number, taken: { avatar: string; colour: string | null }[] = []): RosterLook[] {
  const key = (l: RosterLook) => `${l.avatar}/${l.colour}`;
  const used = new Set(taken.map((t) => lookOf(t.avatar, t.colour)).map((l) => `${l.character.id}/${l.colour}`));
  // Every look, colour by colour: each character's first colour, then each one's second, …
  const all: RosterLook[] = [];
  const most = Math.max(...CHARACTERS.map((c) => c.colours.length));
  for (let k = 0; k < most; k++) for (const c of CHARACTERS) if (c.colours[k] !== undefined) all.push({ avatar: c.id, colour: c.colours[k] });
  const free = all.filter((l) => !used.has(key(l)));
  const order = [...free, ...all.filter((l) => used.has(key(l)))];
  return Array.from({ length: Math.max(0, count) }, (_, i) => order[i % order.length]);
}

/** Why a roster cannot be added as it is, in words for the grown-up, or null. `have`: players already there. */
export function rosterFault(roster: Roster, have: number): string | null {
  if (roster.bad.length) return `A name is 1 to ${PLAYER_NAME_MAX} letters. Too long: ${roster.bad.join(", ")}.`;
  if (!roster.names.length) return "Type a name on each line.";
  const room = MAX_PLAYERS - have;
  if (roster.names.length > room) return room > 0 ? `The arcade holds ${MAX_PLAYERS} players: there is room for ${room} more, and this is ${roster.names.length}.` : `The arcade holds ${MAX_PLAYERS} players. Retire one to make room.`;
  return null;
}
