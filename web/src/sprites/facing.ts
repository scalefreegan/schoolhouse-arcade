import { lookOf } from "../../shared/avatars.ts";

/** The characters drawn looking left. */
const LOOKS_LEFT = ["dragon"];

/** Whether a player's character is drawn looking left: where it walks or runs to the right, it is turned. */
export function looksLeft(avatar: string, colour: string | null): boolean {
  return LOOKS_LEFT.includes(lookOf(avatar, colour).character.sprite);
}
