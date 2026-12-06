import type { IncomingMessage, ServerResponse } from "node:http";
import { ARCADE_NAME_MAX, cleanArcadeName } from "../shared/arcades.ts";
import { gameById } from "../shared/games.ts";
import { openLevels } from "../shared/play.ts";
import { ADJUST_MAX, MAX_PRIZES, NOTE_MAX, cleanPrize, type PrizeFields } from "../shared/prizes.ts";
import { RULES } from "../shared/rules.ts";
import { MAX_PLAYERS } from "../shared/roster.ts";
import type { AdjustRequest, GrownupPlayer, GrownupReply, HearSpellingRequest, ImportSpellingRequest, LevelState, ShareSpellingRequest, OpenLevelRequest, PinState, PlayerInput, RedeemReply, RedeemRequest, RosterReply, RosterRequest, SaveSpellingRequest } from "../shared/wire.ts";
import { renameArcade } from "../../scripts/db/arcades.ts";
import { countPlayers, createPlayers, findPlayer, listPlayers, lockPlayer, retirePlayer, updatePlayer } from "../../scripts/db/players.ts";
import { openLevel, opensIn, opensOf, starsIn, starsOf } from "../../scripts/db/plays.ts";
import { PrizeRefused, createPrize, handOverPrize, listPrizes, recentHandOvers, retirePrize, updatePrize } from "../../scripts/db/prizes.ts";
import { addTickets, balanceOf, balances, recentLedger } from "../../scripts/db/tickets.ts";
import { deleteArcade, exportArcade } from "../../scripts/db/whole.ts";
import { arcadeOf, roleOf } from "./arcade.ts";
import { authOn } from "./auth.ts";
import { toPrize, toWon } from "./counter.ts";
import { hosted, rawDb, type Db } from "./db.ts";
import { HttpError, isUuid, methodNotAllowed, pathSegments, readJsonBody, sendJson } from "./http.ts";
import { atThisMac } from "./origin.ts";
import { changePin, mayChooseFirst, pinIsSet, requirePin, setFirstPin, type FirstPinBy } from "./pin.ts";
import { lookFrom, nameFrom, patchFrom, toPlayer } from "./players.ts";
import { unshareListsOf } from "../../scripts/db/spelling.ts";
import { grownupSpelling, hearSpelling, importSpelling, saveSpelling, shareSpelling, sharedSpelling } from "./spelling.ts";

// /api/grownup: everything that costs real money or overrides the game, in
// the request's arcade (arcade.ts), behind that arcade's PIN.
// Every route here needs the grown-up PIN on the request (web/server/pin.ts),
// with two exceptions that could not: asking whether a PIN exists, and
// choosing the first one: with sign-in on, only by the arcade's owner
// (arcade_members); with it off, only at this Mac (pin.ts mayChooseFirst).
//   GET    /api/grownup/pin            is a PIN set?            (no PIN)
//   POST   /api/grownup/pin            choose it; change it     (no PIN the first time: the owner, or at the Mac)
//   GET    /api/grownup                players, prizes, hand-overs, the ledger
//   POST   /api/grownup/redeem         hand a prize over and take the tickets
//   POST   /api/grownup/prizes         a new prize
//   PATCH  /api/grownup/prizes/<id>    change one
//   DELETE /api/grownup/prizes/<id>    take one off the shelf
//   POST   /api/grownup/tickets        add or take away tickets, with a note
//   POST   /api/grownup/levels         open a level early
//   POST   /api/grownup/players        add several players at once { players: [{ name, avatar, colour? }] }: all or none
//   DELETE /api/grownup/players/<id>   retire a player
//   PATCH  /api/grownup/players/<id>   rename a player, or change their character { name?, avatar?, colour? }
//   PATCH  /api/grownup/arcade          rename the arcade { name } (its owner, with sign-in on)
//   POST   /api/grownup/delete          delete the arcade and every row of it { name }: its owner, sign-in on, its name typed exactly
//   GET    /api/grownup/export          everything the arcade holds, as one JSON file (any of its grown-ups)
//   GET    /api/grownup/spelling        every player's spelling list in use (spelling.ts)
//   POST   /api/grownup/spelling/say    one word (and its sentence) said before its list is saved { word, sentence? }
//   POST   /api/grownup/spelling/share  share a player's list in use by link, or stop { playerId, on }
//   POST   /api/grownup/spelling/shared a list someone shared, to look at { token }
//   POST   /api/grownup/spelling/import a copy of a shared list for players { token, playerIds }
//   PUT    /api/grownup/spelling        give players a list { playerIds, words, fresh }: its new words are said first

function prizeFrom(body: Partial<PrizeFields>): PrizeFields {
  const prize = cleanPrize(body);
  if (typeof prize === "string") throw new HttpError(400, prize);
  return prize;
}

