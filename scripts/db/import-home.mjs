#!/usr/bin/env node
// npm run db:import-home -- --owner <user id> [--commit]
//
// Moves the family's arcade from the Mac's database to the hosted one
// (docs/DATA.md, "Moving the family to the hosted arcade"): the source's Home
// (its players, prizes, plays, answers, stars, opened levels, ticket ledger,
// badges and hand-overs, and its PIN) is copied into the target's Home, every
// id and timestamp kept, and the signed-in grown-up named by --owner is made
// its owner. Run by a grown-up, once.
//
// A dry run by default: everything is done inside one transaction on the
// target, checked, reported, and rolled back. --commit keeps it. Either way
// the copy is checked before it could be kept: every player's tickets,
// plays, answers, stars, opened levels, badges and hand-overs, and the
// content of every copied row, must match the source exactly; any difference
// rolls back and exits 1.
//
// Refused, changing nothing, when: the two are the same database; their
// applied migrations differ or are not this checkout's; the target's Home
// already has players, plays or tickets, or grown-ups other than the owner;
// the owner already belongs to an arcade with players; a copied id is
// already taken in the target; or (on Supabase) the owner is not a user.
//
// The source is only read (a read-only transaction). The settings table
// (the round clocks' key) and the limits tables (pin_guards, rate_windows)
// are not copied. The target's URL is never printed but redacted.
//
//   SOURCE_DATABASE_URL  the Mac's database (default: this checkout's, as
//                        the other db scripts resolve it)
//   TARGET_DATABASE_URL  the hosted database (required): Supabase's session
//                        pooler string

