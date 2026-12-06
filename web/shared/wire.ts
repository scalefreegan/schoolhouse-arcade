// Request and reply types shared by the server and the client. Types only:
// nothing here runs.

import type { FactStat } from "./deal.ts";
import type { AnswerInput, BoardKind, PlayConfig } from "./play.ts";
import type { PrizeFields } from "./prizes.ts";
import type { WordKind } from "./spellinghive/list.ts";
import type { TicketLine } from "./tickets.ts";

/** Every error reply, whatever the route. */
export interface ErrorReply {
  error: string;
  code?: string;
}

/** A player as the client sees one. */
export interface Player {
  id: string;
  name: string;
  /** A character id from shared/avatars.ts (or an old id, which has its own colour). */
  avatar: string;
  /** One of that character's colours; null is its own look. */
  colour: string | null;
}

/** GET /api/players */
export interface PlayersReply {
  players: Player[];
}

/** POST /api/players, PATCH /api/players/<id> (any field). A colour comes
 *  with its character: a new `avatar` without `colour` is its own look, and
 *  a `colour` without `avatar` is refused. */
export interface PlayerInput {
  name?: string;
  avatar?: string;
  colour?: string | null;
}

/** POST /api/grownup/players: several new players at once (shared/roster.ts),
 *  each a name and a character in one of its colours. All are added or none. */
export interface RosterRequest {
  players: PlayerInput[];
}
export interface RosterReply {
  players: Player[];
}

/** POST /api/plays: one finished round. The server scores it from the answers. */
export interface PlayRequest extends PlayConfig {
  playerId: string;
  gameId: string;
  /** This round's id (shared/roundid.ts), the same on every try at saving it:
   *  a round the server already has is answered, not stored or paid again. */
  roundId: string;
  /** The clock POST /api/plays/start gave for this round, as it came. */
  clock: string;
  answers: AnswerInput[];
}

/** POST /api/plays/start: a round is about to begin. */
export interface RoundStartRequest {
  playerId: string;
  gameId: string;
  /** The round's id, made now and sent again with the play. */
  roundId: string;
}

/** The server's note of when the round began, signed: the browser keeps it
 *  for the round and sends it back with the play, untouched. */
export interface RoundStartReply {
  clock: string;
}

/** One line of a high score table. */
export interface ScoreRow {
  playId: number;
  playerId: string;
  name: string;
  avatar: string;
  colour: string | null;
  score: number;
  timeMs: number;
  right: number;
  /** ISO time the play was made. */
  at: string;
}

/** GET /api/plays/board?game=&level=&mode=&skill= */
export interface BoardReply {
  /** How the table is ranked; null for a mode that keeps none. */
  kind: BoardKind | null;
  rows: ScoreRow[];
}

/** The reply to POST /api/plays: the play as the server scored it. */
export interface PlayReply {
  playId: number;
  score: number;
  right: number;
  wrong: number;
  bestCombo: number;
  timeMs: number;
  finished: boolean;
  /** The level's stars before and after this play. */
  starsBefore: number;
  starsAfter: number;
  /** The level this play opened, if it opened one. */
  opened: string | null;
  /** This beat the player's own best with this set-up (and was not their first). */
  personalBest: boolean;
  /** Where it landed on its table (1 is the top); null when it is not ranked. */
  rank: number | null;
  board: BoardReply;
  /** What the play paid, line by line, and the player's tickets after it. */
  tickets: { lines: TicketLine[]; total: number; balance: number };
  /** Badge ids this play won (shared/badges.ts). */
  badges: string[];
}

/** A player's best with one set-up. */
export interface BestRow extends PlayConfig {
  score: number;
  timeMs: number;
  plays: number;
}

/** GET /api/plays/progress?player=&game= */
export interface ProgressReply {
  /** Stars per level id (absent means none). */
  stars: Record<string, number>;
  /** The level ids the player may start. */
  open: string[];
  bests: BestRow[];
  /** How the player has done on each fact lately; a fact never answered is absent. */
  facts: Record<string, FactStat>;
}

/** A prize on the shelf. */
export interface Prize extends PrizeFields {
  id: string;
}

/** A prize that was handed over. */
export interface WonPrize {
  id: number;
  name: string;
  icon: string;
  cost: number;
  /** ISO time. */
  at: string;
}

/** GET /api/counter?player=: the Prize Counter as one player sees it. */
export interface CounterReply {
  tickets: number;
  prizes: Prize[];
  /** The badges held: id (shared/badges.ts) and when it was won. */
  badges: { id: string; at: string }[];
  won: WonPrize[];
}

