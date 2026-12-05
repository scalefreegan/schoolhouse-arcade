import assert from "node:assert/strict";
import { test } from "node:test";
import type { ErrorReply } from "../shared/wire.ts";
import { createPlayer } from "../../scripts/db/players.ts";
import { homeArcade } from "../../scripts/db/arcades.ts";
import { freshDb } from "../../scripts/tests/testdb.mjs";
import { wrap } from "./api.ts";
import { errorLine, logError, newRef, pathOnly, type ErrorLine } from "./errlog.ts";
import { HttpError } from "./http.ts";
import { request } from "./testhttp.ts";

// The server's error log: what a 500 writes down, and above all what it
// does not. A database error carries the values of the query that failed.

const APP = { host: "localhost:38900", "x-schoolhouse-arcade": "1" };
const SECRET = "PIPSECRET";

/** A real failed query through Drizzle, with a child's name among its values. */
async function failedInsert(t: { after: (fn: () => unknown) => void }): Promise<unknown> {
  const fresh = await freshDb();
  t.after(fresh.close);
  const arcade = (await homeArcade(fresh.db))!;
  // A check the database refuses: an avatar is not null.
  return createPlayer(fresh.db, arcade, { name: SECRET, avatar: null as unknown as string, colour: `${SECRET}-colour` }).then(
    () => assert.fail("the insert should have failed"),
    (e: unknown) => e,
  );
}

test("a failed query is logged with its SQL, its code and its table, and never with a value it was given", async (t) => {
  const e = await failedInsert(t);
  // The error itself does hold the name: that is why it is never logged whole.
  assert.ok(JSON.stringify([String(e), (e as { params?: unknown }).params, String((e as { cause?: unknown }).cause)]).includes(SECRET));
  const line = errorLine({ method: "POST", url: `/api/players?name=${SECRET}` }, e, "abcd1234", 500, new Date("2026-12-05T10:00:00Z"));
  const written = JSON.stringify(line);
  assert.ok(!written.includes(SECRET), written);
  assert.deepEqual([line.at, line.ref, line.method, line.path, line.status], ["2026-12-05T10:00:00.000Z", "abcd1234", "POST", "/api/players", 500]);
  const [outer, cause] = line.errors;
  assert.match(outer.query ?? "", /insert into "players"/);
  assert.match(outer.query ?? "", /\$1/);
  assert.equal(outer.message, undefined, "Drizzle's message is the query and its values together");
  assert.equal(cause.code, "23502");
  assert.equal(cause.table, "players");
  assert.equal(cause.column, "avatar");
  assert.match(cause.message ?? "", /null value in column/);
  assert.ok(line.errors.some((p) => p.stack?.every((f) => f.startsWith("at "))));
});

test("a database message is cut at the first value it quotes; detail, hint and where are never read", () => {
  const pg = (message: string, more: Record<string, unknown> = {}) => Object.assign(new Error(message), { severity: "ERROR", code: "22P02", routine: "string_to_uuid", ...more });
  const said = (e: unknown) => errorLine({ method: "GET", url: "/x" }, e, "r").errors[0];
  assert.equal(said(pg(`invalid input syntax for type uuid: "${SECRET}"`)).message, 'invalid input syntax for type uuid: "…"');
  assert.equal(said(pg(`value too long for type character varying(10)`)).message, "value too long for type character varying(…)");
  const dup = said(pg('duplicate key value violates unique constraint "plays_round"', { code: "23505", detail: `Key (name)=(${SECRET}) already exists.`, hint: SECRET, where: SECRET, constraint: "plays_round", table: "plays" }));
  assert.deepEqual([dup.message, dup.code, dup.constraint, dup.table], ['duplicate key value violates unique constraint "plays_round"', "23505", "plays_round", "plays"]);
  assert.ok(!JSON.stringify(dup).includes(SECRET));
});

test("any other error keeps its name, code and a short message; causes are followed, not for ever; anything can be thrown", () => {
  const net = Object.assign(new Error("getaddrinfo ENOTFOUND base"), { code: "ENOTFOUND", syscall: "getaddrinfo", hostname: "base" });
  const outer = new TypeError("x".repeat(1000), { cause: net });
  const line = errorLine({ method: "GET", url: "/api/me" }, outer, "r");
  assert.deepEqual(line.errors.map((p) => [p.name, p.code, p.syscall]), [["TypeError", undefined, undefined], ["Error", "ENOTFOUND", "getaddrinfo"]]);
  assert.ok(line.errors[0].message!.length <= 301);
  assert.ok(!("hostname" in line.errors[1]));
  const loop: { name: string; cause?: unknown } = { name: "Loop" };
  loop.cause = loop;
  assert.equal(errorLine({}, loop, "r").errors.length, 1);
  const deep = new Error("1", { cause: new Error("2", { cause: new Error("3", { cause: new Error("4", { cause: new Error("5") }) }) }) });
  assert.equal(errorLine({}, deep, "r").errors.length, 4);
  for (const thrown of [undefined, null, "a string", 7, {}]) assert.equal(errorLine({}, thrown, "r").errors.length, 1, String(thrown));
  assert.deepEqual([errorLine({}, undefined, "r").method, errorLine({}, undefined, "r").path], ["?", "/"]);
});

