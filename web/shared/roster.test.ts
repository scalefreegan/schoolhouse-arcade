import assert from "node:assert/strict";
import { test } from "node:test";
import { CHARACTERS, PLAYER_NAME_MAX } from "./avatars.ts";
import { MAX_PLAYERS, looksFor, rosterFault, rosterFrom } from "./roster.ts";

test("rosterFrom takes a name a line, or commas; cleans each; and sets aside what is too long", () => {
  assert.deepEqual(rosterFrom("Pip\n  Max \n\nRoo  B,Zed;Kit\r\n"), { names: ["Pip", "Max", "Roo B", "Zed", "Kit"], bad: [] });
  assert.deepEqual(rosterFrom(""), { names: [], bad: [] });
  assert.deepEqual(rosterFrom(" \n , \n"), { names: [], bad: [] });
  const long = "X".repeat(PLAYER_NAME_MAX + 1);
  assert.deepEqual(rosterFrom(`Pip\n${long}\nMax`), { names: ["Pip", "Max"], bad: [long] });
  // Two children with one name are two players.
  assert.deepEqual(rosterFrom("Sam\nSam").names, ["Sam", "Sam"]);
});

test("looksFor gives every player of a full arcade a look of their own, the first twelve each a different character", () => {
  const looks = looksFor(MAX_PLAYERS);
  assert.equal(looks.length, MAX_PLAYERS);
  assert.equal(new Set(looks.map((l) => `${l.avatar}/${l.colour}`)).size, MAX_PLAYERS);
  assert.equal(new Set(looks.slice(0, CHARACTERS.length).map((l) => l.avatar)).size, CHARACTERS.length);
  for (const l of looks) assert.ok(CHARACTERS.find((c) => c.id === l.avatar)?.colours.includes(l.colour), `${l.avatar}/${l.colour}`);
  assert.deepEqual(looksFor(0), []);
});

test("looksFor leaves alone the looks players already have (an old id and no colour included), until none are left", () => {
  // nova is zib in pink; rex with no colour is rex in its first, green.
  const taken = [{ avatar: "nova", colour: null }, { avatar: "rex", colour: null }, { avatar: "bolt", colour: "gold" }];
  const looks = looksFor(20, taken).map((l) => `${l.avatar}/${l.colour}`);
  for (const t of ["zib/pink", "rex/green", "bolt/gold"]) assert.ok(!looks.includes(t), t);
  // All 72 asked for with three taken: the taken three come last, and nothing is missing.
  const all = looksFor(72, taken).map((l) => `${l.avatar}/${l.colour}`);
  assert.equal(new Set(all).size, 72);
  assert.deepEqual(new Set(all.slice(-3)), new Set(["zib/pink", "rex/green", "bolt/gold"]));
  assert.equal(looksFor(73, taken).length, 73);
});

test("rosterFault says why a roster cannot be added: a name too long, no names, or no room", () => {
  assert.equal(rosterFault(rosterFrom("Pip\nMax"), 0), null);
  assert.match(rosterFault(rosterFrom("Pip\nChristopher"), 0)!, /Too long: Christopher/);
  assert.match(rosterFault(rosterFrom(" "), 0)!, /name on each line/);
  const thirty = Array.from({ length: 30 }, (_, i) => `P${i}`).join("\n");
  assert.equal(rosterFault(rosterFrom(thirty), MAX_PLAYERS - 30), null);
  assert.match(rosterFault(rosterFrom(thirty), MAX_PLAYERS - 29)!, /room for 29 more, and this is 30/);
  assert.match(rosterFault(rosterFrom("Pip"), MAX_PLAYERS)!, /Retire one/);
});
