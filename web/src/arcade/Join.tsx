import { useEffect, useState, type FormEvent } from "react";
import { MEMBER_NAME_MAX, cleanMemberName } from "../../shared/arcades.ts";
import type { ArcadeSummary, InvitePeek } from "../../shared/wire.ts";
import { ApiError, joinArcade, peekInvite } from "../api/client.ts";

// Joining a family's arcade from an invite link, once signed in with the
// joiner's own account. Written for an adult, like the rest of the door.

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

export function Join({ token, email, onJoined, onDone }: { token: string; email: string | null; onJoined: (a: ArcadeSummary) => void; onDone: () => void }) {
  const [peek, setPeek] = useState<InvitePeek | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = cleanMemberName(name);

  useEffect(() => {
    let live = true;
    peekInvite(token).then(
      (p) => live && setPeek(p),
      (e) => live && setGone(message(e)),
    );
    return () => {
      live = false;
    };
  }, [token]);

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!clean || !consent) return;
    setBusy(true);
    setError(null);
    try {
      onJoined(await joinArcade({ token, name: clean, consent: true }));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  if (gone)
    return (
      <main className="screen items-center justify-center">
        <div role="alert" className="panel panel-cyan w-full max-w-xl">
          <h1 className="font-display glow m-0 text-sm text-cyan">Invite</h1>
          <p className="mt-4">{gone}</p>
          <button type="button" className="btn btn-quiet mt-2" onClick={onDone}>
            Go on
          </button>
        </div>
      </main>
    );
  if (!peek)
    return (
      <main className="screen items-center justify-center">
        <p className="font-display blink text-sm text-dim">Loading</p>
      </main>
    );
  return (
    <main className="screen items-center justify-center">
      <form className="panel panel-cyan w-full max-w-xl" onSubmit={submit}>
        <h1 className="font-display glow m-0 text-sm text-cyan">Join {peek.arcade}</h1>
        {email && <p className="mt-3 mb-0 text-dim">Signed in as {email}</p>}
        <p className="mt-3 mb-0">You will see its players and prizes. Ask for its grown-up PIN to hand over prizes.</p>
        <label className="mt-4 block">
          What should they call you?
          <input className="field field-plain" value={name} maxLength={MEMBER_NAME_MAX} onChange={(ev) => setName(ev.target.value)} placeholder="Dad" />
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
          <button type="button" className="btn btn-quiet" onClick={onDone}>
            Not now
          </button>
          <button type="submit" className="btn btn-cyan" disabled={!clean || !consent || busy}>
            Join
          </button>
        </div>
      </form>
    </main>
  );
}
