import { randomBytes } from "node:crypto";

// What the server writes down when a route throws something it did not mean
// to (a 500): one line of JSON, so the host's log viewer (Vercel's) can find
// it by path, by the database's error code or by the reference the screen
// showed.
//
// The rule is what it leaves out. A thrown database error carries the failed
// query's parameters, and those are a child's name, an answer, a PIN's hash:
// so never the error object itself, never a request body, a header, a query
// string or a parameter. What is kept is written by this code or by the
// database about its own schema: the SQL text with its $1 placeholders, the
// error's code, the table and constraint it names, and where in our code it
// was thrown.

export interface ErrorLine {
  at: string;
  /** The reference the client was shown, to find this line by. */
  ref: string;
  method: string;
  /** The path as the route saw it, without its query string. */
  path: string;
  status: number;
  /** The error and what caused it, outermost first. */
  errors: ErrorPart[];
}

export interface ErrorPart {
  name: string;
  /** Postgres's SQLSTATE ("23505"), or Node's ("ECONNRESET", "ENOTFOUND"). */
  code?: string;
  message?: string;
  /** The statement that failed, as text with placeholders: never its values. */
  query?: string;
  table?: string;
  column?: string;
  constraint?: string;
  routine?: string;
  syscall?: string;
  /** Where it was thrown: file and line, top frames only. */
  stack?: string[];
}

const MAX_TEXT = 300;
const MAX_QUERY = 600;
const MAX_CAUSES = 4;
const MAX_FRAMES = 8;

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);
const text = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** A new reference: short enough to read out, random enough to find one line. */
export function newRef(): string {
  return randomBytes(4).toString("hex");
}

/** The path of a request's URL, without its query string (ids and tokens ride there). */
export function pathOnly(url: string | undefined): string {
  const path = (url ?? "/").split(/[?#]/, 1)[0] || "/";
  return cut(path, MAX_TEXT);
}

/**
 * A database error says what it was given: `invalid input syntax for type
 * uuid: "…"`, `Key (name)=(…) already exists`. Its message is kept up to
 * the first value it quotes; `detail`, `where` and `hint` are never read.
 */
function databaseMessage(message: string): string {
  return cut(message.replace(/: ".*$/s, ': "…"').replace(/\(.*$/s, "(…)"), MAX_TEXT);
}

/**
 * The frames of a stack ("at fn (file:line:col)"), never the lines before
 * them: a stack begins with the message, and a failed query's message is its
 * values, on as many lines as they have. So the message is cut off first,
 * and of what is left only lines shaped like a frame are kept.
 */
function frames(stack: unknown, message: unknown): string[] | undefined {
  if (typeof stack !== "string") return undefined;
  const from = typeof message === "string" && message && stack.includes(message) ? stack.lastIndexOf(message) + message.length : 0;
  const at = stack
    .slice(from)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^at .*(:\d+:\d+\)?|\(<anonymous>\)|\(native\))$/.test(l))
    .slice(0, MAX_FRAMES)
    .map((l) => cut(l, MAX_TEXT));
  return at.length ? at : undefined;
}

function part(e: unknown): ErrorPart {
  if (typeof e !== "object" || e === null) return { name: typeof e };
  const o = e as Record<string, unknown>;
  const name = text(o.name) ?? "Error";
  const out: ErrorPart = { name };
  const code = text(o.code);
  if (code) out.code = cut(code, 40);
  // A failed query, as Drizzle throws it (and as PGlite's own error also
  // carries it): the statement and its parameters. The statement has only
  // placeholders and is kept; Drizzle's message is both together and is not.
  const query = text(o.query);
  const withParams = query !== undefined && "params" in o;
  // Postgres's own error (node-postgres, PGlite): it has a severity and a five-character code.
  const fromDatabase = text(o.severity) !== undefined || (code !== undefined && /^[0-9A-Z]{5}$/.test(code) && "routine" in o);
  if (withParams) out.query = cut(query, MAX_QUERY);
  const m = text(o.message);
  if (m && fromDatabase) out.message = databaseMessage(m);
  else if (m && !withParams) out.message = cut(m, MAX_TEXT);
  if (fromDatabase) {
    for (const k of ["table", "column", "constraint", "routine"] as const) {
      const v = text(o[k]);
      if (v) out[k] = cut(v, 80);
    }
  }
  const syscall = text(o.syscall);
  if (syscall) out.syscall = cut(syscall, 40);
  const stack = frames(o.stack, o.message);
  if (stack) out.stack = stack;
  return out;
}

/**
 * The line for one request that ended in something thrown. Never throws
 * itself, whatever was thrown (an object whose properties throw when read):
 * this runs where the reply is still to be sent, and what cannot be read is
 * logged as that.
 */
export function errorLine(req: { method?: string; url?: string }, e: unknown, ref: string, status = 500, now = new Date()): ErrorLine {
  const errors: ErrorPart[] = [];
  try {
    let next: unknown = e;
    const seen = new Set<unknown>();
    while (next !== undefined && next !== null && errors.length < MAX_CAUSES && !seen.has(next)) {
      seen.add(next);
      errors.push(part(next));
      next = typeof next === "object" ? (next as { cause?: unknown }).cause : undefined;
    }
    if (!errors.length) errors.push({ name: e === null ? "null" : "undefined" });
  } catch {
    errors.push({ name: "unreadable" });
  }
  let method = "?";
  let path = "/";
  try {
    method = cut(String(req.method ?? "?"), 10);
    path = pathOnly(req.url);
  } catch {
    /* as above */
  }
  return { at: now.toISOString(), ref, method, path, status, errors };
}

/** Write the line where the host collects it (stderr). Never throws: logging must not turn one failure into two. */
export function logError(line: ErrorLine, write: (s: string) => void = (s) => console.error(s)): void {
  try {
    write(`[schoolhouse-arcade] ${JSON.stringify(line)}`);
  } catch {
    /* nothing more to do */
  }
}
