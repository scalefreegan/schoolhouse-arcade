// npm run vercel:build: the whole hosted arcade as Vercel's Build Output API
// (v3) in .vercel/output, which Vercel deploys as it is, with no framework
// preset and no guessing. Run by Vercel as the project's build command; also
// runs here, with no Vercel account, to see what would ship.
//
//   static/            the built app (web/dist): index.html, assets/, speech/
//   functions/api.func one Node function: web/server/vercel.ts, bundled
//   config.json        the routes: /api to the function, files, then the SPA
//
// The function is bundled (esbuild) rather than left to Vercel's own Node
// builder, which compiles TypeScript a file at a time and leaves import
// specifiers alone: this code imports with explicit `.ts` extensions (Node
// runs it by type stripping) and reaches outside web/ into scripts/db/,
// neither of which that builder resolves. One bundled file has no imports
// left to resolve but its packages'.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { ROOT } from "./env.mjs";

/** The Node.js runtime the function runs on. */
export const RUNTIME = "nodejs26.x";

const OUT = path.join(ROOT, ".vercel", "output");
const DIST = path.join(ROOT, "web", "dist");
const FUNC = path.join(OUT, "functions", "api.func");

/** Google Identity Services: its script, its button's frame and styles, and
 *  what it fetches, as Google's CSP guidance lists them. */
const GIS = "https://accounts.google.com/gsi/";

/**
 * The page's Content-Security-Policy. Only this site's own files run and
 * load, except Google's sign-in button (GIS) and the Supabase project the
 * page signs in with (https, and wss for its realtime socket, which nothing
 * uses yet). No page may frame the arcade. Inline styles are allowed, for
 * Google's button: its script sets `style` attributes on the box and frame it
 * draws in our page (seen blocked, 2026-12-04, without this). Scripts stay
 * this site's and Google's sign-in only; a style cannot run code.
 * `supabaseUrl`: the build's VITE_ARCADE_SUPABASE_URL, or none (sign-in off).
 */
export function contentSecurityPolicy(supabaseUrl) {
  let supabase = [];
  if (supabaseUrl) {
    const u = new URL(supabaseUrl);
    supabase = [u.origin, `wss://${u.host}`];
  }
  return [
    "default-src 'self'",
    `script-src 'self' ${GIS}client`,
    `style-src 'self' 'unsafe-inline' ${GIS}style`,
    `frame-src ${GIS}`,
    `connect-src 'self' ${GIS} ${supabase.join(" ")}`.trim(),
    "img-src 'self' data:",
    // Vite inlines the smallest font files into the CSS as data: URLs.
    "font-src 'self' data:",
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** The headers every response carries. */
export function securityHeaders(env = process.env) {
  return {
    "content-security-policy": contentSecurityPolicy(env.VITE_ARCADE_SUPABASE_URL?.trim()),
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    // Nothing here needs a camera, a microphone or where you are. Sign-in
    // (Google's identity-credentials-get, for FedCM) is left alone.
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()",
  };
}

/** The routes, in order. Headers first (they `continue`); then everything
 *  under /api goes to the function before the filesystem is looked at, so
 *  no file can stand in for a route; then files; then any other path is the
 *  SPA's, so a reload on a client route gets index.html. */
export function routesFor(env = process.env) {
  return [
    { src: "^/(.*)$", headers: securityHeaders(env), continue: true },
    ...CACHE_AND_SPA,
  ];
}

const CACHE_AND_SPA = [
  { src: "^/assets/(.*)$", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
  // Speech clips keep their names when remade (scripts/speech/), so a day, not forever.
  { src: "^/speech/(.*)$", headers: { "cache-control": "public, max-age=86400, stale-while-revalidate=604800" }, continue: true },
  { src: "^/api(?:[/.].*)?$", dest: "/api" },
  { handle: "filesystem" },
  { src: "^/(.*)$", dest: "/index.html" },
];

/** The routes as this build's environment makes them. */
export const ROUTES = routesFor();

/** The function's own config: Vercel's request helpers off, so the body is
 *  the raw stream readJsonBody() reads. */
export const FUNCTION_CONFIG = {
  runtime: RUNTIME,
  handler: "index.mjs",
  launcherType: "Nodejs",
  shouldAddHelpers: false,
  supportsResponseStreaming: false,
  // Saving a spelling list waits for its words to be said (web/server/speech.ts):
  // a long list is some forty clips, a few at a time.
  maxDuration: 60,
};

function run(cmd, args) {
  execFileSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
}

export async function vercelBuild({ app = true } = {}) {
  if (app) run("npm", ["--prefix", "web", "run", "build"]);
  if (!fs.existsSync(path.join(DIST, "index.html"))) throw new Error(`no built app at ${DIST}: run npm --prefix web run build`);
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(FUNC, { recursive: true });
  fs.cpSync(DIST, path.join(OUT, "static"), { recursive: true });
  await build({
    entryPoints: [path.join(ROOT, "web", "server", "vercel.ts")],
    outfile: path.join(FUNC, "index.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node26",
    sourcemap: true,
    // pg's optional native binding is looked for at run time and not there.
    external: ["pg-native"],
    // CommonJS packages (pg) bundled into ESM still call require() for Node's
    // own modules; give the bundle one.
    banner: { js: 'import { createRequire as __arcadeCreateRequire } from "node:module"; const require = __arcadeCreateRequire(import.meta.url);' },
    logLevel: "warning",
  });
  fs.writeFileSync(path.join(FUNC, ".vc-config.json"), `${JSON.stringify(FUNCTION_CONFIG, null, 2)}\n`);
  fs.writeFileSync(path.join(OUT, "config.json"), `${JSON.stringify({ version: 3, routes: routesFor() }, null, 2)}\n`);
  return OUT;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = await vercelBuild({ app: !process.argv.includes("--no-app") });
  console.log(`Build Output API written to ${path.relative(ROOT, out)}/`);
}
