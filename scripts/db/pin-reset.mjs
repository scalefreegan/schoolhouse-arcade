#!/usr/bin/env node
// npm run pin:reset              forget Home's grown-up PIN
// npm run pin:reset -- <arcade>   forget that arcade's (its id)
//
// For a PIN nobody remembers. Each arcade has its own (arcades.pin_hash);
// Home is the household migration 0006 made for the family's rows. The next visit to the Grown-ups screen, in
// this Mac's own browser, asks for a new one. Nothing else changes: tickets,
// prizes and players stay.
// Only someone at this Mac can run it, which is the point.

import pg from "pg";
import { databaseUrl, redact } from "./config.mjs";

const url = databaseUrl();
const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
  const arcade = process.argv[2];
  const { rowCount } = arcade
    ? await client.query("update arcades set pin_hash = null where id = $1 and pin_hash is not null", [arcade])
    : await client.query("update arcades set pin_hash = null where id = (select id from arcades where kind = 'household' order by created_at, id limit 1) and pin_hash is not null");
  console.log(`database: ${redact(url)}`);
  console.log(rowCount ? "The grown-up PIN is forgotten. On this Mac, open http://localhost:38900 and go to Grown-ups to choose a new one." : "There was no grown-up PIN to forget.");
} catch (e) {
  console.error(`pin reset failed: ${e?.message || e}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
