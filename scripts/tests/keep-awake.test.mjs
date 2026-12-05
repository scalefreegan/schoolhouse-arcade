import assert from "node:assert/strict";
import { test } from "node:test";
import { KEEP_AWAKE, keepAwake } from "../db/keep-awake.mjs";
import { freshDb } from "./testdb.mjs";

test("keepAwake writes one settings row and keeps it one on every run after", async (t) => {
  const { query, close } = await freshDb();
  t.after(close);
  const others = await query("select key, value from settings where key <> $1 order by key", [KEEP_AWAKE]);

  const first = await keepAwake(query);
  assert.match(first, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  await query("update settings set value = 'old', updated_at = now() - interval '9 days' where key = $1", [KEEP_AWAKE]);
  const second = await keepAwake(query);
  assert.match(second, /^\d{4}-/);

  const rows = await query("select value, updated_at > now() - interval '1 minute' as fresh from settings where key = $1", [KEEP_AWAKE]);
  assert.deepEqual(rows, [{ value: second, fresh: true }]);
  // No other setting is touched (the round clocks' key lives here too).
  assert.deepEqual(await query("select key, value from settings where key <> $1 order by key", [KEEP_AWAKE]), others);
});
