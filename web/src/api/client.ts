import { ARCADE_HEADER } from "../../shared/arcades.ts";
import { refuseIfGuest } from "../../shared/guest.ts";
import type { PlayConfig } from "../../shared/play.ts";
import type { ArcadeSummary, InvitePeek, JoinRequest, MadeInvite, MakeArcadeRequest, MembersReply, MeReply } from "../../shared/wire.ts";
import { ARCADE_GONE_EVENT, SIGNED_OUT_EVENT, accessToken, authOn, storedArcadeId } from "../auth.ts";
import type { PrizeFields } from "../../shared/prizes.ts";
import type { AdjustRequest, BoardReply, CounterReply, ErrorReply, GrownupReply, GrownupSpellingReply, HearSpellingReply, HearSpellingRequest, HiveReply, ImportSpellingRequest, ShareSpellingRequest, SharedSpellingReply, LevelState, OpenLevelRequest, PinState, PlayReply, PlayRequest, Player, PlayerInput, PlayersReply, Prize, ProgressReply, RedeemReply, RosterReply, RosterRequest, RedeemRequest, RoundStartReply, RoundStartRequest, SaveSpellingRequest } from "../../shared/wire.ts";

// The one fetch. Every call to the server goes through here, so an error is
// always an ApiError carrying the server's own sentence.

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

/** Who is asking: the grown-up's session (web/server/auth.ts) and which of their arcades. */
async function signedIn(): Promise<Record<string, string>> {
  if (!authOn) return {};
  const token = await accessToken();
  const arcade = storedArcadeId();
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(arcade ? { [ARCADE_HEADER]: arcade } : {}) };
}

/** Whether an address is one of our own server's routes, not a static file. */
export const isApi = (url: string): boolean => url.startsWith("/api/");

/**
 * A request for something that is not JSON: a spoken clip of the arcade's
 * own (web/src/speech.ts; a spelling list's words are kept in the database).
 * It asks the guest wall first and carries what api() carries. The reply is
 * handed back as it came, whatever its status.
 */
export async function apiFetch(path: string, signal?: AbortSignal): Promise<Response> {
  refuseIfGuest(path);
  const who = await signedIn();
  return fetch(path, { headers: { "X-Schoolhouse-Arcade": "1", ...who }, ...(signal ? { signal } : {}) });
}