test("a value on lines of its own, shaped like a stack frame, is still not logged: the stack is read after the message", async (t) => {
  const fresh = await freshDb();
  t.after(fresh.close);
  const arcade = (await homeArcade(fresh.db))!;
  const sly = `x\n    at ${SECRET} (file:///app/secret.ts:1:2)`;
  const e = await createPlayer(fresh.db, arcade, { name: sly, avatar: null as unknown as string, colour: null }).then(() => assert.fail("should fail"), (err: unknown) => err);
  assert.ok(String((e as Error).stack).includes(SECRET), "the stack does hold it");
  const line = errorLine({ method: "POST", url: "/players" }, e, "r");
  assert.ok(!JSON.stringify(line).includes(SECRET), JSON.stringify(line));
  assert.ok(line.errors.some((p) => p.stack?.length), "and the real frames are still there");
  // The same for an error made by hand whose stack does not repeat its message.
  const odd = Object.assign(new Error("m"), { stack: `Error: other\nat ${SECRET}\n    at real (file:///app/a.ts:3:4)\n    at file:///app/b.ts:5:6` });
  assert.deepEqual(errorLine({}, odd, "r").errors[0].stack, ["at real (file:///app/a.ts:3:4)", "at file:///app/b.ts:5:6"]);
});

test("errorLine never throws, whatever was thrown: an error whose properties throw when read is logged as unreadable", () => {
  const trap = new Proxy({}, { get: () => { throw new Error("no"); }, has: () => { throw new Error("no"); } });
  const getter = { get name(): string { throw new Error("no"); } };
  const cause = { name: "Outer", get cause(): unknown { throw new Error("no"); } };
  for (const thrown of [trap, getter, cause]) {
    const line = errorLine({ method: "GET", url: "/x?y=1" }, thrown, "r");
    assert.deepEqual([line.ref, line.path, line.errors.at(-1)?.name], ["r", "/x", "unreadable"]);
    assert.doesNotThrow(() => JSON.stringify(line));
  }
  const badReq = { get method(): string { throw new Error("no"); }, url: "/x" };
  assert.deepEqual([errorLine(badReq, new Error("e"), "r").method, errorLine(badReq, new Error("e"), "r").path], ["?", "/"]);
});

test("pathOnly drops the query string and the fragment; a reference is eight hex digits, new each time", () => {
  assert.equal(pathOnly("/api/counter?player=1234"), "/api/counter");
  assert.equal(pathOnly("/api/me/invite?token=abc#x"), "/api/me/invite");
  assert.equal(pathOnly(undefined), "/");
  assert.equal(pathOnly("?x=1"), "/");
  const refs = new Set(Array.from({ length: 50 }, newRef));
  assert.equal(refs.size, 50);
  for (const r of refs) assert.match(r, /^[0-9a-f]{8}$/);
});

test("logError writes one line of JSON, and a writer that throws does not throw again", () => {
  const out: string[] = [];
  const line = errorLine({ method: "GET", url: "/x" }, new Error("boom"), "r");
  logError(line, (s) => out.push(s));
  assert.equal(out.length, 1);
  assert.ok(!out[0].includes("\n"));
  assert.deepEqual((JSON.parse(out[0].replace("[schoolhouse-arcade] ", "")) as ErrorLine).ref, "r");
  assert.doesNotThrow(() => logError(line, () => { throw new Error("disk full"); }));
});

test("wrap() logs a thrown error once, by path, and answers 500 with the reference that finds it; an HttpError is not logged", async (t) => {
  const e = await failedInsert(t);
  const logged = t.mock.method(console, "error", () => {});
  const sent = await request<ErrorReply>(wrap(() => { throw e; }), "POST", `/players?name=${SECRET}`, { name: SECRET }, APP);
  assert.equal(sent.status, 500);
  assert.equal(logged.mock.callCount(), 1);
  assert.equal(logged.mock.calls[0].arguments.length, 1, "one string: never the error object");
  const written = String(logged.mock.calls[0].arguments[0]);
  assert.ok(!written.includes(SECRET), written);
  const line = JSON.parse(written.replace("[schoolhouse-arcade] ", "")) as ErrorLine;
  assert.deepEqual([line.method, line.path, line.status], ["POST", "/players", 500]);
  assert.match(sent.body.error, new RegExp(`\\(ref ${line.ref}\\)$`));
  assert.ok(!sent.body.error.includes(SECRET));

  // Something thrown that cannot even be read still gets its 500 and its line.
  const trap = new Proxy({}, { get: () => { throw new Error("no"); }, has: () => { throw new Error("no"); }, getPrototypeOf: () => Object.prototype });
  const odd = await request<ErrorReply>(wrap(() => { throw trap; }), "GET", "/players", undefined, APP);
  assert.equal(odd.status, 500);
  assert.match(odd.body.error, /\(ref [0-9a-f]{8}\)$/);
  assert.equal(logged.mock.callCount(), 2);
  logged.mock.resetCalls();

  const refused = await request<ErrorReply>(wrap(() => { throw new HttpError(409, "No room."); }), "POST", "/players", {}, APP);
  assert.deepEqual([refused.status, refused.body.error], [409, "No room."]);
  assert.equal(logged.mock.callCount(), 0, "a refusal we meant is not an error to log");
});
