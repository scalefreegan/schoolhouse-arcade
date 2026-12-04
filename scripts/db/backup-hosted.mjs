// The hosted arcade's backups (.github/workflows/backup.yml) as GitHub sees
// them: `npm run db:backup:status -- --hosted` asks `gh run list` for the
// newest successful run of the workflow and fails when it is over
// STALE_BACKUP_DAYS old. A schedule that never starts can't fail, and GitHub
// turns off a public repository's schedules after 60 days without activity:
// this is the check that notices.

import { spawnSync } from "node:child_process";
import { STALE_BACKUP_DAYS } from "./backup.mjs";

export const WORKFLOW = "backup.yml";

/**
 * The verdict on `gh run list --json conclusion,createdAt,databaseId` output.
 * { ok, message }: ok is false when there is no successful run or the newest
 * is older than STALE_BACKUP_DAYS.
 */
export function hostedVerdict(runs, now = Date.now()) {
  const good = runs
    .filter((r) => r.conclusion === "success")
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (!good.length) return { ok: false, message: `no successful run of ${WORKFLOW}. Start one: gh workflow run ${WORKFLOW}` };
  const newest = good[0];
  const ageMs = now - Date.parse(newest.createdAt);
  const days = ageMs / (24 * 3600 * 1000);
  const age = days >= 1 ? `${days.toFixed(1)} days` : `${(ageMs / 3600000).toFixed(1)} hours`;
  const line = `newest hosted backup: run ${newest.databaseId}, ${newest.createdAt} (${age} old)`;
  if (days > STALE_BACKUP_DAYS) {
    return {
      ok: false,
      message: `${line}: over ${STALE_BACKUP_DAYS} days. Is the schedule on? Actions → Backup (GitHub turns schedules off after 60 quiet days), then gh workflow run ${WORKFLOW}`,
    };
  }
  return { ok: true, message: line };
}

/** Runs `gh` and returns the verdict; a gh failure is a failed verdict. */
export function hostedStatus() {
  const r = spawnSync("gh", ["run", "list", "--workflow", WORKFLOW, "--limit", "30", "--json", "conclusion,createdAt,databaseId"], {
    encoding: "utf8",
  });
  if (r.error || r.status !== 0) {
    return { ok: false, message: `gh run list failed (is gh installed and signed in?): ${(r.stderr || r.error?.message || "").trim()}` };
  }
  return hostedVerdict(JSON.parse(r.stdout));
}
