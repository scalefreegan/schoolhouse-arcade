// node scripts/db/pg-env.mjs: PROD_DATABASE_URL as libpq's PG* variables,
// for pg_dump in .github/workflows/backup.yml, as `export` lines for the
// step's own shell to eval:
//
//   eval "$(node scripts/db/pg-env.mjs)"; echo "::add-mask::$PGPASSWORD"
//
// The URL carries node-postgres's `uselibpqcompat=true`, which libpq's own
// tools refuse ("invalid URI query parameter"), so it is taken apart here.
// It writes nothing anywhere else (never $GITHUB_ENV: the password must not
// outlive the step that needs it) and prints nothing but the exports, which
// the caller captures. Node built-ins only: the job installs no packages.

import { pathToFileURL } from "node:url";

/** The PG* variables for a postgres:// URL. sslmode defaults to require (Supabase). */
export function pgEnv(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error("PROD_DATABASE_URL is not a URL");
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") throw new Error("PROD_DATABASE_URL is not a postgres:// URL");
  if (!u.hostname) throw new Error("PROD_DATABASE_URL has no host");
  return {
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, "")) || "postgres",
    PGSSLMODE: u.searchParams.get("sslmode") || "require",
  };
}

/** `export K='v'` lines, single-quoted for any POSIX shell. */
export function shellExports(env) {
  return Object.entries(env)
    .map(([k, v]) => `export ${k}='${String(v).replaceAll("'", `'\\''`)}'\n`)
    .join("");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(shellExports(pgEnv(process.env.PROD_DATABASE_URL ?? "")));
  } catch (e) {
    console.error(`::error::${e.message}`);
    process.exit(1);
  }
}
