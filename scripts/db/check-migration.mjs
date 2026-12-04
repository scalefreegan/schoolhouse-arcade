#!/usr/bin/env node
// npm run db:check-migration   try this checkout's pending migrations on a
//                              copy of the family's data before they merge
//
// There is no staging database (docs/PRD.md, "v2"), so a migration meets
// real rows for the first time in production. This is the rehearsal: the
// newest backup in backups/ (npm run db:backup) is restored into a scratch
// database this script makes and names itself, the migrations this checkout
// has and the backup lacks are applied there, and every player's tickets,
// plays, answers, stars, badges and hand-overs are compared before and after.
// The scratch database is dropped at the end, whatever happened.
//
// It never touches the real database: the scratch name always starts with
// SCRATCH_PREFIX, and the server is reached through its maintenance
// database (CHECK_SERVER_URL, default postgres://localhost/postgres), never
// through DATABASE_URL. Players are reported by count and id, never by name.
// Exits 1 when anything differs or a migration fails.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { backupsDir, HOMEBREW_BIN_DIRS, newestBackup } from "./backup.mjs";
import { applyMigrations, migrationState, describeMigrations, migrationsOnDisk } from "./migrations.mjs";

/** The live database's name: the backups it is checked against are this one's. */
export const LIVE_DATABASE = "schoolhouse_arcade";

/** Every scratch database this script makes starts with this, and it drops nothing else. */
export const SCRATCH_PREFIX = "schoolhouse_arcade_check_";

/** A fresh scratch database name, unique per run. */
export function scratchName(now = new Date(), pid = process.pid) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").toLowerCase();
  return `${SCRATCH_PREFIX}${stamp}_${pid}`;
}

/** Whether a name is one this script may create and drop. */
export function isScratch(name) {
  return typeof name === "string" && name.startsWith(SCRATCH_PREFIX) && /^[a-z0-9_]+$/.test(name) && name !== LIVE_DATABASE;
}

/** What is compared, per player: only tables whose shape every migration so
 *  far keeps (a migration that reshapes one of these must update this). */
export const SNAPSHOT_SQL = `
  select p.id::text as id,
    coalesce((select sum(delta) from ticket_events where player_id = p.id), 0)::bigint::text as tickets,
    (select count(*) from plays where player_id = p.id)::text as plays,
    (select count(*) from answers where player_id = p.id)::text as answers,
    (select count(*) from level_stars where player_id = p.id)::text as stars,
    (select count(*) from badges_earned where player_id = p.id)::text as badges,
    (select count(*) from redemptions where player_id = p.id)::text as handovers
  from players p
  order by p.id`;

/** The rows of SNAPSHOT_SQL as a map, player id -> their numbers. */
export async function snapshot(query) {
  const rows = await query(SNAPSHOT_SQL);
  return new Map(rows.map(({ id, ...rest }) => [id, rest]));
}

/** Every difference between two snapshots, as sentences naming player ids, never names. */
export function compareSnapshots(before, after) {
  const out = [];
  for (const [id, was] of before) {
    const now = after.get(id);
    if (!now) {
      out.push(`player ${id} is gone`);
      continue;
    }
    for (const k of Object.keys(was)) if (String(was[k]) !== String(now[k])) out.push(`player ${id}: ${k} ${was[k]} -> ${now[k]}`);
  }
  for (const id of after.keys()) if (!before.has(id)) out.push(`player ${id} appeared`);
  return out;
}

/**
 * The rehearsal on a database already holding the restored rows: snapshot,
 * apply what is pending, snapshot again, compare. Returns the migrations
 * applied, the number of players compared and every difference.
 */
export async function rehearse(query, disk = migrationsOnDisk()) {
  const before = await snapshot(query);
  const { applied } = await applyMigrations(query, disk);
  const after = await snapshot(query);
  const state = await migrationState(query, disk);
  return { applied, players: before.size, differences: compareSnapshots(before, after), state };
}

/** pg_restore candidates: PATH, then the Homebrew PostgreSQL directories. */
export function pgRestoreCandidates(env = process.env, exists = (p) => fs.existsSync(p)) {
  const dirs = [...(env.PATH ?? "").split(path.delimiter).filter(Boolean), ...HOMEBREW_BIN_DIRS];
  return [...new Set(dirs.map((d) => path.join(d, "pg_restore")))].filter(exists);
}

function urlFor(serverUrl, database) {
  const u = new URL(serverUrl);
  u.pathname = `/${database}`;
  return u.toString();
}

async function withClient(url, fn) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(async (text, params) => (await client.query(text, params)).rows);
  } finally {
    await client.end();
  }
}

async function main() {
  const server = process.env.CHECK_SERVER_URL?.trim() || "postgres://localhost/postgres";
  const dir = backupsDir();
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const newest = newestBackup(names, LIVE_DATABASE);
  if (!newest) throw new Error(`no backup of ${LIVE_DATABASE} in ${dir}: run npm run db:backup first`);
  const [restore] = pgRestoreCandidates();
  if (!restore) throw new Error("pg_restore not found (brew install postgresql@17)");

  const scratch = scratchName();
  if (!isScratch(scratch)) throw new Error(`refusing a scratch name that is not one: ${scratch}`);
  console.log(`backup: ${newest.name} (${Math.round(newest.ageMs / 3_600_000)} h old)`);
  console.log(`scratch database: ${scratch}`);

  await withClient(server, (q) => q(`create database "${scratch}"`));
  let failed = true;
  try {
    const r = spawnSync(restore, ["--no-owner", "--exit-on-error", "-d", urlFor(server, scratch), path.join(dir, newest.name)], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`pg_restore exited ${r.status}`);
    const result = await withClient(urlFor(server, scratch), (q) => rehearse(q));
    console.log(`applied ${result.applied.length} pending migration(s) to the copy`);
    console.log(`migrations: ${describeMigrations(result.state)}`);
    console.log(`players compared: ${result.players}`);
    if (result.differences.length) {
      console.error(`DIFFERENT after migrating (${result.differences.length}):`);
      for (const d of result.differences) console.error(`  ${d}`);
    } else {
      console.log("every player's tickets, plays, answers, stars, badges and hand-overs are unchanged");
      failed = false;
    }
  } finally {
    if (isScratch(scratch)) await withClient(server, (q) => q(`drop database if exists "${scratch}" with (force)`));
    console.log(`dropped ${scratch}`);
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`db:check-migration failed: ${e?.message || e}`);
    process.exit(1);
  });
}
