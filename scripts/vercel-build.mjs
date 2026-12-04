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
export const RUNTIME = "nodejs22.x";

const OUT = path.join(ROOT, ".vercel", "output");
const DIST = path.join(ROOT, "web", "dist");
const FUNC = path.join(OUT, "functions", "api.func");

/** The routes, in order. Headers first (they `continue`); then everything
 *  under /api goes to the function before the filesystem is looked at, so
 *  no file can stand in for a route; then files; then any other path is the
 *  SPA's, so a reload on a client route gets index.html. */
export const ROUTES = [
  { src: "^/assets/(.*)$", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
  // Speech clips keep their names when remade (scripts/speech/), so a day, not forever.
  { src: "^/speech/(.*)$", headers: { "cache-control": "public, max-age=86400, stale-while-revalidate=604800" }, continue: true },
  { src: "^/api(?:[/.].*)?$", dest: "/api" },
  { handle: "filesystem" },
  { src: "^/(.*)$", dest: "/index.html" },
];

/** The function's own config: Vercel's request helpers off, so the body is
 *  the raw stream readJsonBody() reads. */
export const FUNCTION_CONFIG = {
  runtime: RUNTIME,
  handler: "index.mjs",
  launcherType: "Nodejs",
  shouldAddHelpers: false,
  supportsResponseStreaming: false,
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
    target: "node22",
    sourcemap: true,
    // pg's optional native binding is looked for at run time and not there.
    external: ["pg-native"],
    // CommonJS packages (pg) bundled into ESM still call require() for Node's
    // own modules; give the bundle one.
    banner: { js: 'import { createRequire as __arcadeCreateRequire } from "node:module"; const require = __arcadeCreateRequire(import.meta.url);' },
    logLevel: "warning",
  });
  fs.writeFileSync(path.join(FUNC, ".vc-config.json"), `${JSON.stringify(FUNCTION_CONFIG, null, 2)}\n`);
  fs.writeFileSync(path.join(OUT, "config.json"), `${JSON.stringify({ version: 3, routes: ROUTES }, null, 2)}\n`);
  return OUT;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = await vercelBuild({ app: !process.argv.includes("--no-app") });
  console.log(`Build Output API written to ${path.relative(ROOT, out)}/`);
}
