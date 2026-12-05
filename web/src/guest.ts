import { useSyncExternalStore } from "react";
import { setGuestWall } from "../shared/guest.ts";
import type { Player } from "../shared/wire.ts";

// Who is playing as a guest, and their stars, for this visit only: kept in
// this page's memory and nowhere else, so a reload forgets them. While a
// guest plays, the wall (shared/guest.ts) refuses every request to the server.

export interface Guest {
  /** Their character and name, once picked. */
  player: Player | null;
  /** Stars per level, per game id, won this visit. */
  stars: Record<string, Record<string, number>>;
  /** Spelling Hive: how far up its ladder each of the sample words has been taken this visit. */
  rungs: Record<string, number>;
  /** And which of them they have written by hand at the top. */
  sealed: string[];
}

let current: Guest | null = null;
const listeners = new Set<() => void>();

function set(next: Guest | null): void {
  current = next;
  setGuestWall(next !== null);
  for (const l of listeners) l();
}

/** Play as a guest: nothing is sent, nothing kept. */
export function startGuest(): void {
  set({ player: null, stars: {}, rungs: {}, sealed: [] });
}

/** Back to the title screen; the guest is forgotten. */
export function endGuest(): void {
  set(null);
}

export function setGuestPlayer(player: Player): void {
  if (current) set({ ...current, player });
}

export function setGuestStars(gameId: string, stars: Record<string, number>): void {
  if (current) set({ ...current, stars: { ...current.stars, [gameId]: stars } });
}

export function setGuestHive(rungs: Record<string, number>, sealed: string[]): void {
  if (current) set({ ...current, rungs, sealed: [...new Set([...current.sealed, ...sealed])] });
}

/** Read outside React (the cabinet's own callbacks). */
export function guestNow(): Guest | null {
  return current;
}

export function useGuest(): Guest | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
