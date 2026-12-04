import { useEffect } from "react";
import { AuthGate } from "./AuthGate.tsx";
import { Attract } from "./arcade/Attract.tsx";
import { Grownups } from "./arcade/Grownups.tsx";
import { Legal } from "./arcade/Legal.tsx";
import { Lobby } from "./arcade/Lobby.tsx";
import { GuestPick, Players } from "./arcade/Players.tsx";
import { PrizeCounter } from "./arcade/PrizeCounter.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { gameById } from "../shared/games.ts";
import { legalPath } from "../shared/legal.ts";
import { GAME_SCREENS } from "./games/index.ts";
import { endGuest, useGuest, type Guest } from "./guest.ts";
import { go, useRoute } from "./router.ts";
import { ArcadeProvider, GuestArcadeProvider, useArcade } from "./state.tsx";

/** Send the browser somewhere else once this has rendered. */
function Redirect({ to }: { to: string }) {
  useEffect(() => go(to), [to]);
  return null;
}

function Screens() {
  const route = useRoute();
  const { player, players } = useArcade();

  if (route.name === "home") return <Attract />;
  if (route.name === "players") return <Players />;
  // Signed in already: the sign-in screen's address is the title's.
  if (route.name === "signin") return <Redirect to="home" />;
  // Behind its own door (the PIN), with or without a player.
  if (route.name === "grownups") return <Grownups />;
  // Past here a screen needs a player. Until the list has loaded we cannot
  // tell "nobody chosen" from "not loaded yet", so wait rather than bounce.
  if (!player) return players ? <Redirect to="players" /> : <Players />;
  if (route.name === "lobby") return <Lobby group={route.arg} />;
  if (route.name === "prizes") return <PrizeCounter />;
  if (route.name === "play" && route.arg) {
    const Game = GAME_SCREENS[route.arg];
    if (Game)
      return (
        <ErrorBoundary label={route.arg}>
          <Game player={player} onExit={() => go("lobby", gameById(route.arg ?? "")?.group)} />
        </ErrorBoundary>
      );
  }
  return <Redirect to="lobby" />;
}

/** A guest's arcade: pick a character, the floor, the cabinets. No Prize
 *  Counter, no Grown-ups. The title screen ends guest play. */
function GuestScreens({ guest }: { guest: Guest }) {
  const route = useRoute();
  const leaving = route.name === "home";
  useEffect(() => {
    if (leaving) endGuest();
  }, [leaving]);

  if (leaving) return null;
  if (route.name === "players") return <GuestPick />;
  if (!guest.player) return <Redirect to="players" />;
  if (route.name === "lobby") return <Lobby group={route.arg} />;
  if (route.name === "play" && route.arg) {
    const Game = GAME_SCREENS[route.arg];
    if (Game)
      return (
        <ErrorBoundary label={route.arg}>
          <Game player={guest.player} onExit={() => go("lobby", gameById(route.arg ?? "")?.group)} />
        </ErrorBoundary>
      );
  }
  return <Redirect to="lobby" />;
}

export function App() {
  const guest = useGuest();
  const route = useRoute();
  // The privacy page and the terms are for anyone: signed in, signed out or a
  // guest (who stays a guest while reading them).
  const legal = legalPath(route.arg ? "" : route.name);
  return (
    <div className="tube">
      {legal ? (
        <Legal page={legal} />
      ) : guest ? (
        // Playing as a guest: nothing is sent to the server, nothing kept.
        <GuestArcadeProvider player={guest.player}>
          <GuestScreens guest={guest} />
        </GuestArcadeProvider>
      ) : (
        // With sign-in on, a grown-up's arcade; each arcade its own players and tickets.
        <AuthGate>
          {(arcadeId) => (
            <ArcadeProvider key={arcadeId ?? "home"}>
              <Screens />
            </ArcadeProvider>
          )}
        </AuthGate>
      )}
    </div>
  );
}
