import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { ArcadeSummary, MeReply } from "../shared/wire.ts";
import { ApiError, getMe } from "./api/client.ts";
import { Attract } from "./arcade/Attract.tsx";
import { FirstPin, MakeArcade, SignIn } from "./arcade/SignIn.tsx";
import { SIGNED_OUT_EVENT, authOn, signOut, storeArcadeId, storedArcadeId, supabase, tidyAddress, type Session } from "./auth.ts";
import { useRoute } from "./router.ts";

// The door in front of the arcade when sign-in is on: a grown-up signed in on
// this device, with an arcade, whose PIN is chosen. Until then the title
// screen leads to signing in, then to making the arcade, then to its PIN.
// Past the door, the arcade is as it always was. With sign-in off (the Mac
// at home) there is no door.

type Door =
  | { at: "loading" }
  | { at: "out" }
  | { at: "error"; why: string }
  | { at: "no-arcade"; me: MeReply }
  | { at: "pin"; me: MeReply; arcade: ArcadeSummary }
  | { at: "in"; me: MeReply; arcade: ArcadeSummary };

/** Which arcade this device acts in: the one it used last, if still theirs, else the first. */
function pick(me: MeReply): ArcadeSummary | null {
  const last = storedArcadeId();
  const arcade = me.arcades.find((a) => a.id === last) ?? me.arcades[0] ?? null;
  storeArcadeId(arcade?.id ?? null);
  return arcade;
}

function doorFor(me: MeReply): Door {
  const arcade = pick(me);
  if (!arcade) return { at: "no-arcade", me };
  // Only the owner chooses the first PIN; another grown-up plays on without one.
  if (!arcade.pinSet && arcade.role === "owner") return { at: "pin", me, arcade };
  return { at: "in", me, arcade };
}

export function AuthGate({ children }: { children: (arcadeId: string | null) => ReactNode }) {
  const route = useRoute();
  const [session, setSession] = useState<Session | null | undefined>(authOn ? undefined : null);
  const [door, setDoor] = useState<Door>({ at: "loading" });

  useEffect(() => {
    if (!supabase) return;
    // getSession waits for the emailed link's ?code= to be exchanged first.
    void supabase.auth.getSession().then(({ data }) => {
      tidyAddress();
      setSession(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    const lost = () => void supabase!.auth.refreshSession().then(({ data: d }) => setSession(d.session));
    window.addEventListener(SIGNED_OUT_EVENT, lost);
    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener(SIGNED_OUT_EVENT, lost);
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      setDoor(doorFor(await getMe()));
    } catch (e) {
      if (e instanceof ApiError && e.code === "signed_out") return setDoor({ at: "out" });
      setDoor({ at: "error", why: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  // A new session (or none): ask the server who that is and where they play.
  const userId = session?.user.id ?? null;
  useEffect(() => {
    if (!authOn || session === undefined) return;
    // oxlint-disable-next-line react/set-state-in-effect
    if (!userId) setDoor({ at: "out" });
    else void refresh();
  }, [userId, session, refresh]);

  if (!authOn) return <>{children(null)}</>;
  if (door.at === "loading")
    return (
      <main className="screen items-center justify-center">
        <p className="font-display blink text-sm text-dim">Loading</p>
      </main>
    );
  if (door.at === "out") return route.name === "home" ? <Attract signedOut /> : <SignIn />;
  if (door.at === "error")
    return (
      <main className="screen items-center justify-center text-center">
        <div role="alert" className="panel panel-cyan max-w-xl">
          <p className="font-display m-0 text-sm text-cyan">No signal</p>
          <p className="mt-4">{door.why}</p>
          <button type="button" className="btn btn-quiet mt-4" onClick={() => void refresh()}>
            Try again
          </button>
        </div>
      </main>
    );
  if (door.at === "no-arcade") return <MakeArcade email={door.me.user?.email ?? null} onMade={(a) => (storeArcadeId(a.id), void refresh())} onSignOut={() => void signOut()} />;
  if (door.at === "pin") return <FirstPin onChosen={() => void refresh()} />;
  return <>{children(door.arcade.id)}</>;
}
