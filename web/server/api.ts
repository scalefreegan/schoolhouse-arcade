import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import type { ErrorReply } from "../shared/wire.ts";
import { handleCounter } from "./counter.ts";
import { authOn, requireSession } from "./auth.ts";
import { checkDatabase, hosted, setDb, type Db } from "./db.ts";
import { handleGrownup } from "./grownup.ts";
import { handleMe } from "./me.ts";
import { handleMembers } from "./members.ts";
import { handleSpelling } from "./spelling.ts";
import { errorLine, logError, newRef } from "./errlog.ts";
import { HttpError, INTERNAL_ERROR, sendJson } from "./http.ts";
import { fromApp, homeHost, publicHost, publicHosts, sameOrigin } from "./origin.ts";
import { tailnetHosts } from "./tailnet.ts";
import { handlePlayers } from "./players.ts";
import { handlePlays } from "./plays.ts";

// The whole "backend": the route table below, served by one middleware on
// the Vite dev server and, hosted, by one Vercel function (vercel.ts), both
// through apiDispatch(). Same shape as Lean Into It's, with one difference:
// the Mac's copy is reachable from the home network (a tablet plays, the
// Mac keeps score), so its wall admits a private address as well as
// localhost; a hosted copy admits only its own names (hostAdmitted()).

export { fromApp, homeHost, publicHost, publicHosts, sameOrigin };

export type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;

/** The Mac's Tailscale name, if one is set: read once, when the server starts. */
const TAILNET: readonly string[] = tailnetHosts();

/**
 * Whether this copy answers to a request's Host. Hosted (on Vercel): one of
 * the site's own names or this deployment's, exactly (origin.ts
 * publicHosts: ARCADE_PUBLIC_HOSTS and Vercel's own). On the Mac: this
 * machine, the home network, or the set Tailscale name (homeHost). The
 * environment is read on every request: nothing is kept between them.
 */
export function hostAdmitted(host: string | undefined, also: readonly string[] = TAILNET, env: NodeJS.ProcessEnv = process.env): boolean {
  return hosted(env) ? publicHost(host, publicHosts(env)) : homeHost(host, also);
}

/**
 * Every route goes through here: the host, same-origin and from-the-app
 * checks first; then, with sign-in on, a grown-up's session (every route
 * needs one; which arcade it acts in is arcade.ts's); then a JSON error
 * envelope for anything thrown. No exceptions: a route that bypasses wrap()
 * is the bug the rule in CLAUDE.md exists to prevent.
 */
export function wrap(fn: Handler, also: readonly string[] = TAILNET): Handler {
  return (req, res) => {
    if (!hostAdmitted(req.headers.host, also) || !sameOrigin(req.headers.origin, req.headers.host) || !fromApp(req.headers)) {
      sendJson(res, 403, { error: "cross-origin request refused" } satisfies ErrorReply);
      return;
    }
    return Promise.resolve()
      .then(async () => {
        if (authOn()) await requireSession(req);
        return fn(req, res);
      })
      .catch((e) => {
        const known = e instanceof HttpError;
        const status = known ? e.status : 500;
        // Not ours: write down where and what, never the error itself (it
        // can hold a query's values: errlog.ts), under a reference the
        // screen shows so the line can be found.
        const ref = known ? undefined : newRef();
        if (ref) logError(errorLine(req, e, ref));
        // Headers already out: there is no envelope left to send, and
        // sendJson's writeHead would throw inside this catch. Cut the socket
        // so the client sees a broken response rather than a hung one.
        if (res.headersSent) { res.destroy(); return; }
        if (res.writableEnded) return;
        // Only an HttpError's sentence is meant for the client; anything
        // else is logged above and answered with the generic line and its reference.
        const reply: ErrorReply = known ? { error: e.message, ...(e.code ? { code: e.code } : {}) } : { error: `${INTERNAL_ERROR} (ref ${ref})` };
        sendJson(res, status, reply);
      });
  };
}

/** The route table, in mount order. Exported so a test can prove every
 *  route is behind wrap(). */
export const ROUTES: [string, Handler][] = [
  ["/api/players", handlePlayers],
  ["/api/plays", handlePlays],
  ["/api/counter", handleCounter],
  ["/api/grownup", handleGrownup],
  ["/api/me", handleMe],
  ["/api/members", handleMembers],
  ["/api/spelling", handleSpelling],
];

/** Where the API is mounted: a path under it is the API's, anything else the SPA's. */
export const API = "/api";

/** Whether `route` is mounted at the start of `pathname`, as connect decides:
 *  case aside, the route is the whole path or is followed by "/" or ".". */
function mountedAt(route: string, pathname: string): boolean {
  if (pathname.slice(0, route.length).toLowerCase() !== route.toLowerCase()) return false;
  const next = pathname[route.length];
  return next === undefined || next === "/" || next === ".";
}

/** req.url with the mount point taken off, as connect hands it to a
 *  middleware mounted there: the rest of the path, always starting "/", and
 *  the query untouched. pathSegments() and queryParams() (http.ts) read it. */
export function stripMount(url: string, route: string): string {
  const rest = url.slice(route.length);
  return rest.startsWith("/") ? rest : `/${rest}`;
}

/** Whether a request's path is under /api. */
export function isApiPath(url: string | undefined): boolean {
  return mountedAt(API, (url ?? "/").split("?")[0]);
}

const NO_SUCH_ROUTE: Handler = (_req, res) => sendJson(res, 404, { error: "no such route" } satisfies ErrorReply);

/**
 * The whole API as one handler, for a request under /api: the first route
 * of ROUTES mounted at its path, with req.url as that route sees it
 * (stripMount), through wrap(). Anything else under /api is a typo, not the
 * SPA shell, and is answered 404 in the envelope the client parses, through
 * wrap() too. The dev server (apiPlugins) and the Vercel function
 * (vercel.ts) both serve this, so the two cannot drift apart.
 */
export function apiDispatch(routes: readonly [string, Handler][] = ROUTES, also: readonly string[] = TAILNET): Handler {
  const wrapped = routes.map(([route, handler]) => [route, wrap(handler, also)] as const);
  const missing = wrap(NO_SUCH_ROUTE, also);
  return (req, res) => {
    const url = req.url ?? "/";
    const pathname = url.split("?")[0];
    for (const [route, handler] of wrapped) {
      if (!mountedAt(route, pathname)) continue;
      req.url = stripMount(url, route);
      return handler(req, res);
    }
    if (mountedAt(API, pathname)) req.url = stripMount(url, API);
    return missing(req, res);
  };
}

export function apiPlugins(opts: { checkDatabase?: boolean; db?: Db } = {}): Plugin {
  // The tests hand in an in-process PGlite: the real routes, no server.
  if (opts.db) setDb(opts.db);
  const api = apiDispatch();
  return {
    name: "schoolhouse-arcade-api",
    apply: "serve",
    configureServer(server) {
      // One middleware for all of /api, the dispatch the Vercel function runs too.
      server.middlewares.use((req, res, next) => (isApiPath(req.url) ? api(req, res) : next()));
      // The boot check: Vite awaits this hook, so a database that is
      // missing, down or behind on migrations stops `npm run dev` with
      // checkDatabase's message (what to run) instead of starting a server
      // whose first database route fails far from the cause.
      if (opts.checkDatabase === false) return;
      return checkDatabase().then(({ applied }) => {
        server.config.logger.info(`  database ready (${applied} migration(s) applied)`);
      });
    },
  };
}
