import { useEffect, useRef, useState, type FormEvent } from "react";
import { ARCADE_NAME_MAX, cleanArcadeName } from "../../shared/arcades.ts";
import type { ArcadeSummary } from "../../shared/wire.ts";
import { ApiError, choosePin, makeArcade } from "../api/client.ts";
import { GOOGLE_CLIENT_ID, supabase } from "../auth.ts";
import { startGuest } from "../guest.ts";
import { go } from "../router.ts";
import { sfx } from "../sound.ts";
import { LegalLinks } from "./Legal.tsx";
import { PinPad } from "./PinPad.tsx";

// The grown-up's door: signing in on this device, making the arcade, and
// choosing its PIN. Written for an adult, like the Grown-ups area, but in the
// arcade's own look. Children never see these once a grown-up has been
// through them: the device stays signed in.

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

// ---------- Google: its own button on our page ----------

interface GoogleId {
  initialize: (o: Record<string, unknown>) => void;
  renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
  prompt: () => void;
  cancel: () => void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

let gsi: Promise<GoogleId> | null = null;

/** Google's sign-in script, fetched only when the sign-in screen is shown. */
function loadGoogle(): Promise<GoogleId> {
  gsi ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => (window.google ? resolve(window.google.accounts.id) : reject(new Error("Google's sign-in did not load.")));
    s.onerror = () => {
      gsi = null;
      reject(new Error("Google's sign-in did not load. Check the connection and try again."));
    };
    document.head.append(s);
  });
  return gsi;
}

/** A fresh nonce, and its SHA-256 in hex: Google signs the hash into its token,
 *  Supabase hashes the raw one and compares (Supabase's Google guide). */
async function nonce(): Promise<{ raw: string; hashed: string }> {
  const raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return { raw, hashed: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("") };
}

function GoogleButton({ onError }: { onError: (why: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [id, n] = await Promise.all([loadGoogle(), nonce()]);
        if (!live || !box.current || !supabase || !GOOGLE_CLIENT_ID) return;
        id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          nonce: n.hashed,
          ux_mode: "popup",
          use_fedcm_for_prompt: true,
          // A grown-up who has signed in here before is signed in again without a tap.
          auto_select: true,
          itp_support: true,
          callback: async (r: { credential?: string }) => {
            if (!r.credential) return onError("Google did not sign you in.");
            const { error } = await supabase!.auth.signInWithIdToken({ provider: "google", token: r.credential, nonce: n.raw });
            if (error) onError(error.message);
          },
        });
        id.renderButton(box.current, { type: "standard", theme: "filled_black", size: "large", shape: "rectangular", text: "signin_with", width: Math.min(320, box.current.clientWidth || 320) });
        id.prompt();
      } catch (e) {
        if (live) onError(message(e));
      }
    })();
    return () => {
      live = false;
      window.google?.accounts.id.cancel();
    };
  }, [onError]);
  // Google draws its own button inside; the box keeps it a full tap tall.
  return <div ref={box} className="flex min-h-14 items-center justify-center" data-testid="google-button" />;
}

// ---------- Email: a code to type, or the link ----------

function EmailCode({ onError }: { onError: (why: string | null) => void }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!supabase) return;
    setBusy(true);
    onError(null);
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true, emailRedirectTo: `${window.location.origin}/` } });
    setBusy(false);
    if (error) return onError(error.message);
    setSent(true);
  };
  const verify = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!supabase) return;
    setBusy(true);
    onError(null);
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code, type: "email" });
    setBusy(false);
    if (error) onError(error.message === "Token has expired or is invalid" ? "That code is not right, or it has run out. Send a new one." : error.message);
  };

  if (!sent)
    return (
      <form className="flex flex-col gap-2" onSubmit={send}>
        <label className="block text-left">
          Your email
          <input className="field field-plain" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(ev) => setEmail(ev.target.value)} placeholder="you@example.com" />
        </label>
        <button type="submit" className="btn btn-cyan" disabled={busy || !/^\S+@\S+\.\S+$/.test(email.trim())}>
          Email me a code
        </button>
      </form>
    );
  return (
    <form className="flex flex-col gap-2" onSubmit={verify}>
      <p className="m-0 text-left">
        We sent a code to <span className="text-cyan">{email.trim()}</span>. Type it here, or tap the link in the email on this device.
      </p>
      <label className="block text-left">
        The code
        <input
          className="field field-plain tracking-[0.3em]"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(ev) => setCode(ev.target.value.replace(/[^0-9]/g, "").slice(0, 10))}
          placeholder="123456"
          autoFocus
          aria-label="The code from the email"
        />
      </label>
      <button type="submit" className="btn btn-cyan" disabled={busy || code.length < 6}>
        Sign in
      </button>
      <button type="button" className="btn btn-quiet" onClick={() => (setSent(false), setCode(""))}>
        Use another email
      </button>
    </form>
  );
}

