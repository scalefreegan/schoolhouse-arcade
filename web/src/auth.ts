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

/** Sign this device out: the session, which arcade, and who was playing. */
export async function signOut(): Promise<void> {
  storeArcadeId(null);
  try {
    localStorage.removeItem("arcade.player");
  } catch {
    /* nothing kept */
  }
  await supabase?.auth.signOut();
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
