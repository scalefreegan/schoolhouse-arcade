import type { IncomingMessage, ServerResponse } from "node:http";
import { apiDispatch } from "./api.ts";

// The hosted API: one Vercel Node function serving every route under /api,
// with the dispatch, wall and envelope the dev server uses (api.ts).
// scripts/vercel-build.mjs bundles this file into the Build Output API's
// functions/api.func, and routes every /api path to it with the request's
// own URL. Vercel's request helpers are off (.vc-config.json), so the
// request is a plain Node stream and readJsonBody() reads it as in dev. The
// database is the pool in db.ts, in its hosted shape (poolConfig()); no boot
// check runs here: migrations reach production from CI before the code that
// needs them.

const api = apiDispatch();

export default function handler(req: IncomingMessage, res: ServerResponse): void | Promise<void> {
  return api(req, res);
}