/** An error `code` the client acts on. */
export type ErrorCode =
  /** No grown-up PIN has been chosen yet. */
  | "pin_unset"
  /** The request needs the PIN and carried none, or the wrong one. */
  | "pin_wrong"
  /** Too many wrong tries: wait and try again. */
  | "pin_locked"
  /** The first PIN is chosen at the Mac, and this is another device. */
  | "pin_at_mac"
  /** A first PIN was sent, but one had just been chosen. It stays. */
  | "pin_taken"
  /** A signed-in arcade's first PIN is chosen by its owner, and this grown-up is not. */
  | "pin_owner"
  /** Sign-in is on, and this request carries no grown-up's session (or an expired one). */
  | "signed_out"
  /** The grown-up signed in has no arcade yet: make one. */
  | "no_arcade"
  /** The request named an arcade this grown-up is not one of the grown-ups of. */
  | "not_member"
  /** Only the arcade's owner may do this (its grown-ups and invites). */
  | "owner_only"
  /** The invite has been used, cancelled or has run out, or never was. */
  | "invite_gone"
  /** Too many of something in a short time (rounds started): wait a little. */
  | "slow_down";

/** GET /api/grownup/pin */
export interface PinState {
  set: boolean;
  /** This device may choose the PIN: there is none yet, and it is the Mac
   *  itself (no sign-in) or the arcade's owner is signed in. */
  mayChoose: boolean;
}

/** One arcade a signed-in grown-up belongs to. */
export interface ArcadeSummary {
  id: string;
  kind: "household" | "classroom";
  name: string;
  role: "owner" | "grownup";
  /** Its grown-up PIN has been chosen. */
  pinSet: boolean;
}

/** GET /api/me: who is signed in on this device, and their arcades. */
export interface MeReply {
  /** Sign-in is on for this server. Off (the Mac at home): one arcade, no accounts, `user` null. */
  auth: boolean;
  /** The signed-in grown-up. The email is read from the session for display; it is never stored. */
  user: { id: string; email: string | null } | null;
  arcades: ArcadeSummary[];
}

/** POST /api/me/arcades: a new arcade, owned by the grown-up signed in. */
export interface MakeArcadeRequest {
  name: string;
  /** Required: "I'm an adult." */
  consent: true;
}

/** One level of one game, for one player, as a grown-up sees it. */
export interface LevelState {
  gameId: string;
  game: string;
  level: string;
  title: string;
  stars: number;
  open: boolean;
}

export interface GrownupPlayer extends Player {
  tickets: number;
  levels: LevelState[];
}

export interface LedgerLine {
  id: number;
  playerId: string;
  name: string;
  delta: number;
  /** A TicketReason (shared/tickets.ts). */
  reason: string;
  note: string | null;
  at: string;
}

/** GET /api/grownup (needs the PIN): everything the grown-up area shows. */
export interface GrownupReply {
  players: GrownupPlayer[];
  prizes: Prize[];
  /** The latest hand-overs to anyone. */
  handed: (WonPrize & { playerId: string; player: string })[];
  /** The latest ticket changes of any kind. */
  ledger: LedgerLine[];
}

/** A word of a spelling list as the screens get it (Spelling Hive). */
export interface SpellingWord {
  word: string;
  /** A core word or a trick word: which group it is shown in. */
  kind: WordKind;
  sentence: string | null;
  /** The clips that say them: `clipUrl()`. */
  clip: string;
  sentenceClip: string | null;
  /** How far up the ladder the player has taken it (shared/spellinghive/list.ts RUNGS; TOP_RUNG is typed right from hearing it). */
  rung: number;
  /** Written by hand since. */
  sealed: boolean;
}
export interface SpellingList {
  /** What a grown-up called it, or "Spelling List 3". */
  name: string;
  startedAt: string;
  words: SpellingWord[];
}

/** GET /api/spelling?player=: the player's list in use, or null when a grown-up has not given them one. */
export interface HiveReply {
  list: SpellingList | null;
  /** For Review: the words of earlier lists not yet at the top of their ladders (and not on the list in use), newest list first. */
  review: SpellingList["words"];
}

/** Where one of the arcade's spoken clips is fetched from. */
export const clipUrl = (key: string): string => `/api/spelling/clip/${key}`;

