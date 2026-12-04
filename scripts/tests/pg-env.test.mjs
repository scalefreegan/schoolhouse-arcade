import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { pgEnv } from "../db/pg-env.mjs";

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

test("the script masks the password and writes PG* to GITHUB_ENV, never printing the URL", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pgenv-"));
  const envFile = path.join(dir, "env");
  fs.writeFileSync(envFile, "");
  const out = execFileSync(process.execPath, [SCRIPT], {
    env: { PATH: process.env.PATH, GITHUB_ENV: envFile, PROD_DATABASE_URL: URL_ },
    encoding: "utf8",
  });
  const lines = out.trim().split("\n");
  assert.equal(lines[0], "::add-mask::s3cretPass");
  assert.ok(!lines.slice(1).join("\n").includes("s3cretPass"));
  assert.ok(!out.includes("uselibpqcompat"));
  const written = fs.readFileSync(envFile, "utf8");
  assert.match(written, /^PGHOST=aws-0-us-west-2\.pooler\.supabase\.com$/m);
  assert.match(written, /^PGPASSWORD=s3cretPass$/m);
  assert.match(written, /^PGSSLMODE=require$/m);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the script refuses outside GitHub Actions", () => {
  assert.throws(() =>
    execFileSync(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH, PROD_DATABASE_URL: URL_ }, stdio: "pipe" }),
  );
});
