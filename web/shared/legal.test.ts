import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { SUPPORT_EMAIL } from "./games.ts";
import { BACKUP_DAYS, LEGAL, LEGAL_PAGES, LEGAL_UPDATED, PRIVACY, SOURCE_URL, TERMS, legalPath } from "./legal.ts";

const textOf = (doc: (typeof LEGAL)[keyof typeof LEGAL]): string => [doc.title, doc.lead, ...doc.sections.flatMap((s) => [s.title, ...s.body.flat()])].join("\n");

test("/privacy and /terms are the two pages, by their plain address; nothing else is", () => {
  assert.equal(legalPath("/privacy"), "privacy");
  assert.equal(legalPath("/terms"), "terms");
  assert.equal(legalPath("/privacy/"), "privacy");
  assert.equal(legalPath("/Terms"), "terms");
  for (const path of ["/", "", "/index.html", "/privacy/more", "/api/privacy", "/privacypolicy", "/assets/terms.js"]) assert.equal(legalPath(path), null, path);
});

test("hosted, a plain address is served the one page: nothing in the build's routes stops /privacy short of it", () => {
  // The SPA fallback in scripts/vercel-build.mjs: any path that is not a file
  // and not the API gets index.html, where router.ts turns /privacy into #/privacy.
  const build = fs.readFileSync(new URL("../../scripts/vercel-build.mjs", import.meta.url), "utf8");
  assert.match(build, /\{ src: "\^\/\(\.\*\)\$", dest: "\/index\.html" \}/);
});

test("both pages say who to write to and when they last changed, and carry no personal address", () => {
  assert.match(LEGAL_UPDATED, /^\d{4}-\d{2}-\d{2}$/);
  for (const page of LEGAL_PAGES) {
    const text = textOf(LEGAL[page]);
    assert.ok(text.includes(SUPPORT_EMAIL), `${page} names the support address`);
    const emails = text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [];
    assert.deepEqual([...new Set(emails)], [SUPPORT_EMAIL], `${page}: the support address is the only address`);
    for (const s of LEGAL[page].sections) assert.ok(s.title && s.body.length, `${page}: no empty section`);
  }
});

test("the privacy page names what is kept, what is not, each company that handles it, and how to take it or delete it", () => {
  const text = textOf(PRIVACY);
  for (const word of ["first name or nickname", "Supabase", "Vercel", "Resend", "Google", "GitHub", "no analytics", "guest", "Download a copy", "Delete this arcade", "Only adults sign in"]) assert.ok(text.includes(word), word);
  // The backup's life is the workflow's, not a number written twice.
  const workflow = fs.readFileSync(new URL("../../.github/workflows/backup.yml", import.meta.url), "utf8");
  assert.match(workflow, new RegExp(`retention-days: ${BACKUP_DAYS}\\b`));
  assert.ok(text.includes(`${BACKUP_DAYS} days`));
});

test("the terms say it is free, as it is, for adults, and where the code is", () => {
  const text = textOf(TERMS);
  for (const word of ["no warranty", "adult", "Affero", SOURCE_URL, "worth nothing outside it"]) assert.ok(text.includes(word), word);
});
