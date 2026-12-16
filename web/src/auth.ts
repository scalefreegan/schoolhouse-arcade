import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";

// The grown-up's sign-in, in the browser: a Supabase session kept on the
// device (localStorage), so a tablet signed in once stays signed in and the
// children only ever see "Who is playing?". The server checks the session's
// access token on every request (web/server/auth.ts); client.ts sends it.
//
// Sign-in is on when the build was given the project's public values
// (VITE_ARCADE_SUPABASE_URL and VITE_ARCADE_SUPABASE_KEY, from the checkout's
// .env.local or Vercel's environment). Without them, on the Mac at home, the
// arcade is one arcade with no accounts, as before.
//
// The emailed link comes back to the site with `?code=`: the PKCE flow, so
// the hash stays the router's. The code typed from the same email works on a
// device where the link would open elsewhere (an iPad's Mail opens Safari,
// whose storage is not the home-screen arcade's).

const url = import.meta.env.VITE_ARCADE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_ARCADE_SUPABASE_KEY as string | undefined;

/** Google's web client id, for its sign-in button on our page; null hides the button. */
export const GOOGLE_CLIENT_ID: string | null = (import.meta.env.VITE_ARCADE_GOOGLE_CLIENT_ID as string | undefined) || null;

/** The Supabase client, or null when sign-in is off. */
export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "arcade.auth" },
      })
    : null;

export const authOn = supabase !== null;

/** Raised (client.ts) when the server says this device's session has gone:
 *  the door (AuthGate) refreshes it, or shows the sign-in again. */
export const SIGNED_OUT_EVENT = "arcade:signed-out";

/** The access token to send, or null when signed out (or sign-in is off). */
export async function accessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Which of the grown-up's arcades this device acts in, when they have more than one. */
const ARCADE_KEY = "arcade.arcade";

export function storedArcadeId(): string | null {
  try {
    return localStorage.getItem(ARCADE_KEY);
  } catch {
    return null;
  }
}

export function storeArcadeId(id: string | null): void {
  try {
    if (id) localStorage.setItem(ARCADE_KEY, id);
    else localStorage.removeItem(ARCADE_KEY);
  } catch {
    /* private browsing: for this visit only */
  }
}

/** Raised (client.ts) when the server says the arcade this device names is not
 *  the grown-up's any more: the door (AuthGate) asks again which they have. */
export const ARCADE_GONE_EVENT = "arcade:arcade-gone";

/** Act in another of the grown-up's arcades: forget who was playing, since
 *  players belong to one arcade. */
export function switchArcade(id: string): void {
  storeArcadeId(id);
  try {
    localStorage.removeItem("arcade.player");
  } catch {
    /* nothing kept */
  }
}

// ---------- An invite, held through signing in ----------
// The link is https://<site>/#/join/<token>: the hash never reaches a server
// or a log. The token is taken out of the address at once and kept on the
// device until it is used or turned down, so it survives signing in: Google's
// popup, a code typed from the email, or the email's link, which opens the
// site again (in a new tab, on this device: the sign-in itself only finishes
// in this browser). It is kept no longer than an invite lasts.

const INVITE_KEY = "arcade.invite";
const INVITE_KEEP_MS = 7 * 24 * 3600 * 1000;

/** Take an invite out of the address (#/join/<token>) into the device's keeping. */
export function takeInviteFromAddress(): void {
  const m = /^#\/join\/([A-Za-z0-9_-]+)\/?$/.exec(window.location.hash);
  if (!m) return;
  try {
    localStorage.setItem(INVITE_KEY, JSON.stringify({ token: m[1], at: Date.now() }));
  } catch {
    /* private browsing: it cannot be kept, and the join screen says so */
  }
  window.history.replaceState(null, "", window.location.pathname + window.location.search + "#/");
}

/** The invite waiting on this device, or null. */
export function pendingInvite(): string | null {
  try {
    const raw = localStorage.getItem(INVITE_KEY);
    if (!raw) return null;
    const { token, at } = JSON.parse(raw) as { token?: unknown; at?: unknown };
    if (typeof token === "string" && typeof at === "number" && Date.now() - at < INVITE_KEEP_MS) return token;
    localStorage.removeItem(INVITE_KEY);
  } catch {
    /* none */
  }
  return null;
}

export function forgetInvite(): void {
  try {
    localStorage.removeItem(INVITE_KEY);
  } catch {
    /* nothing kept */
  }
}

/** Sign this device out: the session, which arcade, and who was playing.
 *  Only this device: supabase-js's default ("global") would end the
 *  grown-up's sessions on every device at once. */
export async function signOut(): Promise<void> {
  storeArcadeId(null);
  forgetInvite();
  try {
    localStorage.removeItem("arcade.player");
  } catch {
    /* nothing kept */
  }
  await supabase?.auth.signOut({ scope: "local" });
}

/**
 * Sign this grown-up out on every device, this one too: for a tablet that
 * was lost or given away. The others' sessions end at Supabase at once, but
 * the pass each already holds is good until it runs out (an hour at most),
 * which the screen says. Throws, with this device still signed in, when
 * Supabase could not be told.
 */
export async function signOutEverywhere(): Promise<void> {
  const { error } = (await supabase?.auth.signOut({ scope: "global" })) ?? { error: null };
  if (error) throw error;
  await signOut();
}

/** Take the emailed link's `?code=` off the address once it has been used, keeping the route. */
export function tidyAddress(): void {
  const u = new URL(window.location.href);
  if (!u.searchParams.has("code") && !u.searchParams.has("error_description")) return;
  u.searchParams.delete("code");
  u.searchParams.delete("error");
  u.searchParams.delete("error_code");
  u.searchParams.delete("error_description");
  window.history.replaceState(null, "", u.pathname + (u.search === "?" ? "" : u.search) + u.hash);
}

export type { Session };
