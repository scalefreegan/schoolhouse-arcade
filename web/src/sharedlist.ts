import { SHARE_TOKEN_RE } from "../shared/wire.ts";

// A shared spelling list's link (#/list/<token>) opened on this device. The
// token is taken out of the address before anything reads it and kept here
// while the grown-up signs in and types the PIN; Grown-ups, Spelling then
// offers the list (arcade/SpellingLists.tsx). It is only a way to read a
// list of words: nothing of an account or a child.

const KEY = "arcade.sharedList";
const KEEP_MS = 24 * 3600 * 1000;

/** Take a shared list out of the address into the device's keeping, and go to Grown-ups. */
export function takeSharedListFromAddress(): void {
  const m = /^#\/list\/([A-Za-z0-9_-]+)\/?$/.exec(window.location.hash);
  if (!m) return;
  if (SHARE_TOKEN_RE.test(m[1])) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ token: m[1], at: Date.now() }));
    } catch {
      /* private browsing: the link can be pasted in Grown-ups, Spelling */
    }
  }
  window.history.replaceState(null, "", window.location.pathname + window.location.search + "#/grownups");
}

/** The shared list waiting on this device, or null. */
export function pendingSharedList(): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const { token, at } = JSON.parse(raw) as { token?: unknown; at?: unknown };
    if (typeof token === "string" && SHARE_TOKEN_RE.test(token) && typeof at === "number" && Date.now() - at < KEEP_MS) return token;
    localStorage.removeItem(KEY);
  } catch {
    /* none */
  }
  return null;
}

export function forgetSharedList(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
}
