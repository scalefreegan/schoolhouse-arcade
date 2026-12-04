import type { IncomingMessage, ServerResponse } from "node:http";
import { AVATAR_IDS, CHARACTERS, PLAYER_NAME_MAX, cleanPlayerName, colourFor } from "../shared/avatars.ts";
import type { Player, PlayerInput, PlayersReply } from "../shared/wire.ts";
import { createPlayer, listPlayers, updatePlayer, type PlayerRow } from "../../scripts/db/players.ts";
import { arcadeOf } from "./arcade.ts";
import { rawDb } from "./db.ts";
import { HttpError, isUuid, methodNotAllowed, pathSegments, readJsonBody, sendJson } from "./http.ts";

// /api/players: who is on the "Who is playing?" screen: the arcade's players (arcade.ts).
//   GET   /api/players        everyone
//   POST  /api/players        a new player { name, avatar, colour? }
//   PATCH /api/players/<id>   a new name, or a new character { avatar, colour? }

/** More players than this in one arcade is a mistake (a stuck button), not a family. */
export const MAX_PLAYERS = 12;

export function toPlayer(row: PlayerRow): Player {
  return { id: row.id, name: row.name, avatar: row.avatar, colour: row.colour };
}

function nameFrom(body: PlayerInput): string {
  const name = cleanPlayerName(body.name);
  if (!name) throw new HttpError(400, `A player needs a name of 1 to ${PLAYER_NAME_MAX} letters.`);
  return name;
}

/**
 * A character and its colour, as sent together. No colour is its own look.
 * `current`: only today's characters, never an old id (what a grown-up may set).
 */
function lookFrom(body: PlayerInput, current = false): { avatar: string; colour: string | null } {
  const known = current ? CHARACTERS.some((c) => c.id === body.avatar) : typeof body.avatar === "string" && AVATAR_IDS.includes(body.avatar);
  if (typeof body.avatar !== "string" || !known) throw new HttpError(400, "Pick one of the characters.");
  const colour = colourFor(body.avatar, body.colour);
  if (colour === undefined) throw new HttpError(400, "Pick one of that character's colours.");
  return { avatar: body.avatar, colour };
}

/** A change to a player as sent: a new name, a new look (character and colour together), or both. */
export function patchFrom(body: PlayerInput, current = false): { name?: string; look?: { avatar: string; colour: string | null } } {
  if (body.avatar === undefined && body.colour !== undefined) throw new HttpError(400, "A colour comes with its character.");
  if (body.name === undefined && body.avatar === undefined) throw new HttpError(400, "Send a new name or a character.");
  return { ...(body.name === undefined ? {} : { name: nameFrom(body) }), ...(body.avatar === undefined ? {} : { look: lookFrom(body, current) }) };
}

export async function handlePlayers(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const db = rawDb();
  const arcade = await arcadeOf(req, db);
  const [id, ...rest] = pathSegments(req);
  if (id === undefined) {
    if (req.method === "GET") {
      sendJson(res, 200, { players: (await listPlayers(db, arcade)).map(toPlayer) } satisfies PlayersReply);
      return;
    }
    if (req.method !== "POST") return methodNotAllowed(res, "GET, POST");
    const body = await readJsonBody<PlayerInput>(req);
    const input = { name: nameFrom(body), ...lookFrom(body) };
    if ((await listPlayers(db, arcade)).length >= MAX_PLAYERS) throw new HttpError(409, `The arcade holds ${MAX_PLAYERS} players. A grown-up can retire one to make room.`);
    sendJson(res, 201, toPlayer(await createPlayer(db, arcade, input)));
    return;
  }
  if (rest.length || !isUuid(id)) throw new HttpError(404, "no such player");
  if (req.method !== "PATCH") return methodNotAllowed(res, "PATCH");
  const body = await readJsonBody<PlayerInput>(req);
  if (body.avatar === undefined && body.colour !== undefined) throw new HttpError(400, "A colour comes with its character.");
  // A player's own change may send nothing new; it answers with the player as they are.
  const patch = body.name === undefined && body.avatar === undefined ? {} : patchFrom(body);
  const row = await updatePlayer(db, arcade, id, patch);
  if (!row) throw new HttpError(404, "no such player");
  sendJson(res, 200, toPlayer(row));
}
