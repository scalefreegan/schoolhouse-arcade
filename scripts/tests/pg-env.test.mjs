import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { pgEnv, shellExports } from "../db/pg-env.mjs";

const SCRIPT = fileURLToPath(new URL("../db/pg-env.mjs", import.meta.url));
const URL_ = "postgresql://postgres.abc:s3cretPass@aws-0-us-west-2.pooler.supabase.com:5432/postgres?sslmode=require&uselibpqcompat=true";

test("pgEnv takes a Supabase session pooler URL apart, dropping uselibpqcompat", () => {
  assert.deepEqual(pgEnv(URL_), {
    PGHOST: "aws-0-us-west-2.pooler.supabase.com",
    PGPORT: "5432",
    PGUSER: "postgres.abc",
    PGPASSWORD: "s3cretPass",
    PGDATABASE: "postgres",
    PGSSLMODE: "require",
  });
});

test("pgEnv decodes a percent-encoded password, and defaults port, database and sslmode", () => {
  const e = pgEnv("postgres://u:p%40ss%2Fw@db.example");
  assert.equal(e.PGPASSWORD, "p@ss/w");
  assert.equal(e.PGPORT, "5432");
  assert.equal(e.PGDATABASE, "postgres");
  assert.equal(e.PGSSLMODE, "require");
});

test("pgEnv refuses what is not a postgres URL", () => {
  for (const bad of ["", "not a url", "https://example.com/x"]) assert.throws(() => pgEnv(bad));
});

test("shellExports survives a quote, a space and a dollar in a value", () => {
  const text = shellExports({ PGPASSWORD: "it's $HOME `x`" });
  const out = execFileSync("sh", ["-c", `${text}printf %s "$PGPASSWORD"`], { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(out, "it's $HOME `x`");
});

test("the script prints only export lines, and writes nowhere else", () => {
  const out = execFileSync(process.execPath, [SCRIPT], {
    env: { PATH: process.env.PATH, PROD_DATABASE_URL: URL_ },
    encoding: "utf8",
  });
  for (const line of out.trim().split("\n")) assert.match(line, /^export PG[A-Z]+='/);
  assert.ok(!out.includes("uselibpqcompat"));
});

test("the script refuses a bad URL without printing it", () => {
  try {
    execFileSync(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH, PROD_DATABASE_URL: "https://x:hunter2@h" }, stdio: "pipe" });
    assert.fail("should refuse");
  } catch (e) {
    assert.equal(e.status, 1);
    assert.ok(!String(e.stdout).includes("hunter2") && !String(e.stderr).includes("hunter2"));
  }
});
