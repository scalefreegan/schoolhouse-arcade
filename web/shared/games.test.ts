import assert from "node:assert/strict";
import { test } from "node:test";
import { ART } from "../src/sprites/art.ts";
import { GAMES, GROUPS, SUPPORT_EMAIL, gamesIn, groupById, suggestHref } from "./games.ts";

test("every game stands in one group of the floor, and every group has a game", () => {
  const ids: string[] = GROUPS.map((g) => g.id);
  for (const g of GAMES) assert.ok(ids.includes(g.group), `${g.id} has no group`);
  for (const group of GROUPS) assert.ok(gamesIn(group.id).length > 0, `${group.id} is empty`);
  assert.equal(GROUPS.flatMap((g) => gamesIn(g.id)).length, GAMES.length);
});

test("the floor is Math, then Reading; Comet Cards is the math game", () => {
  assert.deepEqual(
    GROUPS.map((g) => g.title),
    ["Math", "Reading"],
  );
  assert.deepEqual(
    gamesIn("math").map((g) => g.id),
    ["comet-cards"],
  );
  assert.deepEqual(
    gamesIn("reading").map((g) => g.id),
    ["sound-machine", "rhyme-time", "sight-word-sprint", "word-families", "spelling-hive"],
  );
});

test("each group's door has a drawing, and a floor address names a group or nothing", () => {
  for (const g of GROUPS) assert.ok(g.sprite in ART, `${g.id}: no sprite ${g.sprite}`);
  assert.equal(groupById("math")?.title, "Math");
  assert.equal(groupById("reading")?.title, "Reading");
  assert.equal(groupById("prizes"), undefined);
  assert.equal(groupById(undefined), undefined);
});

test("a suggestion is a mailto to the support address, with a subject", () => {
  const url = new URL(suggestHref());
  assert.equal(url.protocol, "mailto:");
  assert.equal(url.pathname, SUPPORT_EMAIL);
  assert.equal(url.searchParams.get("subject"), "A game for Schoolhouse Arcade");
  assert.ok(url.searchParams.get("body"));
});