async function playerIn(db: Db, arcadeId: string, id: unknown): Promise<string> {
  if (!isUuid(id) || !(await findPlayer(db, arcadeId, id))) throw new HttpError(404, "no such player");
  return id;
}

/** Every level of every game for one player, from their stars and the levels opened by hand (each by game id). */
function levelStates(stars: Record<string, Record<string, number>>, opens: Record<string, string[]>): LevelState[] {
  const out: LevelState[] = [];
  for (const [gameId, rules] of Object.entries(RULES)) {
    const mine = stars[gameId] ?? {};
    const open = openLevels(rules.levels, mine, opens[gameId] ?? []);
    for (const l of rules.levels) out.push({ gameId, game: gameById(gameId)?.title ?? gameId, level: l.id, title: l.title, stars: mine[l.id] ?? 0, open: open.includes(l.id) });
  }
  return out;
}

async function levelsOf(db: Db, playerId: string): Promise<LevelState[]> {
  const stars: Record<string, Record<string, number>> = {};
  const opens: Record<string, string[]> = {};
  for (const gameId of Object.keys(RULES)) {
    stars[gameId] = await starsOf(db, playerId, gameId);
    opens[gameId] = await opensOf(db, playerId, gameId);
  }
  return levelStates(stars, opens);
}

async function everything(db: Db, arcadeId: string): Promise<GrownupReply> {
  const tickets = await balances(db, arcadeId);
  // The whole arcade's stars and opened levels in two queries: a group of
  // forty is not four hundred.
  const stars = await starsIn(db, arcadeId);
  const opens = await opensIn(db, arcadeId);
  const players: GrownupPlayer[] = (await listPlayers(db, arcadeId)).map((p) => ({ ...toPlayer(p), tickets: tickets[p.id] ?? 0, levels: levelStates(stars[p.id] ?? {}, opens[p.id] ?? {}) }));
  return {
    players,
    prizes: (await listPrizes(db, arcadeId)).map(toPrize),
    handed: (await recentHandOvers(db, arcadeId)).map((h) => ({ ...toWon(h), playerId: h.playerId, player: h.player })),
    ledger: (await recentLedger(db, arcadeId)).map((l) => ({ id: l.id, playerId: l.playerId, name: l.name, delta: l.delta, reason: l.reason, note: l.note, at: l.at.toISOString() })),
  };
}

/**
 * Several players at once: a class, a club. Each is checked as one player is
 * (a legal name, one of today's characters in one of its colours); one that
 * is not refuses them all, naming which. All are added or none, and never
 * past what an arcade holds.
 */
async function roster(db: Db, arcadeId: string, body: Partial<RosterRequest>): Promise<RosterReply> {
  const sent = body.players;
  if (!Array.isArray(sent) || sent.length === 0) throw new HttpError(400, "Send the players to add.");
  if (sent.length > MAX_PLAYERS) throw new HttpError(400, `Add up to ${MAX_PLAYERS} players at once.`);
  const inputs = sent.map((one, i) => {
    if (typeof one !== "object" || one === null) throw new HttpError(400, `Player ${i + 1}: a name and a character.`);
    try {
      return { name: nameFrom(one), ...lookFrom(one, true) };
    } catch (e) {
      if (e instanceof HttpError) throw new HttpError(400, `Player ${i + 1}: ${e.message}`);
      throw e;
    }
  });
  return db.transaction(async (tx) => {
    const room = MAX_PLAYERS - (await countPlayers(tx, arcadeId));
    if (inputs.length > room) throw new HttpError(409, room > 0 ? `The arcade holds ${MAX_PLAYERS} players: there is room for ${room} more.` : `The arcade holds ${MAX_PLAYERS} players. Retire one to make room.`);
    return { players: (await createPlayers(tx, arcadeId, inputs)).map(toPlayer) };
  });
}

async function redeem(db: Db, arcadeId: string, body: Partial<RedeemRequest>): Promise<RedeemReply> {
  const playerId = await playerIn(db, arcadeId, body.playerId);
  if (!isUuid(body.prizeId)) throw new HttpError(404, "no such prize");
  try {
    const { won, tickets } = await handOverPrize(db, arcadeId, playerId, body.prizeId);
    return { tickets, won: toWon(won) };
  } catch (e) {
    if (e instanceof PrizeRefused) throw new HttpError(e.why === "gone" ? 404 : 409, e.message);
    throw e;
  }
}

