import type { IncomingMessage, ServerResponse } from "node:http";
import { ARCADE_KINDS, MAX_OWNED_ARCADES, cleanArcadeName } from "../shared/arcades.ts";
import type { ArcadeSummary, MakeArcadeRequest, MeReply } from "../shared/wire.ts";
import { arcadesOf, createArcade } from "../../scripts/db/arcades.ts";
import { authOn, refuseHostedWithoutAuth, requireSession } from "./auth.ts";
import { rawDb } from "./db.ts";
import { HttpError, methodNotAllowed, pathSegments, readJsonBody, sendJson } from "./http.ts";

// /api/me: the grown-up signed in on this device, and their arcades. The
// only routes a signed-in grown-up with no arcade yet can use; the rest act
// in an arcade (arcade.ts).
//   GET  /api/me           who is signed in, and their arcades
//   POST /api/me/arcades   make an arcade, owned by them { kind, name, schoolConfirmed? }
// With sign-in off (the Mac at home), GET says so and nothing can be made.

const OFF: MeReply = { auth: false, user: null, arcades: [] };

export async function handleMe(req: IncomingMessage, res: ServerResponse): Promise<void> {
  refuseHostedWithoutAuth();
  const [what, ...rest] = pathSegments(req);
  if (rest.length || (what !== undefined && what !== "arcades")) throw new HttpError(404, "no such route");
  if (what === undefined) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    if (!authOn()) return sendJson(res, 200, OFF);
  } else if (req.method !== "POST") return methodNotAllowed(res, "POST");
  if (!authOn()) throw new HttpError(404, "Sign-in is not on here.");

  const db = rawDb();
  const session = await requireSession(req);
  const mine = (): Promise<ArcadeSummary[]> => arcadesOf(db, session.userId).then((rows) => rows.map((a) => ({ id: a.id, kind: a.kind, name: a.name, role: a.role, pinSet: a.pinSet })));

  if (what === undefined) return sendJson(res, 200, { auth: true, user: { id: session.userId, email: session.email }, arcades: await mine() } satisfies MeReply);

  const body = await readJsonBody<Partial<MakeArcadeRequest>>(req);
  const kind = ARCADE_KINDS.find((k) => k === body.kind);
  if (!kind) throw new HttpError(400, "Is it for a family or a class?");
  const name = cleanArcadeName(body.name);
  if (!name) throw new HttpError(400, "Give the arcade a name.");
  // A teacher says their school allows it: under the US children's privacy
  // rule (COPPA) a school may consent for its pupils. Only that, and when, is kept.
  if (kind === "classroom" && body.schoolConfirmed !== true) throw new HttpError(400, "A class arcade needs your school's OK.");
  const owned = (await mine()).filter((a) => a.role === "owner");
  if (owned.length >= MAX_OWNED_ARCADES) throw new HttpError(409, `You have ${MAX_OWNED_ARCADES} arcades already.`);
  const made = await createArcade(db, { kind, name, owner: session.userId, schoolConfirmed: kind === "classroom" });
  return sendJson(res, 201, { id: made.id, kind: made.kind, name: made.name, role: "owner", pinSet: false } satisfies ArcadeSummary);
}
