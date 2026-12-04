// node scripts/db/pg-env.mjs: PROD_DATABASE_URL as libpq's PG* variables,
// for pg_dump in .github/workflows/backup.yml.
//
// The URL carries node-postgres's `uselibpqcompat=true`, which libpq's own
// tools refuse ("invalid URI query parameter"). So it is taken apart here:
// host, port, user, password, database and sslmode become PGHOST … PGSSLMODE,
// which pg_dump reads from the environment. The password is masked in the
// Actions log before anything else is written (::add-mask::), and the URL
// itself is never printed. Run in a workflow, it appends to $GITHUB_ENV;
// anywhere else it prints nothing secret and refuses.

import fs from "node:fs";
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
  const database = decodeURIComponent(u.pathname.replace(/^\//, "")) || "postgres";
  return {
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: database,
    PGSSLMODE: u.searchParams.get("sslmode") || "require",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const out = process.env.GITHUB_ENV;
    if (!out) throw new Error("run in GitHub Actions only (no GITHUB_ENV)");
    const env = pgEnv(process.env.PROD_DATABASE_URL ?? "");
    if (env.PGPASSWORD) console.log(`::add-mask::${env.PGPASSWORD}`);
    for (const [k, v] of Object.entries(env)) {
      if (/[\r\n]/.test(v)) throw new Error(`${k} has a line break`);
    }
    fs.appendFileSync(out, Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(""));
    console.log(`connection: ${env.PGUSER}@${env.PGHOST}:${env.PGPORT}/${env.PGDATABASE} (sslmode ${env.PGSSLMODE})`);
  } catch (e) {
    console.error(`::error::${e.message}`);
    process.exit(1);
  }
}
