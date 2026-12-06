// The whole database schema, shared by the dev server (web/server/db.ts),
// the setup CLI and the tests. drizzle-kit diffs this file against the last
// snapshot to write the SQL under ./migrations, which is what actually
// reaches a database; this file is never executed against one.
//
// Erasable TypeScript only (no enums, namespaces or parameter properties):
// Node runs it by stripping types, so `node --test` imports it directly.
//
// A player is a row picked on the "Who is playing?" screen, and every
// personal row hangs off it. Each player and each prize belongs to one
// arcade (a family or a group); arcades never see each other. Game ids, level ids, avatar
// ids and colour ids are the ones in web/shared/, which is why they must
// never change once live.

import { sql } from "drizzle-orm";
import { bigint, bigserial, boolean, customType, index, integer, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const tz = (name: string) => timestamp(name, { withTimezone: true });

/** One account: a family or a group, with its own players,
 *  prizes, PIN and high score tables. `pin_hash` is the grown-up PIN's salted
 *  hash (web/server/pin.ts), null until the first is chosen. */
export const arcades = pgTable("arcades", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  pinHash: text("pin_hash"),
  /** When the grown-up who made it ticked "I'm an adult." Null for Home (made by migration). */
  consentAt: tz("consent_at"),
  createdAt: tz("created_at").notNull().defaultNow(),
});

/** A grown-up who may sign a device in to an arcade. `user_id` is Supabase
 *  Auth's id for them (its own schema, so no foreign key); our tables never
 *  hold their email. `role` is `owner` or `grownup`. */
export const arcadeMembers = pgTable(
  "arcade_members",
  {
    arcadeId: uuid("arcade_id")
      .notNull()
      .references(() => arcades.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    role: text("role").notNull(),
    /** What the arcade's other grown-ups call them ("Dad"), typed by them on
     *  joining, or later in Family. Null until whoever made the arcade gives
     *  one. Never an email. */
    name: text("name"),
    /** When they ticked "I'm an adult." on joining. Null for the owner (arcades.consent_at). */
    consentAt: tz("consent_at"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.arcadeId, t.userId] }),
    index("arcade_members_user").on(t.userId),
    // An arcade has one owner at most (handOverArcade swaps it in one transaction).
    uniqueIndex("arcade_members_one_owner").on(t.arcadeId).where(sql`${t.role} = 'owner'`),
  ],
);

/** An invitation for one more grown-up to join one arcade. Only the SHA-256
 *  of its token is kept: the link holds the token, and is shown to its maker
 *  once. Used once, by `used_by`; it runs out at `expires_at`; its arcade's
 *  owner may cancel it. Rows are kept after use, as a record. */
export const arcadeInvites = pgTable(
  "arcade_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    arcadeId: uuid("arcade_id")
      .notNull()
      .references(() => arcades.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
    expiresAt: tz("expires_at").notNull(),
    usedAt: tz("used_at"),
    usedBy: uuid("used_by"),
    cancelledAt: tz("cancelled_at"),
  },
  (t) => [uniqueIndex("arcade_invites_token").on(t.tokenHash), index("arcade_invites_arcade").on(t.arcadeId)],
);

/** An arcade's wrong PIN tries in a row, and until when nobody may try
 *  (web/server/pin.ts). In the database, not in memory: a hosted function
 *  forgets everything between requests. Written by scripts/db/limits.ts. */
export const pinGuards = pgTable("pin_guards", {
  arcadeId: uuid("arcade_id")
    .primaryKey()
    .references(() => arcades.id, { onDelete: "cascade" }),
  fails: integer("fails").notNull().default(0),
  lockedUntil: tz("locked_until"),
});

/** How many times one thing (`key`, e.g. a player starting rounds) happened
 *  in one window of time starting at `window_start`. Old windows are
 *  deleted as new ones are counted. Written by scripts/db/limits.ts. */
