// Guest play: anyone may play any live cabinet without signing in, and
// nothing is sent to the server or kept. The browser judges the round with
// the game's own settle(), and what the results screen shows is worked out
// here, from the answers alone: no tickets, no badges, no high scores. Stars
// open the next level for this visit only.
//
// Pure, and run by Node as is: explicit .ts imports, erasable syntax only.

import { openLevels, type AnswerInput, type GameRules, type PlayConfig } from "./play.ts";
import type { PlayReply } from "./wire.ts";

/** The id a guest plays under. Never sent anywhere: a guest sends nothing. */
export const GUEST_ID = "guest";

/** The name a guest has when they give none. */
export const GUEST_NAME = "GUEST";

// The wall. While a guest plays, the one fetch to the server (web/src/api/client.ts)
// asks here first and is refused: a guest's play cannot reach the server by
// any way into it.
let up = false;

export class GuestWallError extends Error {}

export function setGuestWall(next: boolean): void {
  up = next;
}

export function guestWallUp(): boolean {
  return up;
}

/** Throws while a guest plays. Called before every request to the server. */
export function refuseIfGuest(path: string): void {
  if (up) throw new GuestWallError(`A guest's play is not sent to the arcade (${path}).`);
}

/** Which levels a guest may start: as for a new player, plus any a star opened this visit. */
export function guestOpen(rules: Pick<GameRules, "levels">, stars: Record<string, number>): string[] {
  return openLevels(rules.levels, stars);
}

/**
 * A guest's round as the results screen shows it, from the game's own rules,
 * and the guest's stars for that game after it. Throws (RuleError) for a
 * round the rules refuse, as the server would.
 */
export function guestReply(rules: GameRules, config: PlayConfig, answers: AnswerInput[], stars: Record<string, number>): { reply: PlayReply; stars: Record<string, number> } {
  const settled = rules.settle(config, answers);
  const starsBefore = stars[config.level] ?? 0;
  const starsAfter = Math.max(starsBefore, settled.stars);
  const after = { ...stars, ...(starsAfter > 0 ? { [config.level]: starsAfter } : {}) };
  const openBefore = guestOpen(rules, stars);
  const reply: PlayReply = {
    playId: 0,
    score: settled.score,
    right: settled.right,
    wrong: settled.wrong,
    bestCombo: settled.bestCombo,
    timeMs: settled.timeMs,
    finished: settled.finished,
    starsBefore,
    starsAfter,
    opened: guestOpen(rules, after).find((id) => !openBefore.includes(id)) ?? null,
    personalBest: false,
    rank: null,
    board: { kind: null, rows: [] },
    tickets: { lines: [], total: 0, balance: 0 },
    badges: [],
  };
  return { reply, stars: after };
}
