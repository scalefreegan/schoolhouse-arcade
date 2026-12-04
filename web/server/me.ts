import type { IncomingMessage, ServerResponse } from "node:http";
import { MAX_MEMBERS, MAX_OWNED_ARCADES, cleanArcadeName, cleanMemberName } from "../shared/arcades.ts";
import type { ArcadeSummary, InvitePeek, JoinRequest, MakeArcadeRequest, MeReply } from "../shared/wire.ts";
import { acceptInvite, arcadesOf, createArcade, inviteFor } from "../../scripts/db/arcades.ts";
import { authOn, refuseHostedWithoutAuth, requireSession } from "./auth.ts";
import { rawDb } from "./db.ts";
import { HttpError, methodNotAllowed, pathSegments, readJsonBody, sendJson } from "./http.ts";
import { hashInviteToken, inviteToken } from "./members.ts";

// /api/me: the grown-up signed in on this device, and their arcades. The
// only routes a signed-in grown-up with no arcade yet can use; the rest act
// in an arcade (arcade.ts).
//   GET  /api/me           who is signed in, and their arcades
//   POST /api/me/arcades   make an arcade, owned by them { name, consent: true }
//   POST /api/me/invite    which arcade an invite is for { token }
//   POST /api/me/join      join that arcade { token, name, consent: true }
// With sign-in off (the Mac at home), GET says so and nothing can be made.
// An invite's token travels in a body, never in an address: addresses are logged.

const OFF: MeReply = { auth: false, user: null, arcades: [] };
const POSTS = ["arcades", "invite", "join"];
const GONE = "That invite has been used, cancelled or has run out. Ask for a new one.";

export async function handleMe(req: IncomingMessage, res: ServerResponse): Promise<void> {
  refuseHostedWithoutAuth();
  const [what, ...rest] = pathSegments(req);
  if (rest.length || (what !== undefined && !POSTS.includes(what))) throw new HttpError(404, "no such route");
  if (what === undefined) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    if (!authOn()) return sendJson(res, 200, OFF);
  } else if (req.method !== "POST") return methodNotAllowed(res, "POST");
  if (!authOn()) throw new HttpError(404, "Sign-in is not on here.");

  const db = rawDb();
  const session = await requireSession(req);
  const mine = (): Promise<ArcadeSummary[]> => arcadesOf(db, session.userId).then((rows) => rows.map((a) => ({ id: a.id, kind: a.kind, name: a.name, role: a.role, pinSet: a.pinSet })));

  if (what === undefined) return sendJson(res, 200, { auth: true, user: { id: session.userId, email: session.email }, arcades: await mine() } satisfies MeReply);

  if (what === "invite" || what === "join") {
    const body = await readJsonBody<Partial<JoinRequest>>(req);
    const token = inviteToken(body.token);
    if (!token) throw new HttpError(404, GONE, "invite_gone");
    if (what === "invite") {
      const invite = await inviteFor(db, hashInviteToken(token));
      if (!invite) throw new HttpError(404, GONE, "invite_gone");
      return sendJson(res, 200, { arcade: invite.name, expiresAt: invite.expiresAt.toISOString() } satisfies InvitePeek);
    }
    const name = cleanMemberName(body.name);
    if (!name) throw new HttpError(400, "Say what the family should call you.");
    if (body.consent !== true) throw new HttpError(400, "Tick the box to say you're an adult.");
    const result = await acceptInvite(db, { tokenHash: hashInviteToken(token), userId: session.userId, name, maxMembers: MAX_MEMBERS });
    if ("refused" in result) {
      if (result.refused === "full") throw new HttpError(409, `That arcade has ${MAX_MEMBERS} grown-ups already.`);
      throw new HttpError(404, GONE, "invite_gone");
    }
    const id = "joined" in result ? result.joined : result.already;
    const joined = (await mine()).find((a) => a.id === id);
    if (!joined) throw new HttpError(500, "Joined, but the arcade is not on your list.");
    return sendJson(res, "joined" in result ? 201 : 200, joined);
  }

  const body = await readJsonBody<Partial<MakeArcadeRequest>>(req);
  const name = cleanArcadeName(body.name);
  if (!name) throw new HttpError(400, "Give the arcade a name.");
  // Whoever makes an arcade ticks "I'm an adult." Only that, and when, is kept.
  if (body.consent !== true) throw new HttpError(400, "Tick the box to say you're an adult.");
  const owned = (await mine()).filter((a) => a.role === "owner");
  if (owned.length >= MAX_OWNED_ARCADES) throw new HttpError(409, `You have ${MAX_OWNED_ARCADES} arcades already.`);
  const made = await createArcade(db, { kind: "household", name, owner: session.userId, consent: true });
  return sendJson(res, 201, { id: made.id, kind: made.kind, name: made.name, role: "owner", pinSet: false } satisfies ArcadeSummary);
}