export const rateWindows = pgTable(
  "rate_windows",
  {
    key: text("key").notNull(),
    windowStart: tz("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

/** Who plays. `avatar` is a character id from web/shared/avatars.ts and
 *  `colour` one of its colours (null: the character's own look; always null
 *  for the ids from before colours, which have their own). A retired
 *  player keeps their rows (and their place on the high score tables) but
 *  leaves the picker. */
export const players = pgTable(
  "players",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    arcadeId: uuid("arcade_id")
      .notNull()
      .references(() => arcades.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    avatar: text("avatar").notNull(),
    colour: text("colour"),
    createdAt: tz("created_at").notNull().defaultNow(),
    retiredAt: tz("retired_at"),
  },
  (t) => [index("players_arcade").on(t.arcadeId)],
);

/**
 * One finished round of a game. Every number here was worked out by the
 * server from the play's answers with the game's rules (web/shared/rules.ts);
 * none came from the browser. `level`, `mode` and `skill` are the game's own
 * ids. The high score tables are queries over this table.
 * `round_id` is the id the browser gave the round, the same on every try at
 * saving it: unique per player, so a round sent twice is stored and paid
 * once. Null only on plays from before there was one.
 */
export const plays = pgTable(
  "plays",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    gameId: text("game_id").notNull(),
    level: text("level").notNull(),
    mode: text("mode").notNull(),
    skill: text("skill").notNull(),
    score: integer("score").notNull(),
    rightCount: integer("right_count").notNull(),
    wrongCount: integer("wrong_count").notNull(),
    bestCombo: integer("best_combo").notNull(),
    /** The round's time as its mode counts it, in ms. */
    timeMs: integer("time_ms").notNull(),
    /** The round ran to its end; only a finished play is ranked. */
    finished: boolean("finished").notNull(),
    /** Stars this play earned for its level (0-3). */
    stars: smallint("stars").notNull().default(0),
    roundId: uuid("round_id"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("plays_board").on(t.gameId, t.level, t.mode, t.skill, t.score), index("plays_player").on(t.playerId, t.gameId, t.createdAt), uniqueIndex("plays_round").on(t.playerId, t.roundId)],
);

/**
 * Every answer of every play: what was asked, what was answered and how
 * long it took. The raw material for which card comes next (a fact missed
 * lately is dealt more often) and for anything a grown-up wants to see.
 */
export const answers = pgTable(
  "answers",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    playId: bigint("play_id", { mode: "number" })
      .notNull()
      .references(() => plays.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    gameId: text("game_id").notNull(),
    /** In the game's notation: "7+5". */
    fact: text("fact").notNull(),
    /** A number answered (Comet Cards). Null when the card timed out, and
     *  for a game whose answers are not numbers. */
    given: integer("given"),
    /** An answer that is text, in Sound Machine: the word picked, the tiles
     *  placed ("ch-i-ck"), or the letters as cut ("ch|i|ck"). Null for a game
     *  that answers in numbers. */
    givenText: text("given_text"),
    correct: boolean("correct").notNull(),
    ms: integer("ms").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("answers_player_fact").on(t.playerId, t.gameId, t.fact, t.id)],
);

/** The most stars a player has earned on each level. Only ever goes up. */
export const levelStars = pgTable(
  "level_stars",
  {
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    gameId: text("game_id").notNull(),
    level: text("level").notNull(),
    stars: smallint("stars").notNull(),
    earnedAt: tz("earned_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.playerId, t.gameId, t.level] })],
);

/**
 * Every change to a player's tickets, as a ledger: a balance is the sum of
 * `delta`. Tickets are worth real prizes, so nothing here is ever updated or
 * deleted; a mistake is corrected with another row.
 * `reason` is a TicketReason (web/shared/tickets.ts):
 *   play    earned by a round (`play_id`)
 *   best    that round beat the player's own best
 *   star    that round won a star
 *   badge   a badge's bonus (`note` is the badge id; `play_id` the round that won it)
 *   prize   spent on a prize (`redemption_id`), negative
 *   adjust  a grown-up added or removed them by hand (`note` says why)
 */
export const ticketEvents = pgTable(
  "ticket_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    reason: text("reason").notNull(),
    playId: bigint("play_id", { mode: "number" }).references(() => plays.id, { onDelete: "set null" }),
    redemptionId: bigint("redemption_id", { mode: "number" }).references(() => redemptions.id, { onDelete: "set null" }),
    note: text("note"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("ticket_events_player").on(t.playerId, t.id)],
);

/** The badges a player holds (ids in web/shared/badges.ts). Earned once, never taken away. */
export const badgesEarned = pgTable(
  "badges_earned",
  {
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    badgeId: text("badge_id").notNull(),
    earnedAt: tz("earned_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.playerId, t.badgeId] })],
);

/**
 * What is on the Prize Counter's shelf: a real-world reward a grown-up has
 * promised. `icon` is a sprite id. `badge`, when set, must be held as well
 * as the tickets. A removed prize is retired, not deleted: the hand-overs
 * that point at it stay readable.
 */
export const prizes = pgTable(
  "prizes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    arcadeId: uuid("arcade_id")
      .notNull()
      .references(() => arcades.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    icon: text("icon").notNull(),
    cost: integer("cost").notNull(),
    badge: text("badge"),
    createdAt: tz("created_at").notNull().defaultNow(),
    retiredAt: tz("retired_at"),
  },
  (t) => [index("prizes_arcade").on(t.arcadeId)],
);

/** A prize handed over: who, what, and what it cost on the day (the prize
 *  may be repriced or renamed later). */
export const redemptions = pgTable(
  "redemptions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    prizeId: uuid("prize_id")
      .notNull()
      .references(() => prizes.id),
    prizeName: text("prize_name").notNull(),
    prizeIcon: text("prize_icon").notNull(),
    cost: integer("cost").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("redemptions_player").on(t.playerId, t.id)],
);

/** A level a grown-up opened by hand, ahead of the star that would open it. */
export const levelOpens = pgTable(
  "level_opens",
  {
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    gameId: text("game_id").notNull(),
    level: text("level").notNull(),
    openedAt: tz("opened_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.playerId, t.gameId, t.level] })],
);

/** Bytes (an mp3). */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  // pg hands back a Buffer and PGlite a Uint8Array; either is bytes.
  fromDriver: (value) => new Uint8Array(value),
});

// Spelling Hive. Row level security is turned on for these in their own migration, so that
// it does not depend on a setting of the host: no policy is given, and only
// the server's own role (the tables' owner) reads them.

/**
 * A player's spelling list for Spelling Hive: typed by a grown-up behind the
 * PIN. A player has one list in use (`retired_at` null); starting a new
 * week retires it, and it is kept (its words can be brought back for
 * review).
 */
export const spellingLists = pgTable(
  "spelling_lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    createdAt: tz("created_at").notNull().defaultNow(),
    retiredAt: tz("retired_at"),
    /** What a grown-up calls it, or "Spelling List 3" (shared/spellinghive/list.ts). Null only on a row an older server wrote. */
    name: text("name"),
    /** When a play first took its last word to the top of its ladder: the list's one bonus was paid then (web/server/spelling.ts). */
    fullAt: tz("full_at"),
  },
  (t) => [index("spelling_lists_player").on(t.playerId, t.createdAt), uniqueIndex("spelling_lists_one_in_use").on(t.playerId).where(sql`${t.retiredAt} is null`)],
).enableRLS();

/** One word of a list, in the order typed (`position`), with the sentence
 *  said with it, if any. `word` is its spelling, lower case (web/shared/spellinghive/list.ts). */
export const spellingWords = pgTable(
  "spelling_words",
  {
    listId: uuid("list_id")
      .notNull()
      .references(() => spellingLists.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
    word: text("word").notNull(),
    /** A core word or a trick word (shared/spellinghive/list.ts KINDS): which group it is shown in, and nothing else. */
    kind: text("kind").notNull().default("core"),
    sentence: text("sentence"),
    /** The clips that say the word and its sentence (spelling_clips.key, in the player's arcade). */
    clip: text("clip").notNull(),
    sentenceClip: text("sentence_clip"),
  },
  (t) => [primaryKey({ columns: [t.listId, t.word] })],
).enableRLS();

/** How far up the ladder a player has taken a word (0 copy .. 4 typed right
 *  from hearing it), and whether it has been written by hand since (`sealed`).
 *  Keyed by the word, not the list: a word that comes back keeps its place. */
export const spellingProgress = pgTable(
  "spelling_progress",
  {
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    word: text("word").notNull(),
    rung: smallint("rung").notNull().default(0),
    /**
     * How many rungs the ladder had when `rung` was written. A row from
     * before the column (and one written by code from before it) says 4:
     * read through rungNow (scripts/db/spelling.ts), never as it stands.
     */
    ladder: smallint("ladder").notNull().default(4),
    sealed: boolean("sealed").notNull().default(false),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.playerId, t.word] })],
).enableRLS();

/** A spoken clip made for an arcade's spelling lists: an mp3 of one word or
 *  one sentence. `key` is a hash of the voice and the text (web/server/speech.ts),
 *  so the same word on forty players' lists is made and kept once. The text
 *  itself is on the lists, not here. */
export const spellingClips = pgTable(
  "spelling_clips",
  {
    arcadeId: uuid("arcade_id")
      .notNull()
      .references(() => arcades.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    audio: bytea("audio").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.arcadeId, t.key] })],
).enableRLS();

/** A list a grown-up has shared: whoever has the token (in a link) may read
 *  the list's name, words and sentences, and take a copy for players of
 *  their own arcade (web/server/spelling.ts). Nothing of the player it was
 *  typed for is read through it. One a list; switched off by deleting the
 *  row; it goes with its list. The token is kept as it is: the grown-up is
 *  shown the link again whenever they ask. */
export const spellingShares = pgTable("spelling_shares", {
  token: text("token").primaryKey(),
  listId: uuid("list_id")
    .notNull()
    .unique()
    .references(() => spellingLists.id, { onDelete: "cascade" }),
  createdAt: tz("created_at").notNull().defaultNow(),
}).enableRLS();

/** The recording of one plain word (2 to 12 small letters), said once for the
 *  whole site and kept: every arcade whose list holds the word plays this
 *  one, so no word is recorded twice. `key` is spelling_clips' (a hash of
 *  the voice and the text). It is nobody's: it holds no arcade, and stays
 *  when a list drops the word or an arcade is deleted. A sentence is never
 *  here: it is its arcade's own (spelling_clips). */
export const spellingWordClips = pgTable("spelling_word_clips", {
  key: text("key").primaryKey(),
  audio: bytea("audio").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
}).enableRLS();

/** The server's own few settings, shared by every arcade: today the key round
 *  clocks are signed with when ARCADE_CLOCK_SECRET is not set (web/server/clock.ts).
 *  The PIN's hash lives on its arcade. */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
});
