import { GROUPS, type GameInfo, gamesIn, suggestHref } from "../../shared/games.ts";
import { GAME_SCREENS } from "../games/index.ts";
import { useGuest } from "../guest.ts";
import { go, href } from "../router.ts";
import { sfx } from "../sound.ts";
import { Picture, Sprite } from "../sprites/Sprite.tsx";
import { useArcade } from "../state.tsx";
import { GrownupsButton, Hud } from "./Hud.tsx";

/** One cabinet on the floor: a lit marquee, a screen, and what it teaches. */
function Cabinet({ game }: { game: GameInfo }) {
  const live = game.status === "live" && game.id in GAME_SCREENS;
  return (
    <button
      type="button"
      className={`panel pick flex w-full max-w-sm flex-col items-center gap-4 py-6 ${live ? "panel-cyan" : ""}`}
      disabled={!live}
      onClick={() => {
        sfx.coin();
        go("play", game.id);
      }}
    >
      <span className={`font-display text-base ${live ? "glow text-cyan" : "text-dim"}`}>{game.title}</span>
      <span className={`flex h-36 w-full items-center justify-center bg-tube ${live ? "" : "opacity-40"}`}>
        <Picture id={game.sprite} size={96} className={live ? "hop" : ""} />
      </span>
      <span>{game.pitch}</span>
      <span className="text-dim">{game.teaches}</span>
      {live ? <span className="font-display glow blink text-sm text-yellow">Play</span> : <span className="font-display text-sm text-dim">Coming soon</span>}
    </button>
  );
}

/** The way to the Prize Counter: what the tickets are for. */
function CounterDoor() {
  const { tickets } = useArcade();
  return (
    <button
      type="button"
      className="panel pick panel-yellow flex w-full max-w-sm flex-col items-center gap-4 py-6"
      onClick={() => {
        sfx.tap();
        go("prizes");
      }}
    >
      <span className="font-display glow text-base text-yellow">Prize Counter</span>
      <span className="flex h-36 w-full items-center justify-center gap-4 bg-tube">
        <Sprite id="gift" size={80} />
        <Sprite id="icecream" size={80} />
      </span>
      <span>Trade your tickets for real prizes</span>
      <span className="flex items-center gap-2 text-yellow">
        <Sprite id="ticket" size={32} />
        <span className="font-display text-sm">{tickets ?? " "}</span>
      </span>
      <span className="font-display text-sm text-yellow">Look</span>
    </button>
  );
}

/** The arcade floor: Math, Reading, then the Prize Counter; last, a quiet way to suggest a game. */
export function Lobby() {
  // A guest has no tickets to trade and no way behind the PIN.
  const guest = useGuest() !== null;
  return (
    <main className="screen">
      <Hud>{guest ? <LeaveGuest /> : <GrownupsButton />}</Hud>
      <h1 className="font-display glow mt-10 mb-0 text-center text-cyan text-[clamp(1rem,3.4vw,1.75rem)]">Pick a game</h1>
      {guest && <p className="mt-2 mb-0 text-center text-dim">Guest play: not saved</p>}
      {GROUPS.map((group) => (
        <section key={group.id} aria-labelledby={`floor-${group.id}`} className="mt-10">
          <h2 id={`floor-${group.id}`} className="font-display glow m-0 text-center text-cyan text-[clamp(1.125rem,4vw,2rem)]">
            {group.title}
          </h2>
          <div className="mt-6 flex flex-wrap justify-center gap-4">
            {gamesIn(group.id).map((g) => (
              <Cabinet key={g.id} game={g} />
            ))}
          </div>
        </section>
      ))}
      {!guest && (
        <section aria-labelledby="floor-prizes" className="mt-10">
          <h2 id="floor-prizes" className="font-display glow m-0 text-center text-yellow text-[clamp(1.125rem,4vw,2rem)]">
            Prizes
          </h2>
          <div className="mt-6 flex flex-wrap justify-center gap-4">
            <CounterDoor />
          </div>
        </section>
      )}
      {/* For a grown-up: quiet, last, and nothing like a cabinet. It opens the device's own mail app. */}
      <p className="mt-12 mb-0 text-center text-dim">
        Grown-ups: have an idea?{" "}
        <a href={suggestHref()} className="inline-flex min-h-14 items-center text-dim underline">
          Suggest a new game
        </a>
      </p>
      {!guest && (
        <p className="mt-2 mb-0 text-center">
          <a href={href("grownups")} className="text-dim">
            Grown-ups
          </a>
        </p>
      )}
    </main>
  );
}

/** A guest's way out: back to the title screen, and the guest is forgotten. */
export function LeaveGuest() {
  return (
    <button
      type="button"
      className="btn btn-quiet"
      onClick={() => {
        sfx.tap();
        go("home");
      }}
    >
      Leave
    </button>
  );
}
