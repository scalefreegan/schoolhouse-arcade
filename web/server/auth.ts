import type { IncomingMessage } from "node:http";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { hosted } from "./db.ts";
import { HttpError } from "./http.ts";

// Who is signed in: a grown-up's Supabase session, checked on every request
// that needs it. The browser signs in with Supabase (Google's button on our
// page, or a code sent by email) and sends the access token it holds as
// `Authorization: Bearer <token>`; here it is verified against the project's
// public signing keys (its JWKS), its issuer and its audience. Nothing about
// the grown-up is stored but their user id (arcade_members); the email in
// the token is read for display only.
//
// Sign-in is on when the server knows the Supabase project's URL:
// VITE_ARCADE_SUPABASE_URL, the one value the browser build uses too. Named
// for this arcade on purpose: a plain SUPABASE_URL left in a shell by another
// project must never switch the family's Mac to sign-in. The dev server reads
// it from the checkout's .env.local (web/vite.config.ts). Off, on the Mac at
// home, there are no accounts and every request acts in Home (arcade.ts);
// hosted, sign-in must be on, and a deploy without it refuses.
//
// The key set is fetched once per process and kept: keys, not anything about
// a request, so a function instance that keeps it between requests holds
// nothing that could be wrong for the next one.

export interface Session {
  userId: string;
  email: string | null;
}

interface Auth {
  issuer: string;
  keys: JWTVerifyGetKey;
}

let configured: Auth | null | undefined;
let cachedFor: { url: string; auth: Auth } | null = null;

/** The Supabase project's URL, if sign-in is on. */
export function supabaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = (env.VITE_ARCADE_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  return url || null;
}

/** Tests: verify against these keys and this issuer, or turn sign-in off
 *  (null). `undefined` goes back to the environment. */
export function configureAuth(auth: { url: string; keys: JWTVerifyGetKey } | null | undefined): void {
  configured = auth === undefined ? undefined : auth && { issuer: `${auth.url.replace(/\/+$/, "")}/auth/v1`, keys: auth.keys };
}

function auth(): Auth | null {
  if (configured !== undefined) return configured;
  const url = supabaseUrl();
  if (!url) return null;
  if (cachedFor?.url !== url) {
    const issuer = `${url}/auth/v1`;
    cachedFor = { url, auth: { issuer, keys: createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`)) } };
  }
  return cachedFor.auth;
}

/** Whether sign-in is on. Hosted it always must be: a deploy without it is refused by arcade.ts. */
export function authOn(): boolean {
  return auth() !== null;
}

const signedOut = (message = "Sign in again, grown-up.") => new HttpError(401, message, "signed_out");

/**
 * The grown-up signed in on this request's device, or null when it carries no
 * session. A session that is there but does not verify (expired, forged,
 * another project's) throws 401 signed_out: the browser refreshes or signs in
 * again. Only called when sign-in is on.
 */
export async function sessionOf(req: IncomingMessage): Promise<Session | null> {
  const a = auth();
  if (!a) return null;
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, a.keys, { issuer: a.issuer, audience: "authenticated" });
    if (typeof payload.sub !== "string" || !payload.sub) throw signedOut();
    return { userId: payload.sub, email: typeof payload.email === "string" ? payload.email : null };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw signedOut();
  }
}

/** The signed-in grown-up, or 401 signed_out. */
export async function requireSession(req: IncomingMessage): Promise<Session> {
  const session = await sessionOf(req);
  if (!session) throw signedOut("Sign in, grown-up.");
  return session;
}

/** Hosted without sign-in is a deploy that would serve Home to anyone: refuse it. */
export function refuseHostedWithoutAuth(): void {
  if (hosted() && !authOn()) throw new HttpError(503, "Sign-in is not set up on this copy of the arcade.");
}
