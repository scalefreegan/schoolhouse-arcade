import type { BadgeFacts } from "../shared/badges.ts";
import type { PlayConfig, Settled } from "../shared/play.ts";
import type { TicketLine } from "../shared/tickets.ts";
import type { Db } from "./db.ts";

/**
 * What a game adds to the arcade's handling of a play (web/server/plays.ts),
 * when its questions are not the arcade's own or a play moves something of
 * the game's. Spelling Hive is the one that does (web/server/spelling.ts).
 */
export interface PlayExtra {
  /** What the play is judged against (GameRules.settle's `given`), read for the player before it is judged. */
  given(db: Db, playerId: string): Promise<unknown>;
  /**
   * What the play's round is paid, when that is not the rules' own to say
   * (a pay that comes once a day needs the player's other plays); null for
   * the rules' pay(). Inside the play's transaction, with the lock held,
   * before the play is stored: it sees the plays before this one.
   */
  pay?(tx: Db, playerId: string, settled: Settled, config: PlayConfig): Promise<number | null>;
  /**
   * Inside the play's transaction, after it is stored and before its badges
   * and tickets are worked out, with the player's lock held: all or nothing
   * with the play. What it returns is added to them.
   */
  after(tx: Db, playerId: string, settled: Settled, config: PlayConfig): Promise<PlayAfter | void>;
}

/** What a game's own part of a play adds to the arcade's. */
export interface PlayAfter {
  /** Facts for the badges that only the game can say (a spelling list filled). */
  facts?: Partial<BadgeFacts>;
  /** Ticket lines of the game's own, written to the ledger with the play's. */
  lines?: TicketLine[];
}
