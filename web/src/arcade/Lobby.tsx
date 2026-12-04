import { GROUPS, type GameInfo, type GroupInfo, SUPPORT_EMAIL, gamesIn, groupById, suggestHref } from "../../shared/games.ts";
import { GAME_SCREENS } from "../games/index.ts";
import { useGuest } from "../guest.ts";
import { go } from "../router.ts";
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
      className="panel pick panel-yellow flex w-full max-w-sm flex-col items-center gap-x-6 gap-y-3 py-4 sm:max-w-[49rem] sm:flex-row"
      onClick={() => {
        sfx.tap();
        go("prizes");
      }}
    >
      <span className="flex h-24 w-full shrink-0 items-center justify-center gap-4 bg-tube sm:w-48">
        <Sprite id="gift" size={64} />
        <Sprite id="icecream" size={64} />
      </span>
      <span className="flex flex-1 flex-col items-center gap-2 sm:items-start">
        <span className="font-display glow text-base text-yellow">Prize Counter</span>
        <span>Trade your tickets for real prizes</span>
      </span>
      <span className="flex shrink-0 flex-col items-center gap-2">
        <span className="flex items-center gap-2 text-yellow">
          <Sprite id="ticket" size={32} />
          <span className="font-display text-sm">{tickets ?? " "}</span>
        </span>
        <span className="font-display text-sm text-yellow">Look</span>
      </span>
    </button>
  );
}

/** A door on the floor: one group of cabinets (Math, Reading). */
function GroupDoor({ group }: { group: GroupInfo }) {
  const n = gamesIn(group.id).length;
  return (
    <button
      type="button"
      className="panel pick panel-cyan flex w-full max-w-sm flex-col items-center gap-4 py-6"
      onClick={() => {
        sfx.tap();
        go("lobby", group.id);
      }}
    >
      <span className="font-display glow text-base text-cyan">{group.title}</span>
      <span className="flex h-36 w-full items-center justify-center bg-tube">
        <Sprite id={group.sprite} size={96} className="hop" />
      </span>
      <span>{n === 1 ? "1 game" : `${n} games`}</span>
      <span className="font-display glow blink text-sm text-yellow">Go</span>
    </button>
  );
}

/**
 * The arcade floor. With no group it is three doors: Math, Reading and the
 * Prize Counter, and last a quiet way to suggest a game. With a group
 * (`#/lobby/math`) it is that group's cabinets and a way back.
 */
export function Lobby({ group: groupId }: { group?: string }) {
  // A guest has no tickets to trade and no way behind the PIN.
  const guest = useGuest() !== null;
  const group = groupById(groupId);
  return (
    <main className="screen">
      <Hud>{guest ? <LeaveGuest /> : <GrownupsButton />}</Hud>
      <h1 className="font-display glow mt-10 mb-0 text-center text-cyan text-[clamp(1rem,3.4vw,1.75rem)]">{group ? group.title : "Pick a game"}</h1>
      {guest && <p className="mt-2 mb-0 text-center text-dim">Guest play: not saved</p>}
      {group ? (
        <>
          <div className="mt-8 flex flex-wrap justify-center gap-4">
            {gamesIn(group.id).map((g) => (
              <Cabinet key={g.id} game={g} />
            ))}
          </div>
          <p className="mt-8 mb-0 text-center">
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                sfx.tap();
                go("lobby");
              }}
            >
              Back
            </button>
          </p>
        </>
      ) : (
        <>
          <div className="mt-8 flex flex-wrap justify-center gap-4">
            {GROUPS.map((g) => (
              <GroupDoor key={g.id} group={g} />
            ))}
          </div>
          {/* The counter has a row of its own, under the games. */}
          {!guest && (
            <div className="mt-4 flex justify-center">
              <CounterDoor />
            </div>
          )}
          {/* For a grown-up: quiet, last, and nothing like a cabinet. It opens the device's own mail app. */}
          <p className="mt-8 mb-0 text-center text-dim">
            Grown-ups: suggest a new game.{" "}
            <a href={suggestHref()} className="inline-flex min-h-14 items-center text-dim underline">
              Email {SUPPORT_EMAIL}
            </a>
          </p>
        </>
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