import { randomInt, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { databaseUrl, redact } from "./config.mjs";
import { migrationState, describeMigrations, migrationsOnDisk } from "./migrations.mjs";

/** The tables copied, in an order their foreign keys allow. `scope`: rows
 *  of the arcade itself, or of its players. `serial`: has a bigserial id. */
export const TABLES = [
  { name: "players", scope: "arcade", order: "id" },
  { name: "prizes", scope: "arcade", order: "id" },
  { name: "plays", scope: "family", order: "id", serial: true },
  { name: "answers", scope: "family", order: "id", serial: true },
  { name: "redemptions", scope: "family", order: "id", serial: true },
  { name: "ticket_events", scope: "family", order: "id", serial: true },
  { name: "level_stars", scope: "family", order: "player_id, game_id, level" },
  { name: "level_opens", scope: "family", order: "player_id, game_id, level" },
  { name: "badges_earned", scope: "family", order: "player_id, badge_id" },
];

/** Per player, what must be the same on both sides. Names are for the
 *  local report only. */
const PLAYER_NUMBERS = `
  select p.id::text as id, p.name,
    coalesce((select sum(delta) from ticket_events where player_id = p.id), 0)::bigint::text as tickets,
    (select count(*) from plays where player_id = p.id)::text as plays,
    (select count(*) from answers where player_id = p.id)::text as answers,
    (select count(*) from level_stars where player_id = p.id)::text as stars,
    (select count(*) from level_opens where player_id = p.id)::text as opens,
    (select count(*) from badges_earned where player_id = p.id)::text as badges,
    (select count(*) from redemptions where player_id = p.id)::text as handovers
  from players p where p.id = any($1::uuid[]) order by p.name, p.id`;

const NUMBERS = ["tickets", "plays", "answers", "stars", "opens", "badges", "handovers"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class Refused extends Error {}

/** Home: the oldest household (scripts/db/arcades.ts homeArcade). */
async function homeOf(q) {
  const [row] = await q(`select id::text as id, pin_hash, consent_at from arcades where kind = 'household' order by created_at, id limit 1`);
  return row ?? null;
}

/** The rows of one table that belong to an arcade (scope arcade) or to its
 *  players (scope family), restricted to `ids` when given. */
function rowsOf(table, { arcade, players, ids }) {
  const where =
    ids ? `id = any($1::uuid[])`
    : table.scope === "arcade" ? `arcade_id = $1::uuid`
    : `player_id = any($1::uuid[])`;
  const param = ids ?? (table.scope === "arcade" ? arcade : players);
  return { sql: `select * from ${table.name} where ${where}`, param };
}

/** Every row's content (arcade_id aside), as one fingerprint per table. */
async function fingerprint(q, table, scope) {
  const { sql, param } = rowsOf(table, scope);
  const [{ n, h }] = await q(
    `select count(*)::text as n, md5(coalesce(string_agg((to_jsonb(t) - 'arcade_id')::text, '|' order by ${table.order}), '')) as h from (${sql}) t`,
    [param],
  );
  return { n, h };
}

async function sameMigrations(source, target, disk) {
  const [s, t] = [await migrationState(source, disk), await migrationState(target, disk)];
  if (s.status !== "current") throw new Refused(`the source database is not current with this checkout: ${describeMigrations(s)}`);
  if (t.status !== "current") throw new Refused(`the target database is not current with this checkout: ${describeMigrations(t)} (deploy main first)`);
  const hashes = async (q) => (await q(`select hash from drizzle.__drizzle_migrations order by hash`)).map((r) => r.hash).join(",");
  if ((await hashes(source)) !== (await hashes(target))) throw new Refused("the two databases have different migrations applied");
}

/**
 * Whether source and target are one database: the same session (a setting
 * only that session has), or the same database through two sessions (an
 * advisory lock taken by one that the other cannot take). Leaves the source
 * holding the lock; the caller releases it.
 */
async function oneDatabase(source, target, key) {
  const token = randomUUID();
  await source(`select set_config('arcade.import_probe', $1, false)`, [token]);
  const [{ v }] = await target(`select current_setting('arcade.import_probe', true) as v`);
  if (v === token) return true;
  await source(`select pg_advisory_lock($1)`, [key]);
  const [{ got }] = await target(`select pg_try_advisory_lock($1) as got`, [key]);
  if (got) await target(`select pg_advisory_unlock($1)`, [key]);
  return !got;
}

/**
 * The import. `source` and `target` run one statement each and resolve to
 * its rows (a pg.Client or a PGlite fits: (t, p) => c.query(t, p).then(r =>
 * r.rows)); they must be two connections. Returns the report; throws Refused
 * for a refusal and Error for a failed check, having rolled back either way.
 */
export async function importHome({ source, target, owner, commit = false, disk = migrationsOnDisk(), log = () => {} }) {
  if (typeof owner !== "string" || !UUID.test(owner)) throw new Refused("--owner must be the grown-up's user id (a uuid, from Supabase -> Authentication -> Users)");
  const key = randomInt(1, 2 ** 47);
  if (await oneDatabase(source, target, key)) {
    await source(`select pg_advisory_unlock_all()`).catch(() => {});
    throw new Refused("the source and the target are the same database");
  }
  try {
    await sameMigrations(source, target, disk);
    await source(`begin isolation level repeatable read read only`);
    await target(`begin`);
    try {
      // Rows travel as JSON and are fingerprinted as text: one time zone for both.
      await source(`set local timezone = 'UTC'`);
      await target(`set local timezone = 'UTC'`);
      const report = await copy({ source, target, owner, log });
      if (commit) {
        await target(`commit`);
        report.committed = true;
      } else {
        await target(`rollback`);
        report.committed = false;
      }
      return report;
    } catch (e) {
      await target(`rollback`).catch(() => {});
      throw e;
    } finally {
      await source(`rollback`).catch(() => {});
    }
  } finally {
    await source(`select pg_advisory_unlock_all()`).catch(() => {});
  }
}

async function copy({ source, target, owner, log }) {
  const from = await homeOf(source);
  if (!from) throw new Refused("the source has no Home arcade");
  const to = await homeOf(target);
  if (!to) throw new Refused("the target has no Home arcade (is it migrated?)");

  // The target's Home must be untouched, and the owner new to arcades with players.
  const [busy] = await target(
    `select (select count(*) from players where arcade_id = $1)::int as players,
            (select count(*) from plays where player_id in (select id from players where arcade_id = $1))::int as plays,
            (select count(*) from ticket_events where player_id in (select id from players where arcade_id = $1))::int as tickets`,
    [to.id],
  );
  if (busy.players || busy.plays || busy.tickets) throw new Refused(`the target's Home is not empty (${busy.players} players, ${busy.plays} plays, ${busy.tickets} ticket rows)`);
  const others = await target(`select user_id::text as u from arcade_members where arcade_id = $1 and user_id <> $2`, [to.id, owner]);
  if (others.length) throw new Refused(`the target's Home already has ${others.length} other grown-up(s)`);
  const [{ n: ownerArcades }] = await target(
    `select count(*)::int as n from arcade_members m where m.user_id = $1 and exists (select 1 from players p where p.arcade_id = m.arcade_id)`,
    [owner],
  );
  if (ownerArcades) throw new Refused("the owner already belongs to an arcade with players");
  const [{ t: authUsers }] = await target(`select to_regclass('auth.users')::text as t`);
  if (authUsers) {
    const [{ n }] = await target(`select count(*)::int as n from auth.users where id = $1`, [owner]);
    if (!n) throw new Refused("no such user in the target's sign-ins (auth.users): sign in on the site first, then copy the id from Supabase -> Authentication -> Users");
  }

  // The family, as the source has it.
  const players = (await source(`select id::text as id from players where arcade_id = $1 order by id`, [from.id])).map((r) => r.id);
  const scopeFrom = { arcade: from.id, players };
  const rows = {};
  for (const table of TABLES) {
    const { sql, param } = rowsOf(table, scopeFrom);
    const [{ rows: r }] = await source(`select coalesce(json_agg(t), '[]'::json) as rows from (${sql}) t`, [param]);
    rows[table.name] = typeof r === "string" ? JSON.parse(r) : r;
  }
  const prizeIds = rows.prizes.map((p) => p.id);

  // The target's own example prizes go, unless something points at them.
  const [{ n: referenced }] = await target(
    `select count(*)::int as n from redemptions where prize_id in (select id from prizes where arcade_id = $1)`,
    [to.id],
  );
  if (!referenced) await target(`delete from prizes where arcade_id = $1`, [to.id]);
  else log(`kept the target Home's ${referenced} referenced example prize(s)`);

  // Ids the target already uses elsewhere would collide: refuse before copying.
  for (const table of TABLES.filter((t) => t.serial || t.name === "players" || t.name === "prizes")) {
    const ids = rows[table.name].map((r) => r.id);
    if (!ids.length) continue;
    const cast = table.serial ? "bigint[]" : "uuid[]";
    const [{ n }] = await target(`select count(*)::int as n from ${table.name} where id = any($1::${cast})`, [ids]);
    if (n) throw new Refused(`the target already has ${n} ${table.name} row(s) with the family's ids: import before anyone else plays there`);
  }

  for (const table of TABLES) {
    const list = table.scope === "arcade" ? rows[table.name].map((r) => ({ ...r, arcade_id: to.id })) : rows[table.name];
    if (list.length) await target(`insert into ${table.name} select * from json_populate_recordset(null::${table.name}, $1::json)`, [JSON.stringify(list)]);
  }
  for (const table of TABLES.filter((t) => t.serial)) {
    await target(`select setval(pg_get_serial_sequence('${table.name}', 'id'), coalesce((select max(id) from ${table.name}), 1), (select max(id) from ${table.name}) is not null)`);
  }
  await target(`update arcades set pin_hash = $2, consent_at = coalesce($3::timestamptz, now()) where id = $1`, [to.id, from.pin_hash, from.consent_at]);
  await target(
    `insert into arcade_members (arcade_id, user_id, role) values ($1, $2, 'owner') on conflict (arcade_id, user_id) do update set role = 'owner'`,
    [to.id, owner],
  );

  // The check: every player's numbers, and every copied row's content.
  const differences = [];
  const before = await source(PLAYER_NUMBERS, [players]);
  const after = new Map((await target(PLAYER_NUMBERS, [players])).map((r) => [r.id, r]));
  for (const was of before) {
    const now = after.get(was.id);
    if (!now) {
      differences.push(`${was.name}: missing in the target`);
      continue;
    }
    for (const k of ["name", ...NUMBERS]) if (was[k] !== now[k]) differences.push(`${was.name}: ${k} ${was[k]} -> ${now[k]}`);
  }
  for (const table of TABLES) {
    const scopeTo = table.name === "prizes" ? { ids: prizeIds } : { arcade: to.id, players };
    const scopeSrc = table.name === "prizes" ? { ids: prizeIds } : scopeFrom;
    const [a, b] = [await fingerprint(source, table, scopeSrc), await fingerprint(target, table, scopeTo)];
    if (a.n !== b.n || a.h !== b.h) differences.push(`${table.name}: ${a.n} rows in the source, ${b.n} in the target${a.n === b.n ? ", contents differ" : ""}`);
  }
  const [home] = await target(`select pin_hash from arcades where id = $1`, [to.id]);
  if (home.pin_hash !== from.pin_hash) differences.push("the PIN did not come across");
  const [{ role }] = await target(`select role from arcade_members where arcade_id = $1 and user_id = $2`, [to.id, owner]);
  if (role !== "owner") differences.push("the owner is not the owner");

  const counts = Object.fromEntries(TABLES.map((t) => [t.name, rows[t.name].length]));
  const report = { players: before, counts, pin: Boolean(from.pin_hash), targetHome: to.id, differences };
  if (differences.length) {
    const e = new Error(`the copy does not match the source (${differences.length} difference(s)); nothing was kept:\n  ${differences.join("\n  ")}`);
    e.report = report;
    throw e;
  }
  return report;
}

/** The report as lines: a table of players (names: local output only). */
export function formatReport(report) {
  const head = ["player", ...NUMBERS];
  const rows = report.players.map((p) => [p.name, ...NUMBERS.map((k) => p[k])]);
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join("  ");
  return [
    line(head),
    ...rows.map(line),
    "",
    `rows copied: ${Object.entries(report.counts).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    `PIN: ${report.pin ? "copied" : "none to copy"}`,
    `every player's numbers and every copied row match the source`,
  ];
}

async function connect(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return { client, query: async (text, params) => (await client.query(text, params)).rows };
}

async function main(argv = process.argv.slice(2)) {
  const at = argv.indexOf("--owner");
  const owner = at >= 0 ? argv[at + 1] : undefined;
  const commit = argv.includes("--commit");
  if (commit && argv.includes("--dry-run")) throw new Refused("--commit or --dry-run, not both");
  const targetUrl = process.env.TARGET_DATABASE_URL?.trim();
  if (!targetUrl) throw new Refused("set TARGET_DATABASE_URL (Supabase's session pooler string) first: see docs/DATA.md");
  const sourceUrl = process.env.SOURCE_DATABASE_URL?.trim() || databaseUrl();
  if (sourceUrl === targetUrl) throw new Refused("the source and the target are the same database");
  console.log(`source: ${redact(sourceUrl)}`);
  console.log(`target: ${redact(targetUrl)}`);
  console.log(commit ? "mode: COMMIT (the copy is kept if it checks out)" : "mode: dry run (checked, then rolled back; --commit to keep it)");
  const source = await connect(sourceUrl);
  try {
    const target = await connect(targetUrl);
    try {
      const report = await importHome({ source: source.query, target: target.query, owner, commit, log: (m) => console.log(m) });
      for (const l of formatReport(report)) console.log(l);
      console.log(report.committed ? "COMMITTED: the family is in the hosted arcade." : "dry run: nothing was kept. Run again with --commit to keep it.");
    } finally {
      await target.client.end();
    }
  } finally {
    await source.client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    if (e?.report) for (const l of formatReport({ ...e.report, differences: [] }).slice(0, -1)) console.error(l);
    console.error(`db:import-home ${e instanceof Refused ? "refused" : "failed"}: ${e?.message || e}`);
    process.exit(1);
  });
}