export async function api<T>(path: string, body?: unknown, method?: string, headers?: Record<string, string>): Promise<T> {
  // A guest's play sends nothing (shared/guest.ts): not even a question.
  refuseIfGuest(path);
  let res: Response;
  const who = await signedIn();
  try {
    res = await fetch(path, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      // The marker every API route asks for (web/server/origin.ts fromApp). A
      // current browser also says same-origin, which passes on its own; this
      // is for one that does not.
      headers: { "X-Schoolhouse-Arcade": "1", ...who, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, "The arcade's computer is not answering. Ask a grown-up to check that it is switched on.");
  }
  const data = (await res.json().catch(() => null)) as (T & Partial<ErrorReply>) | null;
  if (res.status === 401 && data?.code === "signed_out") window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  // The arcade this device acts in is no longer theirs (they were taken out):
  // the door picks again from the arcades they still have.
  if (res.status === 403 && data?.code === "not_member") window.dispatchEvent(new Event(ARCADE_GONE_EVENT));
  if (!res.ok || data === null) throw new ApiError(res.status, data?.error || `The server answered ${res.status}.`, data?.code);
  return data;
}

/** The grown-up signed in on this device, and their arcades (web/server/me.ts). */
export const getMe = () => api<MeReply>("/api/me");
export const makeArcade = (req: MakeArcadeRequest) => api<ArcadeSummary>("/api/me/arcades", req);

export const getPlayers = () => api<PlayersReply>("/api/players");
export const addPlayer = (input: PlayerInput) => api<Player>("/api/players", input);
export const changePlayer = (id: string, input: PlayerInput) => api<Player>(`/api/players/${id}`, input, "PATCH");

const q = (params: Record<string, string>) => new URLSearchParams(params).toString();

/** A round is about to begin: the server's clock for it, to send back with the play. */
export const startRound = (req: RoundStartRequest) => api<RoundStartReply>("/api/plays/start", req);
/** A finished round. The server scores it from the answers and says what it earned. */
export const postPlay = (req: PlayRequest) => api<PlayReply>("/api/plays", req);
export const getBoard = (gameId: string, c: PlayConfig) => api<BoardReply>(`/api/plays/board?${q({ game: gameId, level: c.level, mode: c.mode, skill: c.skill })}`);
export const getProgress = (playerId: string, gameId: string) => api<ProgressReply>(`/api/plays/progress?${q({ player: playerId, game: gameId })}`);

/** A player's spelling list in use, each word with its place on the ladder (Spelling Hive). */
export const getHive = (playerId: string) => api<HiveReply>(`/api/spelling?${q({ player: playerId })}`);

/** The Prize Counter as one player sees it: tickets, the shelf, badges, prizes won. */
export const getCounter = (playerId: string) => api<CounterReply>(`/api/counter?${q({ player: playerId })}`);

// Behind the grown-up PIN. The PIN rides on every request and the server
// checks it every time; nothing here remembers it.
const withPin = (pin: string) => ({ "X-Grownup-Pin": pin });

export const getPinState = () => api<PinState>("/api/grownup/pin");
/** Choose the PIN. Changing it needs the current one. */
export const choosePin = (pin: string, current?: string) => api<PinState>("/api/grownup/pin", { pin }, "POST", current ? withPin(current) : undefined);
export const getGrownup = (pin: string) => api<GrownupReply>("/api/grownup", undefined, "GET", withPin(pin));
export const redeemPrize = (pin: string, req: RedeemRequest) => api<RedeemReply>("/api/grownup/redeem", req, "POST", withPin(pin));
export const addPrize = (pin: string, prize: PrizeFields) => api<Prize>("/api/grownup/prizes", prize, "POST", withPin(pin));
export const changePrize = (pin: string, id: string, prize: PrizeFields) => api<Prize>(`/api/grownup/prizes/${id}`, prize, "PATCH", withPin(pin));
export const removePrize = (pin: string, id: string) => api<{ ok: true }>(`/api/grownup/prizes/${id}`, undefined, "DELETE", withPin(pin));
export const adjustTickets = (pin: string, req: AdjustRequest) => api<{ tickets: number }>("/api/grownup/tickets", req, "POST", withPin(pin));
export const openLevelFor = (pin: string, req: OpenLevelRequest) => api<{ levels: LevelState[] }>("/api/grownup/levels", req, "POST", withPin(pin));
/** Spelling Hive's lists: every player's list in use; and the same list given to some players (its new words are said as it is saved). */
export const getSpelling = (pin: string) => api<GrownupSpellingReply>("/api/grownup/spelling", undefined, "GET", withPin(pin));
export const hearSpelling = (pin: string, req: HearSpellingRequest) => api<HearSpellingReply>("/api/grownup/spelling/say", req, "POST", withPin(pin));
export const shareSpelling = (pin: string, req: ShareSpellingRequest) => api<GrownupSpellingReply>("/api/grownup/spelling/share", req, "POST", withPin(pin));
export const getSharedSpelling = (pin: string, token: string) => api<SharedSpellingReply>(`/api/grownup/spelling/shared/${token}`, undefined, "GET", withPin(pin));
export const importSpelling = (pin: string, req: ImportSpellingRequest) => api<GrownupSpellingReply>("/api/grownup/spelling/import", req, "POST", withPin(pin));
export const saveSpelling = (pin: string, req: SaveSpellingRequest) => api<GrownupSpellingReply>("/api/grownup/spelling", req, "PUT", withPin(pin));
export const changePlayerAsGrownup = (pin: string, id: string, input: PlayerInput) => api<Player>(`/api/grownup/players/${id}`, input, "PATCH", withPin(pin));
export const addPlayers = (pin: string, players: PlayerInput[]) => api<RosterReply>("/api/grownup/players", { players } satisfies RosterRequest, "POST", withPin(pin));
export const retirePlayer = (pin: string, id: string) => api<{ ok: true }>(`/api/grownup/players/${id}`, undefined, "DELETE", withPin(pin));

// More grown-ups. Inviting, listing and removing are the owner's, behind the
// PIN (web/server/members.ts); seeing and using an invite is anyone signed in
// (me.ts). A token travels in a body, never in an address.
export const getMembers = (pin: string) => api<MembersReply>("/api/members", undefined, "GET", withPin(pin));
export const makeInvite = (pin: string) => api<MadeInvite>("/api/members/invites", {}, "POST", withPin(pin));
export const cancelInvite = (pin: string, id: string) => api<{ ok: true }>(`/api/members/invites/${id}`, undefined, "DELETE", withPin(pin));
export const removeMember = (pin: string, userId: string) => api<{ ok: true }>(`/api/members/${userId}`, undefined, "DELETE", withPin(pin));
/** Name yourself, as this arcade's other grown-ups see you. */
export const setMyName = (pin: string, name: string) => api<{ name: string }>("/api/members/me", { name }, "PATCH", withPin(pin));
/** Hand the arcade to another of its grown-ups (its owner, behind the PIN). */
export const handOver = (pin: string, userId: string) => api<{ ok: true }>("/api/members/owner", { userId }, "POST", withPin(pin));
export const peekInvite = (token: string) => api<InvitePeek>("/api/me/invite", { token });
export const joinArcade = (req: JoinRequest) => api<ArcadeSummary>("/api/me/join", req);
/** Everything the arcade holds, as plain data to save as a file (scripts/db/whole.ts). */
export const exportArcade = (pin: string) => api<Record<string, unknown>>("/api/grownup/export", undefined, "GET", withPin(pin));
/** Delete the arcade and all it holds, for good: its owner, behind the PIN, with its name typed out. */
export const deleteArcade = (pin: string, name: string) => api<{ ok: true }>("/api/grownup/delete", { name }, "POST", withPin(pin));
/** Rename the arcade (its owner, behind the PIN). */
export const renameArcade = (pin: string, name: string) => api<{ name: string }>("/api/grownup/arcade", { name }, "PATCH", withPin(pin));
