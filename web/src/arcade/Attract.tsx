import { useEffect, useState, type ReactNode } from "react";
import { CHARACTERS } from "../../shared/avatars.ts";
import { useSigned, type Signed } from "../signed.ts";
import { startGuest } from "../guest.ts";
import { go } from "../router.ts";
import { sfx } from "../sound.ts";
import { AvatarSprite } from "../sprites/Sprite.tsx";
import { useArcade } from "../state.tsx";

/**
 * The title screen, as a cabinet shows it between games: the marquee, the
 * cast hopping along the floor line, and one thing to do. Any key or a tap
 * anywhere starts. `signedOut`: sign-in is on and no grown-up has signed this
 * device in yet (AuthGate), so start leads to signing in.
 */
export function Attract({ signedOut = false }: { signedOut?: boolean }) {
  return signedOut ? (
    <Title to="signin" signedOut>
      <GuestDoor />
    </Title>
  ) : (
    <PlayerTitle />
  );
}

/** Signed out: play without signing in, with nothing saved (web/src/guest.ts).
 *  Taps and keys here do not start (which leads to signing in). */
function GuestDoor() {
  return (
    <div data-no-start className="mt-8 flex flex-col items-center gap-2" onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="btn btn-cyan"
        onClick={() => {
          sfx.coin();
          startGuest();
          go("players");
        }}
      >
        Play as guest
      </button>
      <p className="m-0 text-dim">Nothing is saved</p>
    </div>
  );
}

function PlayerTitle() {
  const { player } = useArcade();
  const signed = useSigned();
  // A tablet that already knows its player goes straight to the floor.
  return <Title to={player ? "lobby" : "players"}>{signed && signed.arcades.length > 1 && <ArcadePicker signed={signed} />}</Title>;
}

/** Which of the grown-up's arcades this device plays in, when they have more
 *  than one: its name, and a tap to choose another. Taps here do not start. */
function ArcadePicker({ signed }: { signed: Signed }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-no-start className="mt-6 flex w-full flex-col items-center gap-2" onPointerDown={(e) => e.stopPropagation()}>
      {open ? (
        <div className="panel panel-cyan flex w-full max-w-sm flex-col gap-2">
          {signed.arcades.map((a) => (
            <button key={a.id} type="button" className={a.id === signed.arcade.id ? "btn btn-cyan" : "btn btn-quiet"} aria-pressed={a.id === signed.arcade.id} onClick={() => (a.id === signed.arcade.id ? setOpen(false) : signed.switchTo(a.id))}>
              {a.name}
            </button>
          ))}
          <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)}>
            Back
          </button>
        </div>
      ) : (
        <button type="button" className="btn btn-quiet" onClick={() => setOpen(true)}>
          {signed.arcade.name}: switch
        </button>
      )}
    </div>
  );
}

function Title({ to, signedOut = false, children }: { to: string; signedOut?: boolean; children?: ReactNode }) {
  useEffect(() => {
    const start = () => {
      sfx.coin();
      go(to);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key === "Tab") return;
      if (e.target instanceof Element && e.target.closest("[data-no-start]")) return;
      start();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", start);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", start);
    };
  }, [to]);

  return (
    <main className="screen items-center justify-center text-center">
      <div className="starfield" />
      <h1 className="m-0">
        <span className="marquee block text-cyan text-[clamp(1.25rem,5.2vw,3rem)]" style={{ "--marquee-depth": "var(--cyan-depth)" } as React.CSSProperties}>
          Schoolhouse
        </span>
        <span className="marquee mt-4 block text-magenta text-[clamp(2.25rem,10vw,6rem)]">Arcade</span>
      </h1>

      <div className="mt-14 w-full max-w-2xl">
        {/* The whole cast, in their own colours: one line, or two on a phone. */}
        <div className="grid grid-cols-6 items-end justify-items-center gap-x-1 gap-y-3 px-4 sm:grid-cols-12">
          {CHARACTERS.map((c, i) => (
            <span key={c.id} className="hop min-w-0" style={{ animationDelay: `${(i % 4) * 0.15}s` }}>
              <AvatarSprite avatar={c.id} colour={null} size={48} className="h-auto max-w-full" />
            </span>
          ))}
        </div>
        <div className="floor" />
      </div>

      <p className="font-display glow blink mt-14 text-yellow text-[clamp(0.875rem,3vw,1.5rem)]">Press start</p>
      {!signedOut && <p className="mt-6 text-dim">Tap the screen or press any key</p>}
      {children}
    </main>
  );
}