/** Add or take away tickets by hand. A balance never goes below nothing. */
async function adjust(db: Db, arcadeId: string, body: Partial<AdjustRequest>): Promise<{ tickets: number }> {
  const playerId = await playerIn(db, arcadeId, body.playerId);
  const delta = body.delta;
  if (typeof delta !== "number" || !Number.isInteger(delta) || delta === 0 || Math.abs(delta) > ADJUST_MAX) throw new HttpError(400, `Add or take away 1 to ${ADJUST_MAX} tickets.`);
  const note = typeof body.note === "string" ? body.note.replace(/\s+/g, " ").trim() : "";
  if ([...note].length > NOTE_MAX) throw new HttpError(400, `Keep the note to ${NOTE_MAX} letters.`);
  return db.transaction(async (tx) => {
    const player = await lockPlayer(tx, arcadeId, playerId);
    if (!player) throw new HttpError(404, "no such player");
    const have = await balanceOf(tx, playerId);
    if (have + delta < 0) throw new HttpError(409, `${player.name} only has ${have} tickets.`);
    await addTickets(tx, playerId, [{ delta, reason: "adjust", ...(note ? { note } : {}) }]);
    return { tickets: have + delta };
  });
}

async function open(db: Db, arcadeId: string, body: Partial<OpenLevelRequest>): Promise<{ levels: LevelState[] }> {
  const playerId = await playerIn(db, arcadeId, body.playerId);
  const gameId = typeof body.gameId === "string" ? body.gameId : "";
  const rules = Object.hasOwn(RULES, gameId) ? RULES[gameId] : undefined;
  if (!rules || !rules.levels.some((l) => l.id === body.level)) throw new HttpError(404, "no such level");
  await openLevel(db, playerId, gameId, body.level as string);
  return { levels: await levelsOf(db, playerId) };
}

