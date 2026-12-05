#!/usr/bin/env node
// npm run db:keep-awake    write the time into settings.keep_awake
//
// Supabase pauses a Free project that has had no activity for about a week,
// and a paused arcade answers nobody until a grown-up restores it by hand.
// .github/workflows/keep-awake.yml runs this twice a week against production
// (DATABASE_URL), so there is always a write newer than that, even in a week
// when nobody plays. One row, the same one each time: nothing grows, and
// nothing about a family is read or written.
//
// It prints only ok or failed: on a public repository the run's log can be
// read by anyone, so never the connection or what the database holds.

import { fileURLToPath } from "node:url";
import pg from "pg";
import { databaseUrl } from "./config.mjs";

export const KEEP_AWAKE = "keep_awake";

/** Upsert the one row. `query(text, params)` resolves to the rows; the
 *  time is the database's own, in UTC. Returns what was written. */
export async function keepAwake(query) {
  const [row] = await query(
    `insert into settings (key, value)
       values ($1, to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
     on conflict (key) do update set value = excluded.value, updated_at = now()
     returning value`,
    [KEEP_AWAKE],
  );
  return row.value;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const client = new pg.Client({ connectionString: databaseUrl() });
  try {
    await client.connect();
    await keepAwake(async (text, params) => (await client.query(text, params)).rows);
    console.log("keep-awake: ok");
  } catch (e) {
    // The driver's message can name the host: only its code is printed.
    console.error(`keep-awake: failed (${e?.code || "error"})`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}
