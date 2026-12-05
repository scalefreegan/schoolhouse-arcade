import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { GuestWallError, guestOpen, guestReply, guestWallUp, refuseIfGuest, setGuestWall } from "./guest.ts";
import type { AnswerInput, GameRules, PlayConfig, Settled } from "./play.ts";
import { RULES } from "./rules.ts";

// A guest plays with nothing sent and nothing kept (CLAUDE.md, "Going
// hosted"). The wall: the one fetch to the server asks refuseIfGuest() first.

test("the wall refuses every request while a guest plays, and only then", () => {
  setGuestWall(false);
  assert.equal(guestWallUp(), false);
  assert.doesNotThrow(() => refuseIfGuest("/api/players"));
  setGuestWall(true);
  for (const path of ["/api/players", "/api/plays/start", "/api/plays", "/api/plays/progress?player=guest&game=comet-cards", "/api/plays/board", "/api/counter", "/api/me", "/api/grownup"]) {
    assert.throws(() => refuseIfGuest(path), GuestWallError, path);
  }
  setGuestWall(false);
  assert.doesNotThrow(() => refuseIfGuest("/api/players"));
});

const SRC = new URL("../src/", import.meta.url).pathname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test("the browser has one fetch to the server, and it asks the wall before anything else", () => {
  const client = readFileSync(join(SRC, "api/client.ts"), "utf8");
  const api = client.slice(client.indexOf("export async function api<"));
  const body = api.slice(0, api.indexOf("\n}\n"));
  const wall = body.indexOf("refuseIfGuest(");
  assert.ok(wall > 0, "api() calls refuseIfGuest");
  assert.ok(wall < body.indexOf("signedIn()"), "before reading the session");
  assert.ok(wall < body.indexOf("fetch("), "before the fetch");
  // The other fetch in the client is for what is not JSON (a spoken clip of
  // the arcade's own), and asks the wall first too.
  const raw = client.slice(client.indexOf("export async function apiFetch("));
  const rawBody = raw.slice(0, raw.indexOf("\n}\n"));
  assert.ok(rawBody.indexOf("refuseIfGuest(") > 0 && rawBody.indexOf("refuseIfGuest(") < rawBody.indexOf("signedIn()") && rawBody.indexOf("refuseIfGuest(") < rawBody.indexOf("fetch("), "apiFetch() asks the wall before the session and the fetch");
  assert.equal(client.split(/\bfetch\(/).length - 1, 2, "and there is no third fetch in the client");
  // No other way out: speech.ts fetches static files itself, and anything of
  // the server's through apiFetch(); it names no route of its own.
  const fetching = files(SRC).filter((f) => /\bfetch\(|XMLHttpRequest|sendBeacon|EventSource|WebSocket/.test(readFileSync(f, "utf8")));
  assert.deepEqual(fetching.map((f) => f.slice(SRC.length)).sort(), ["api/client.ts", "speech.ts"]);
  assert.doesNotMatch(readFileSync(join(SRC, "speech.ts"), "utf8"), /["'`]\/api/);
});

/** Rules that score each right answer a point and give a star for 3 right. */
const toy: GameRules = {
  levels: [
    { id: "one", title: "One", blurb: "" },
    { id: "two", title: "Two", blurb: "" },
    { id: "three", title: "Three", blurb: "" },
  ],
  modes: [{ id: "play", title: "Play", blurb: "", board: "score" }],
  skills: [{ id: "easy", title: "Easy", blurb: "" }],
  settle(_config: PlayConfig, answers: AnswerInput[]): Settled {
    const judged = answers.map((a) => ({ ...a, correct: a.given === 1 }));
    const right = judged.filter((a) => a.correct).length;
    return { answers: judged, score: right, right, wrong: judged.length - right, bestCombo: right, timeMs: 1000, finished: true, stars: right >= 3 ? 1 : 0, board: "score" };
  },
  pay: () => 99,
};

const config = { level: "one", mode: "play", skill: "easy" };
const right = (n: number): AnswerInput[] => Array.from({ length: n }, () => ({ fact: "x", given: 1, ms: 500 }));

test("a guest starts on the first level, as a new player", () => {
  assert.deepEqual(guestOpen(toy, {}), ["one"]);
});

test("a guest's round: the rules' score, no tickets, no badges, no table; a star opens the next level for the visit", () => {
  const first = guestReply(toy, config, right(2), {});
  assert.equal(first.reply.score, 2);
  assert.deepEqual([first.reply.starsBefore, first.reply.starsAfter, first.reply.opened], [0, 0, null]);
  assert.deepEqual(first.reply.tickets, { lines: [], total: 0, balance: 0 }, "pay() is never asked");
  assert.deepEqual(first.reply.badges, []);
  assert.deepEqual(first.reply.board, { kind: null, rows: [] });
  assert.equal(first.reply.rank, null);
  assert.deepEqual(first.stars, {});

  const second = guestReply(toy, config, right(3), first.stars);
  assert.deepEqual([second.reply.starsBefore, second.reply.starsAfter, second.reply.opened], [0, 1, "two"]);
  assert.deepEqual(guestOpen(toy, second.stars), ["one", "two"]);

  // A worse round keeps the star, and opens nothing new.
  const third = guestReply(toy, config, right(0), second.stars);
  assert.deepEqual([third.reply.starsBefore, third.reply.starsAfter, third.reply.opened], [1, 1, null]);
  assert.deepEqual(third.stars, { one: 1 });
});

test("a round the rules refuse is refused for a guest too", () => {
  assert.throws(() => guestReply(RULES["comet-cards"], { level: "no-such-level", mode: "practice", skill: "easy" }, [], {}));
});
