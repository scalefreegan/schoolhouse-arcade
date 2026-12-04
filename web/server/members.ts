import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { INVITE_DAYS, INVITE_TOKEN_RE, MAX_MEMBERS, MAX_OPEN_INVITES } from "../shared/arcades.ts";
import type { InviteSummary, MadeInvite, MembersReply } from "../shared/wire.ts";
import { addInvite, cancelInvite, membersOf, openInvites, removeMember, type InviteRow } from "../../scripts/db/arcades.ts";
import { arcadeOf, roleOf } from "./arcade.ts";
import { authOn, refuseHostedWithoutAuth, requireSession } from "./auth.ts";
import { rawDb } from "./db.ts";
import { HttpError, isUuid, methodNotAllowed, pathSegments, sendJson } from "./http.ts";
import { requirePin } from "./pin.ts";

// /api/members: the arcade's grown-ups, and inviting one more. Only its
// owner, signed in, with the arcade's PIN: an invited grown-up can hand over
// prizes (once told the PIN), and a child on a signed-in tablet must not be
// able to invite or remove anyone. Joining is /api/me/join (me.ts): the
// joiner is in no arcade yet.
//   GET    /api/members                the grown-ups and the open invites
//   POST   /api/members/invites        a new invite; its token is in the reply, once
//   DELETE /api/members/invites/<id>   cancel an open invite
//   DELETE /api/members/<userId>       take a grown-up out (never the owner)
// With sign-in off (the Mac at home) there are no accounts, so no routes.

/** A new invite token, and the hash that is all the database keeps. */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashInviteToken(token) };
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A token as sent, or null when it cannot be one (never looked up). */
export function inviteToken(raw: unknown): string | null {
  return typeof raw === "string" && INVITE_TOKEN_RE.test(raw) ? raw : null;
}

const toInvite = (i: InviteRow): InviteSummary => ({ id: i.id, createdAt: i.createdAt.toISOString(), expiresAt: i.expiresAt.toISOString() });

export async function handleMembers(req: IncomingMessage, res: ServerResponse): Promise<void> {
  refuseHostedWithoutAuth();
  if (!authOn()) throw new HttpError(404, "Sign-in is not on here.");
  const db = rawDb();
  const arcade = await arcadeOf(req, db);
  const { userId } = await requireSession(req);
  if ((await roleOf(req, db, arcade)) !== "owner") throw new HttpError(403, "Only the grown-up who made the arcade can do that.", "owner_only");
  await requirePin(db, arcade, req);

  const [what, id, ...rest] = pathSegments(req);
  if (rest.length) throw new HttpError(404, "no such route");

  if (what === undefined) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const members = (await membersOf(db, arcade)).map((m) => ({ userId: m.userId, role: m.role, name: m.name, you: m.userId === userId, since: m.createdAt.toISOString() }));
    return sendJson(res, 200, { members, invites: (await openInvites(db, arcade)).map(toInvite) } satisfies MembersReply);
  }

  if (what === "invites" && id === undefined) {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    if ((await openInvites(db, arcade)).length >= MAX_OPEN_INVITES) throw new HttpError(409, `There are ${MAX_OPEN_INVITES} invites waiting already. Cancel one first.`);
    if ((await membersOf(db, arcade)).length >= MAX_MEMBERS) throw new HttpError(409, `The arcade has ${MAX_MEMBERS} grown-ups already.`);
    const { token, hash } = newInviteToken();
    const made = await addInvite(db, { arcadeId: arcade, tokenHash: hash, createdBy: userId, expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 3600 * 1000) });
    return sendJson(res, 201, { ...toInvite(made), token } satisfies MadeInvite);
  }

  if (what === "invites") {
    if (req.method !== "DELETE") return methodNotAllowed(res, "DELETE");
    if (!isUuid(id) || !(await cancelInvite(db, arcade, id))) throw new HttpError(404, "no such invite");
    return sendJson(res, 200, { ok: true });
  }

  if (req.method !== "DELETE") return methodNotAllowed(res, "DELETE");
  if (what === userId) throw new HttpError(409, "You made the arcade, so you stay in it.");
  if (!isUuid(what) || !(await removeMember(db, arcade, what))) throw new HttpError(404, "no such grown-up");
  return sendJson(res, 200, { ok: true });
}