/** GET and PUT /api/grownup/spelling (needs the PIN): each player's list in use, by player id. */
/** A player's newest Test, word by word: what was typed for each word asked. */
export interface SpellingTest {
  at: string;
  words: Record<string, { made: string; correct: boolean }>;
}
export interface GrownupSpellingReply {
  lists: Record<string, SpellingList>;
  /** By player id, for those whose list in use is shared: the token of its link (`shareLink()`). */
  shares: Record<string, string>;
  /** By player id, for those who have taken one. */
  tests: Record<string, SpellingTest>;
  /** This server can make speech. Without it a list cannot be saved. */
  voice: boolean;
}
/** POST /api/grownup/spelling/say (needs the PIN): have a word said, and its sentence, before its list is saved. */
export interface HearSpellingRequest {
  word: string;
  sentence?: string | null;
}
/** The clips that say them: `clipUrl()`. */
export interface HearSpellingReply {
  clip: string;
  sentenceClip: string | null;
}
/** A shared list's address in the app: opened signed in, it offers the list in Grown-ups, under Spelling. */
export const shareLink = (origin: string, token: string): string => `${origin}/#/list/${token}`;
/** What a share token looks like (the server makes them; never looked up otherwise). */
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
/** A share token from what a grown-up pasted: the whole link, or the token alone. Null if neither. */
export function shareTokenFrom(pasted: string): string | null {
  const last = pasted.trim().replace(/\/+$/, "").split("/").pop() ?? "";
  return SHARE_TOKEN_RE.test(last) ? last : null;
}
/** POST /api/grownup/spelling/share (needs the PIN): share the player's list in use by link (`on`), or stop. */
export interface ShareSpellingRequest {
  playerId: string;
  on: boolean;
}
/** POST /api/grownup/spelling/shared { token } (needs the PIN): a list someone shared, to look at before taking a copy. */
export interface SharedSpellingReply {
  name: string;
  words: { word: string; kind: WordKind; sentence: string | null }[];
}
/** POST /api/grownup/spelling/import (needs the PIN): a copy of a shared list for each of these players, as a new list (theirs is kept as an old one). */
export interface ImportSpellingRequest {
  token: string;
  playerIds: string[];
}
/** PUT /api/grownup/spelling (needs the PIN): the same list for each of these players. The first is the one whose list was typed; for the others their own list is kept as an old one. */
export interface SaveSpellingRequest {
  playerIds: string[];
  words: { word: string; kind?: WordKind; sentence?: string | null }[];
  /** Start a new week: the list in use is kept as an old one. Otherwise it is put right in place. */
  fresh: boolean;
  /** What to call it. Not sent (or null): a new list is numbered ("Spelling List 3"), one put right in place keeps its name. Empty: numbered, either way. */
  name?: string | null;
}

/** POST /api/grownup/redeem (needs the PIN) */
export interface RedeemRequest {
  playerId: string;
  prizeId: string;
}
export interface RedeemReply {
  /** The player's tickets afterwards. */
  tickets: number;
  won: WonPrize;
}

/** POST /api/grownup/tickets (needs the PIN) */
export interface AdjustRequest {
  playerId: string;
  /** Tickets to add (positive) or take away (negative). */
  delta: number;
  note?: string;
}

/** POST /api/grownup/levels (needs the PIN) */
export interface OpenLevelRequest {
  playerId: string;
  gameId: string;
  level: string;
}

// ---------- More grown-ups (web/server/members.ts, me.ts) ----------

/** One of an arcade's grown-ups, as its owner sees them. Never an email. */
export interface MemberSummary {
  userId: string;
  role: "owner" | "grownup";
  /** What they asked to be called; null until they give one. */
  name: string | null;
  /** The grown-up asking. */
  you: boolean;
  since: string;
}

/** An invite not yet used, cancelled or run out. Its token is not kept. */
export interface InviteSummary {
  id: string;
  createdAt: string;
  expiresAt: string;
}

/** GET /api/members: the arcade's grown-ups and its open invites (owner, with the PIN). */
export interface MembersReply {
  members: MemberSummary[];
  invites: InviteSummary[];
}

/** POST /api/members/invites: a new invite, and its token, shown this once. */
export interface MadeInvite extends InviteSummary {
  token: string;
}

/** POST /api/me/invite: which arcade an invite is for, before joining. */
export interface InvitePeek {
  arcade: string;
  expiresAt: string;
}

/** POST /api/me/join: join the invite's arcade. */
export interface JoinRequest {
  token: string;
  /** What the other grown-ups will call them ("Dad"). */
  name: string;
  /** Required: "I'm an adult." */
  consent: true;
}
