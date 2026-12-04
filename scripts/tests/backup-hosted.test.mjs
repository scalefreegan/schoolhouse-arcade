import assert from "node:assert/strict";
import { test } from "node:test";
import { hostedVerdict } from "../db/backup-hosted.mjs";

const NOW = Date.parse("2026-12-10T12:00:00Z");

test("no runs, or only failed ones, is not ok", () => {
  assert.equal(hostedVerdict([], NOW).ok, false);
  assert.equal(hostedVerdict([{ conclusion: "failure", createdAt: "2026-12-10T10:30:00Z", databaseId: 1 }], NOW).ok, false);
});

test("the newest success decides, whatever order gh lists them in", () => {
  const v = hostedVerdict(
    [
      { conclusion: "success", createdAt: "2026-12-01T10:30:00Z", databaseId: 1 },
      { conclusion: "failure", createdAt: "2026-12-10T10:30:00Z", databaseId: 3 },
      { conclusion: "success", createdAt: "2026-12-09T10:30:00Z", databaseId: 2 },
    ],
    NOW,
  );
  assert.equal(v.ok, true);
  assert.match(v.message, /run 2/);
});

test("a newest success over two days old is not ok", () => {
  const v = hostedVerdict([{ conclusion: "success", createdAt: "2026-12-07T10:30:00Z", databaseId: 9 }], NOW);
  assert.equal(v.ok, false);
  assert.match(v.message, /over 2 days/);
});