export async function handleGrownup(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const db = rawDb();
  const arcade = await arcadeOf(req, db);
  const [what, id, ...rest] = pathSegments(req);
  if (rest.length) throw new HttpError(404, "no such route");

  if (what === "pin" && id === undefined) {
    // Who may choose the first PIN: with sign-in on, the arcade's signed-in
    // owner; on the Mac at home, whoever is at the Mac itself. Hosted, never
    // "at the Mac": a copy on the internet has no Mac, and a socket address
    // there says nothing about who is asking (arcadeOf has already refused a
    // hosted copy without sign-in).
    const role = await roleOf(req, db, arcade);
    const by: FirstPinBy = authOn() || hosted() ? { signIn: true, owner: role === "owner" } : { signIn: false, atMac: atThisMac(req.headers.host, req.socket.remoteAddress) };
    if (req.method === "GET") {
      const set = await pinIsSet(db, arcade);
      return sendJson(res, 200, { set, mayChoose: !set && mayChooseFirst(by) } satisfies PinState);
    }
    if (req.method !== "POST") return methodNotAllowed(res, "GET, POST");
    // Changing the PIN needs the PIN. Choosing the first one cannot, so it is
    // only done by the owner, or at the Mac. From a tablet it would belong to
    // whoever got there first.
    const isSet = await pinIsSet(db, arcade);
    if (isSet) await requirePin(db, arcade, req);
    const { pin } = await readJsonBody<{ pin?: unknown }>(req);
    await (isSet ? changePin(db, arcade, pin) : setFirstPin(db, arcade, by, pin));
    return sendJson(res, 200, { set: true, mayChoose: false } satisfies PinState);
  }

  // Past here, nothing happens without the PIN.
  await requirePin(db, arcade, req);

  if (what === undefined) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    return sendJson(res, 200, await everything(db, arcade));
  }
  if (what === "arcade" && id === undefined) {
    // The family's or group's name. With sign-in on, only its owner changes
    // it; on the Mac at home there are no accounts, and the PIN is enough.
    if (req.method !== "PATCH") return methodNotAllowed(res, "PATCH");
    if (authOn() && (await roleOf(req, db, arcade)) !== "owner") throw new HttpError(403, "Only the grown-up who made the arcade can rename it.", "owner_only");
    const name = cleanArcadeName((await readJsonBody<{ name?: unknown }>(req)).name);
    if (!name) throw new HttpError(400, `Give the arcade a name of 1 to ${ARCADE_NAME_MAX} letters.`);
    const row = await renameArcade(db, arcade, name);
    if (!row) throw new HttpError(404, "no such arcade");
    return sendJson(res, 200, { name: row.name });
  }
  if (what === "delete" && id === undefined) {
    // The whole arcade, for good. Only with accounts (the Mac's Home is the
    // Mac's own, and has nobody to make another), only its owner, and only
    // with its name typed out: the PIN alone is one slip of a finger.
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    if (!authOn()) throw new HttpError(409, "An arcade is only deleted where grown-ups sign in.", "no_accounts");
    if ((await roleOf(req, db, arcade)) !== "owner") throw new HttpError(403, "Only the arcade's owner can delete it.", "owner_only");
    const typed = (await readJsonBody<{ name?: unknown }>(req)).name;
    const did = typeof typed === "string" ? await deleteArcade(db, arcade, typed) : "name";
    if (did === "gone") throw new HttpError(404, "no such arcade");
    if (did === "name") throw new HttpError(400, "Type the arcade's name exactly as it is written.", "wrong_name");
    return sendJson(res, 200, { ok: true });
  }
  if (what === "export" && id === undefined) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const all = await exportArcade(db, arcade);
    if (!all) throw new HttpError(404, "no such arcade");
    return sendJson(res, 200, all);
  }
  if (what === "spelling" && id === undefined) {
    // Spelling Hive's lists (spelling.ts). Behind the PIN: saving one has
    // its new words said, which costs a little, and a list is what a child
    // is paid for spelling.
    if (req.method === "GET") return sendJson(res, 200, await grownupSpelling(db, arcade));
    if (req.method !== "PUT") return methodNotAllowed(res, "GET, PUT");
    return sendJson(res, 200, await saveSpelling(db, arcade, await readJsonBody<Partial<SaveSpellingRequest>>(req)));
  }
  if (what === "spelling" && id === "say") {
    // One word said before its list is saved. Behind the PIN like a save: it costs the same little.
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    return sendJson(res, 200, await hearSpelling(db, arcade, await readJsonBody<Partial<HearSpellingRequest>>(req)));
  }
  if (what === "spelling" && id === "share") {
    // A list shared by link, or no longer. Behind the PIN: it lets someone outside the arcade read what was typed.
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    return sendJson(res, 200, await shareSpelling(db, arcade, await readJsonBody<Partial<ShareSpellingRequest>>(req)));
  }
  if (what === "spelling" && id === "shared") {
    // A list someone shared, by its token: the one thing read here that is
    // another arcade's. The token is in the body, never the address: a 500's
    // log line holds the path (errlog.ts).
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    return sendJson(res, 200, await sharedSpelling(db, (await readJsonBody<{ token?: unknown }>(req)).token));
  }
  if (what === "spelling" && id === "import") {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    return sendJson(res, 200, await importSpelling(db, arcade, await readJsonBody<Partial<ImportSpellingRequest>>(req)));
  }
  if (what === "prizes" && id === undefined) {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    const prize = prizeFrom(await readJsonBody(req));
    if ((await listPrizes(db, arcade)).length >= MAX_PRIZES) throw new HttpError(409, `The shelf holds ${MAX_PRIZES} prizes. Take one off to make room.`);
    return sendJson(res, 201, toPrize(await createPrize(db, arcade, prize)));
  }
  if (what === "prizes") {
    if (!isUuid(id)) throw new HttpError(404, "no such prize");
    if (req.method === "DELETE") {
      if (!(await retirePrize(db, arcade, id))) throw new HttpError(404, "no such prize");
      return sendJson(res, 200, { ok: true });
    }
    if (req.method !== "PATCH") return methodNotAllowed(res, "PATCH, DELETE");
    const row = await updatePrize(db, arcade, id, prizeFrom(await readJsonBody(req)));
    if (!row) throw new HttpError(404, "no such prize");
    return sendJson(res, 200, toPrize(row));
  }
  if (what === "players" && id === undefined) {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    return sendJson(res, 201, await roster(db, arcade, await readJsonBody<Partial<RosterRequest>>(req)));
  }
  if (what === "players" && id !== undefined) {
    if (req.method === "PATCH") {
      const patch = patchFrom(await readJsonBody<PlayerInput>(req), true);
      const row = isUuid(id) ? await updatePlayer(db, arcade, id, patch) : null;
      if (!row) throw new HttpError(404, "no such player");
      return sendJson(res, 200, toPlayer(row));
    }
    if (req.method !== "DELETE") return methodNotAllowed(res, "PATCH, DELETE");
    if (!isUuid(id) || !(await retirePlayer(db, arcade, id))) throw new HttpError(404, "no such player");
    // A retired player's lists are no longer shared (nobody could switch the link off).
    await unshareListsOf(db, id);
    return sendJson(res, 200, { ok: true });
  }
  if (id !== undefined || (what !== "redeem" && what !== "tickets" && what !== "levels")) throw new HttpError(404, "no such route");
  if (req.method !== "POST") return methodNotAllowed(res, "POST");
  const body = await readJsonBody<Record<string, unknown>>(req);
  if (what === "redeem") return sendJson(res, 201, await redeem(db, arcade, body));
  if (what === "tickets") return sendJson(res, 201, await adjust(db, arcade, body));
  return sendJson(res, 201, await open(db, arcade, body));
}
