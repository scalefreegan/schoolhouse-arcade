import { useEffect, useState } from "react";
import { legalPath } from "../shared/legal.ts";
import { takeSharedListFromAddress } from "./sharedlist.ts";

// Hash routing: the app is one page served by the dev server, and a hash
// route survives a reload and a home-screen relaunch without any server
// routing.
//   #/              the title screen
//   #/players       who is playing?
//   #/lobby         the arcade floor: Math, Reading, the Prize Counter
//   #/lobby/<group> one group's cabinets (ids in shared/games.ts GROUPS)
//   #/play/<game>   a game (ids in shared/games.ts)
//   #/prizes        the Prize Counter: tickets, the shelf, badges
//   #/grownups      behind the PIN: prizes, tickets by hand, players
//   #/list/<token>  a shared spelling list's link: kept (sharedlist.ts), then #/grownups
//   #/privacy       what is kept, and what is not (shared/legal.ts)
//   #/terms         the terms
// The last two also answer at /privacy and /terms: a link from outside
// (Google's sign-in screen) needs a plain address. Hosted, any path serves
// the one page (scripts/vercel-build.mjs); here it becomes the hash route.

export interface Route {
  name: string;
  arg?: string;
  sub?: string;
}

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] ?? "home", ...(parts[1] ? { arg: parts[1] } : {}), ...(parts[1] && parts[2] ? { sub: parts[2] } : {}) };
}

const plain = legalPath(window.location.pathname);
if (plain) window.history.replaceState(null, "", `/${href(plain)}`);

// A shared spelling list's link (#/list/<token>) is kept and becomes
// #/grownups, where it is offered: at the start, and when one is opened in
// a tab already open (before any useRoute listener reads the address).
takeSharedListFromAddress();
// A new route starts at the top: once, here, before any useRoute listener.
window.addEventListener("hashchange", () => {
  takeSharedListFromAddress();
  window.scrollTo(0, 0);
});

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export function href(name: string, arg?: string, sub?: string): string {
  return `#/${name === "home" ? "" : name}${arg ? `/${encodeURIComponent(arg)}${sub ? `/${encodeURIComponent(sub)}` : ""}` : ""}`;
}

export function go(name: string, arg?: string, sub?: string): void {
  window.location.hash = href(name, arg, sub);
}