/** Signing in a grown-up on this device: Google's button, or a code by email.
 *  `joining`: an invite is waiting (AuthGate), answered once signed in. */
export function SignIn({ joining = false }: { joining?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <main className="screen items-center justify-center">
      <div className="panel panel-cyan w-full max-w-md text-center">
        <h1 className="font-display glow m-0 text-sm text-cyan">Grown-ups: sign in</h1>
        <p className="mt-4">{joining ? "You have an invite. Sign in with your own account to join." : "Sign in once on this device. Then the children pick their character and play."}</p>
        {GOOGLE_CLIENT_ID && (
          <>
            <GoogleButton onError={setError} />
            <p className="font-display my-4 text-xs text-dim">or</p>
          </>
        )}
        <EmailCode onError={setError} />
        {/* The third way: no sign-in at all. A guest plays with nothing saved (web/src/guest.ts). */}
        {!joining && (
          <>
            <p className="font-display my-4 text-xs text-dim">or</p>
            <button
              type="button"
              className="btn w-full"
              onClick={() => {
                sfx.coin();
                startGuest();
                go("players");
              }}
            >
              Play as guest
            </button>
            <p className="mt-2 mb-0 text-dim">Nothing is saved</p>
          </>
        )}
        {error && (
          <p role="alert" className="mt-3 mb-0 text-cyan">
            {error}
          </p>
        )}
        <button type="button" className="btn btn-quiet mt-4!" onClick={() => go("home")}>
          Back
        </button>
        <LegalLinks className="mt-2" />
      </div>
    </main>
  );
}

/** A grown-up's first arcade: one name for their family or group, and their say-so. */
export function MakeArcade({ email, onMade, onSignOut }: { email: string | null; onMade: (a: ArcadeSummary) => void; onSignOut: () => void }) {
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = cleanArcadeName(name);
  const ready = clean !== null && consent;

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      onMade(await makeArcade({ name: clean, consent: true }));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  return (
    <main className="screen items-center justify-center">
      <form className="panel panel-cyan w-full max-w-xl" onSubmit={submit}>
        <h1 className="font-display glow m-0 text-sm text-cyan">Make your arcade</h1>
        {email && <p className="mt-3 mb-0 text-dim">Signed in as {email}</p>}
        <label className="mt-4 block">
          A name for your family or group
          <input className="field field-plain" value={name} maxLength={ARCADE_NAME_MAX} onChange={(ev) => setName(ev.target.value)} placeholder="The Lovelaces" />
        </label>
        <label className="mt-4 flex min-h-14 cursor-pointer items-start gap-3">
          <input type="checkbox" className="mt-1 size-6 shrink-0 accent-[var(--cyan)]" checked={consent} onChange={(ev) => setConsent(ev.target.checked)} />
          <span>I'm an adult.</span>
        </label>
        {error && (
          <p role="alert" className="mt-3 mb-0 text-cyan">
            {error}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          <button type="button" className="btn btn-quiet" onClick={onSignOut}>
            Sign out
          </button>
          <button type="submit" className="btn btn-cyan" disabled={!ready || busy}>
            Make the arcade
          </button>
        </div>
        <LegalLinks className="mt-2" />
      </form>
    </main>
  );
}

/** The arcade's first grown-up PIN, chosen by its owner just after making it. */
export function FirstPin({ onChosen }: { onChosen: () => void }) {
  const [first, setFirst] = useState<string | null>(null);
  const choose = async (typed: string): Promise<string | null> => {
    if (first === null) {
      setFirst(typed);
      return null;
    }
    setFirst(null);
    if (typed !== first) return "Those two did not match. Start again.";
    try {
      await choosePin(typed);
      onChosen();
      return null;
    } catch (e) {
      return message(e);
    }
  };
  return (
    <main className="screen">
      <PinPad
        title={first === null ? "Choose a grown-up PIN" : "Type it again"}
        hint={first === null ? "Four digits. You will need it to hand over a prize, so pick one a six-year-old will not guess." : "The same four digits, to be sure."}
        onPin={choose}
        onCancel={() => setFirst(null)}
      />
    </main>
  );
}
