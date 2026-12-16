import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ARCADE_NAME_MAX, MEMBER_NAME_MAX, cleanArcadeName, cleanMemberName } from "../../shared/arcades.ts";
import { BADGES, badgeById } from "../../shared/badges.ts";
import { PLAYER_NAME_MAX } from "../../shared/avatars.ts";
import { MAX_PLAYERS, looksFor, rosterFault, rosterFrom } from "../../shared/roster.ts";
import { ADJUST_MAX, NOTE_MAX, PRIZE_COST_MAX, PRIZE_ICONS, PRIZE_NAME_MAX, cleanPrize, type PrizeFields } from "../../shared/prizes.ts";
import type { GrownupPlayer, GrownupReply, LedgerLine, MadeInvite, MembersReply, PinState, Player, PlayerInput, Prize } from "../../shared/wire.ts";
import { ApiError, addPlayers, addPrize, adjustTickets, cancelInvite, changePrize, deleteArcade, exportArcade, renameArcade, choosePin, getGrownup, getMembers, getPinState, handOver, makeInvite, openLevelFor, removeMember, removePrize, changePlayerAsGrownup, retirePlayer, setMyName } from "../api/client.ts";
import { authOn, signOut, signOutEverywhere, storeArcadeId } from "../auth.ts";
import { go } from "../router.ts";
import { useSigned, type Signed } from "../signed.ts";
import { AvatarSprite, Picture, Sprite } from "../sprites/Sprite.tsx";
import { useArcade } from "../state.tsx";
import { PinPad } from "./PinPad.tsx";
import { PlayerForm } from "./Players.tsx";
import { LegalLinks } from "./Legal.tsx";
import { SoundCheck } from "./SoundCheck.tsx";
import { SpellingLists } from "./SpellingLists.tsx";
import { Stars } from "./Stars.tsx";

// The grown-up area: everything that costs real money or overrides the
// game. The PIN typed at the door is held in this screen's memory only,
// sent with every request, and gone when the screen is left. Its words are
// for an adult: this is the one place that is not written for a six-year-old.

const message = (e: unknown) => (e instanceof ApiError ? e.message : String(e));
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

function why(l: LedgerLine): string {
  if (l.reason === "play") return "Played a round";
  if (l.reason === "best") return "Beat their best";
  if (l.reason === "star") return "Won a star";
  if (l.reason === "hive") return "Filled a spelling list";
  if (l.reason === "badge") return `Badge: ${badgeById(l.note ?? "")?.title ?? l.note}`;
  if (l.reason === "prize") return `Prize: ${l.note}`;
  return l.note ? `By hand: ${l.note}` : "By hand";
}

/** One player: their tickets by hand. */
function TicketRow({ p, busy, onAdjust }: { p: GrownupPlayer; busy: boolean; onAdjust: (delta: number, note: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const n = /^[0-9]+$/.test(amount) ? Number(amount) : 0;
  const ok = n >= 1 && n <= ADJUST_MAX;

  const send = async (sign: 1 | -1) => {
    if (await onAdjust(sign * n, note)) {
      setOpen(false);
      setAmount("");
      setNote("");
    }
  };

  return (
    <li className="panel">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <AvatarSprite avatar={p.avatar} colour={p.colour} size={40} />
        <span className="font-display text-sm text-magenta">{p.name}</span>
        <span className="flex items-center gap-2 text-yellow">
          <Sprite id="ticket" size={28} />
          <span className="font-display text-sm">{p.tickets}</span>
        </span>
        <span className="flex flex-1 justify-end">
          <button type="button" className="btn btn-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
            Tickets
          </button>
        </span>
      </div>
      {open && (
        <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(ev) => ev.preventDefault()}>
          <label className="block w-28">
            How many
            <input className="field field-plain" inputMode="numeric" value={amount} onChange={(ev) => setAmount(ev.target.value.replace(/[^0-9]/g, "").slice(0, 5))} autoFocus />
          </label>
          <label className="block min-w-40 flex-1">
            What for (optional)
            <input className="field field-plain" value={note} maxLength={NOTE_MAX} onChange={(ev) => setNote(ev.target.value)} placeholder="Tidied the playroom" />
          </label>
          <button type="button" className="btn btn-yellow" disabled={!ok || busy} onClick={() => void send(1)}>
            Add
          </button>
          <button type="button" className="btn btn-quiet" disabled={!ok || busy || n > p.tickets} onClick={() => void send(-1)}>
            Take away
          </button>
        </form>
      )}
    </li>
  );
}

/** One player: their levels, and retiring them. */
function PlayerRow({ p, busy, onOpen, onChange, onChanged, onRetire }: { p: GrownupPlayer; busy: boolean; onOpen: (gameId: string, level: string) => void; onChange: (id: string, input: PlayerInput) => Promise<Player>; onChanged: (p: Player) => void; onRetire: () => void }) {
  const [retiring, setRetiring] = useState(false);
  const [changing, setChanging] = useState(false);
  // Each game's levels on a line of their own, with its next locked level to open.
  const games = [...new Set(p.levels.map((l) => l.gameId))].map((gameId) => {
    const levels = p.levels.filter((l) => l.gameId === gameId);
    return { gameId, game: levels[0].game, levels, next: levels.find((l) => !l.open) };
  });

  return (
    <li className="panel">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <AvatarSprite avatar={p.avatar} colour={p.colour} size={48} />
        <span className="font-display text-sm text-magenta">{p.name}</span>
        <span className="flex flex-1 flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-quiet" aria-expanded={changing} disabled={busy} onClick={() => setChanging(!changing)}>
            Change
          </button>
          <button type="button" className="btn btn-quiet" aria-expanded={retiring} onClick={() => setRetiring(!retiring)}>
            Retire
          </button>
        </span>
      </div>

      {changing && (
        // The same form a player makes themselves with: name, character, colour.
        <PlayerForm
          editing={p}
          send={onChange}
          onDone={(changed) => {
            setChanging(false);
            onChanged(changed);
          }}
          onCancel={() => setChanging(false)}
        />
      )}

      {games.map((g) => (
        <div key={g.gameId} className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1">
          <span className="font-display text-xs text-cyan">{g.game}</span>
          <ul className="m-0 flex flex-1 list-none flex-wrap gap-x-6 gap-y-1 p-0 text-dim">
            {g.levels.map((l) => (
              <li key={l.level} className="flex items-center gap-2">
                {l.title}
                {l.open ? <Stars count={l.stars} size={14} /> : <Sprite id="lock" size={14} title="locked" />}
              </li>
            ))}
          </ul>
          {g.next && (
            <button type="button" className="btn btn-quiet" disabled={busy} aria-label={`Unlock ${g.next.title} in ${g.game}`} onClick={() => onOpen(g.gameId, g.next!.level)}>
              Unlock {g.next.title}
            </button>
          )}
        </div>
      ))}

      {retiring && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="m-0 flex-1">
            Take {p.name} off the "Who is playing?" screen? Their scores stay on the high score tables. This cannot be undone from here.
          </p>
          <button type="button" className="btn btn-bad" disabled={busy} onClick={onRetire}>
            Retire {p.name}
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setRetiring(false)}>
            Keep
          </button>
        </div>
      )}
    </li>
  );
}

/**
 * Add several players at once: a class, a club. A name on each line; each
 * is given a look of their own (shared/roster.ts), shown before anything is
 * added, and changed after by the player or a grown-up.
 */
function AddPlayers({ players, busy, onAdd }: { players: GrownupPlayer[]; busy: boolean; onAdd: (inputs: PlayerInput[]) => Promise<boolean> }) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const roster = rosterFrom(text);
  const looks = looksFor(roster.names.length, players);
  const fault = text.trim() ? rosterFault(roster, players.length) : null;
  const room = MAX_PLAYERS - players.length;

  if (!adding) {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" className="btn btn-cyan" disabled={room <= 0} onClick={() => setAdding(true)}>
          Add players
        </button>
        <span className="text-dim">{room > 0 ? `A whole group at once. Room for ${room} more.` : `The arcade holds ${MAX_PLAYERS} players. Retire one to make room.`}</span>
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (fault || !roster.names.length || busy) return;
    if (await onAdd(roster.names.map((name, i) => ({ name, ...looks[i] })))) {
      setText("");
      setAdding(false);
    }
  };

  return (
    <form onSubmit={submit} className="panel panel-cyan mt-4">
      <label className="block">
        <span className="font-display text-sm text-cyan">Add players</span>
        <span id="roster-hint" className="mt-2 block text-dim">
          One on each line: a first name or a nickname, up to {PLAYER_NAME_MAX} letters. Each gets a character, which they can change. Room for {room} more.
        </span>
        <textarea className="field field-plain mt-3 block" rows={6} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} autoFocus aria-describedby="roster-hint" placeholder={"Pip\nMax\nRoo"} />
      </label>
      {fault && (
        <p role="alert" className="mt-3 mb-0 text-cyan">
          {fault}
        </p>
      )}
      {roster.names.length > 0 && (
        <ul className="m-0 mt-4 grid list-none grid-cols-2 gap-x-4 gap-y-2 p-0 sm:grid-cols-3 md:grid-cols-4" aria-label="Players to add">
          {roster.names.map((name, i) => (
            <li key={i} className="flex min-w-0 items-center gap-2">
              <AvatarSprite avatar={looks[i].avatar} colour={looks[i].colour} size={32} />
              <span className="font-display truncate text-xs text-magenta">{name}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="submit" className="btn" disabled={busy || fault !== null || roster.names.length === 0}>
          {roster.names.length > 1 ? `Add ${roster.names.length} players` : roster.names.length === 1 ? "Add 1 player" : "Add players"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => setAdding(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---------- Sections ----------
// The area is six sections, each opened by its heading. Which are open is
// kept for the visit (this tab), never on the server.

const SECTIONS_KEY = "arcade.grownups.open";

function openSections(first: string): string[] {
  try {
    const raw = sessionStorage.getItem(SECTIONS_KEY);
    if (raw) return JSON.parse(raw) as string[];
  } catch {
    /* none kept */
  }
  return [first];
}

function Section({ id, title, open, onToggle, children }: { id: string; title: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className="mt-3">
      <h2 className="m-0">
        <button type="button" className="btn btn-quiet w-full justify-between!" aria-expanded={open} aria-controls={`grownups-${id}`} onClick={onToggle}>
          <span>{title}</span>
          {/* The marker turns in one step: open points down, shut points right. */}
          <Sprite id="caret" size={20} className={open ? "rotate-90" : ""} />
        </button>
      </h2>
      {open && (
        <div id={`grownups-${id}`} className="mt-1 flex flex-col">
          {children}
        </div>
      )}
    </section>
  );
}

// ---------- Family: the arcade's grown-ups ----------

/** Who can sign in to this arcade, inviting another, and which arcade this is. */
function Family({ pin, signed }: { pin: string; signed: Signed }) {
  const owner = signed.arcade.role === "owner";
  const [data, setData] = useState<MembersReply | null>(null);
  const [made, setMade] = useState<MadeInvite | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  /** The name being typed, while renaming. */
  const [renaming, setRenaming] = useState<string | null>(null);
  /** Your own name being typed. */
  const [naming, setNaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => getMembers(pin).then(setData, (e) => setError(message(e))), [pin]);
  // Again when the role changes (the arcade was handed over).
  useEffect(() => {
    void load();
  }, [load, owner]);

  const act = async (what: () => Promise<unknown>, done: string | null): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await what();
      setNotice(done);
      await load();
      return true;
    } catch (e) {
      setNotice(null);
      setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const link = made ? `${window.location.origin}/#/join/${made.token}` : "";
  const share = async () => {
    try {
      await navigator.share({ title: "Schoolhouse Arcade", text: `Join ${signed.arcade.name} on Schoolhouse Arcade`, url: link });
    } catch {
      /* closed without sharing */
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setNotice("The link is copied.");
    } catch {
      setNotice("Select the link and copy it.");
    }
  };

  return (
    <>
      {renaming !== null ? (
        <form
          className="panel panel-cyan m-0 flex flex-wrap items-end gap-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            const name = cleanArcadeName(renaming);
            if (name) void act(() => renameArcade(pin, name), `It is called ${name} now.`).then((ok) => ok && (setRenaming(null), signed.reload()));
          }}
        >
          <label className="block min-w-48 flex-1">
            The family's or group's name
            <input className="field field-plain" value={renaming} maxLength={ARCADE_NAME_MAX} onChange={(ev) => setRenaming(ev.target.value)} autoFocus />
          </label>
          <button type="button" className="btn btn-quiet" onClick={() => setRenaming(null)}>
            Cancel
          </button>
          <button type="submit" className="btn btn-cyan" disabled={busy || !cleanArcadeName(renaming)}>
            Save
          </button>
        </form>
      ) : (
        <div className="panel m-0 flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="font-display glow m-0 flex-1 text-sm text-cyan">{signed.arcade.name}</p>
          {owner && (
            <button type="button" className="btn btn-quiet" onClick={() => setRenaming(signed.arcade.name)}>
              Rename
            </button>
          )}
          <p className="m-0 w-full">{owner ? "The grown-ups who can sign in here, each with their own account. Tell a new one the PIN yourself." : "The grown-ups who can sign in here. Its owner invites others."}</p>
        </div>
      )}
      {signed.arcades.length > 1 && (
        <div className="panel mt-4 flex flex-wrap items-center gap-2">
          <span className="flex-1">Your arcades</span>
          {signed.arcades.map((a) => (
            <button key={a.id} type="button" className="btn btn-quiet" aria-pressed={a.id === signed.arcade.id} disabled={a.id === signed.arcade.id} onClick={() => signed.switchTo(a.id)}>
              {a.name}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="panel panel-cyan mt-4 text-cyan">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="panel panel-cyan mt-4">
          {notice}
        </p>
      )}
      {data && (
        <>
          <h3 className="font-display mt-6 mb-0 text-xs text-dim">Grown-ups</h3>
          <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
            {data.members.map((m) => (
              <li key={m.userId} className="panel flex flex-wrap items-center gap-x-4 gap-y-2">
                {m.you && naming !== null ? (
                  <form
                    className="flex min-w-48 flex-1 flex-wrap items-end gap-3"
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      const name = cleanMemberName(naming);
                      if (name) void act(() => setMyName(pin, name), null).then((ok) => ok && setNaming(null));
                    }}
                  >
                    <label className="block min-w-40 flex-1">
                      Your name, as the others see it
                      <input className="field field-plain" value={naming} maxLength={MEMBER_NAME_MAX} onChange={(ev) => setNaming(ev.target.value)} autoFocus />
                    </label>
                    <button type="button" className="btn btn-quiet" onClick={() => setNaming(null)}>
                      Cancel
                    </button>
                    <button type="submit" className="btn btn-cyan" disabled={busy || !cleanMemberName(naming)}>
                      Save
                    </button>
                  </form>
                ) : (
                  <span className="min-w-32 flex-1">
                    {m.name ?? (m.you ? "You" : "A grown-up")}
                    {m.you && m.name && <span className="text-dim"> (you)</span>}
                    <span className="block text-dim">
                      {m.role === "owner" ? "Owner" : "Grown-up"}, since {day(m.since)}
                    </span>
                    {m.you && !m.name && <span className="block text-cyan">Add your name, so the others know it is you.</span>}
                  </span>
                )}
                {m.you && naming === null && (
                  <button type="button" className="btn btn-quiet" onClick={() => setNaming(m.name ?? "")}>
                    {m.name ? "Edit name" : "Add your name"}
                  </button>
                )}
                {owner && m.role !== "owner" &&
                  (removing === m.userId ? (
                    <>
                      <span>Take them out? They can join again only with a new invite.</span>
                      <button type="button" className="btn btn-bad" disabled={busy} onClick={() => void act(() => removeMember(pin, m.userId), `${m.name ?? "They"} can no longer sign in here.`).then(() => setRemoving(null))}>
                        Take out
                      </button>
                      <button type="button" className="btn btn-quiet" onClick={() => setRemoving(null)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <button type="button" className="btn btn-quiet" onClick={() => setRemoving(m.userId)}>
                      Take out
                    </button>
                  ))}
              </li>
            ))}
          </ul>
          {owner && data.invites.length > 0 && (
            <ul className="m-0 mt-4 flex list-none flex-col gap-2 p-0">
              {data.invites.map((i) => (
                <li key={i.id} className="panel flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="flex-1 text-dim">
                    Invite waiting, made {day(i.createdAt)}, runs out {day(i.expiresAt)}
                  </span>
                  <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void act(() => cancelInvite(pin, i.id), "The invite is cancelled.").then(() => setMade((x) => (x?.id === i.id ? null : x)))}>
                    Cancel
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!owner ? null : made ? (
            <div className="panel panel-cyan mt-4">
              <p className="m-0">Send this link to the grown-up you are inviting. It works once, for {Math.round((Date.parse(made.expiresAt) - Date.parse(made.createdAt)) / 86_400_000)} days. It is shown only now.</p>
              <input className="field field-plain mt-2" readOnly value={link} aria-label="The invite link" onFocus={(ev) => ev.target.select()} />
              <div className="mt-2 flex flex-wrap justify-end gap-2">
                {"share" in navigator && (
                  <button type="button" className="btn btn-cyan" onClick={() => void share()}>
                    Share
                  </button>
                )}
                <button type="button" className="btn btn-quiet" onClick={() => void copy()}>
                  Copy
                </button>
                <button type="button" className="btn btn-quiet" onClick={() => (setMade(null), setNotice(null))}>
                  Done
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-cyan mt-8! self-start"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  setMade(await makeInvite(pin));
                }, null)
              }
            >
              Invite a grown-up
            </button>
          )}
        </>
      )}
      <EveryDevice />
      <WholeArcade pin={pin} signed={signed} />
    </>
  );
}

/** Sign out of every device at once: a tablet lost, sold or left somewhere. */
function EveryDevice() {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const end = async () => {
    setBusy(true);
    setError(null);
    try {
      await signOutEverywhere();
      go("home");
    } catch {
      setError("That did not work, and every device is still signed in. Check the internet and try again.");
      setBusy(false);
    }
  };

  return (
    <>
      <h3 className="font-display mt-8 mb-0 text-xs text-dim">Lost a device?</h3>
      <div className="panel mt-3">
        <p className="m-0">Sign out everywhere ends your sign-in on every device, this one too. Another device can take up to an hour to be shut out. Other grown-ups stay signed in. If someone may know the PIN, change it first, in Settings.</p>
        {error && (
          <p role="alert" className="mt-3 mb-0 text-cyan">
            {error}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {asking ? (
            <>
              <span>Sign out of every device?</span>
              <button type="button" className="btn btn-bad" disabled={busy} onClick={() => void end()}>
                Sign out everywhere
              </button>
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => (setAsking(false), setError(null))}>
                Stay signed in
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-quiet" onClick={() => setAsking(true)}>
              Sign out everywhere
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/** Save what the server sent as a file on this device. */
function saveFile(name: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** A file name from the arcade's name: letters and digits, the rest dashes. */
const fileOf = (arcade: string): string =>
  `schoolhouse-arcade-${
    arcade
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "arcade"
  }-${new Date().toISOString().slice(0, 10)}.json`;

/** The whole arcade at once (Family's foot): any grown-up downloads a copy;
 *  its owner deletes it for good, with its name typed out. */
function WholeArcade({ pin, signed }: { pin: string; signed: Signed }) {
  const owner = signed.arcade.role === "owner";
  const name = signed.arcade.name;
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      saveFile(fileOf(name), await exportArcade(pin));
      setNotice("The copy is in this device's downloads.");
    } catch (e) {
      setNotice(null);
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteArcade(pin, typed.trim());
      // Gone: this device forgets it, and the door asks what is next (another
      // of their arcades, or making a new one). They stay signed in.
      storeArcadeId(null);
      go("home");
      signed.reload();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  return (
    <div className="panel mt-8">
      <h3 className="font-display m-0 text-xs text-dim">Everything in {name}</h3>
      <p className="mt-2 mb-0">A copy of all it holds, as one file: the players, what they played, tickets, badges and prizes.</p>
      {error && (
        <p role="alert" className="mt-2 mb-0 text-cyan">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-2 mb-0 text-dim">
          {notice}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void download()}>
          Download a copy
        </button>
        {owner && !deleting && (
          <button type="button" className="btn btn-bad" onClick={() => (setDeleting(true), setNotice(null))}>
            Delete this arcade
          </button>
        )}
      </div>
      {owner && deleting && (
        <form
          className="panel panel-cyan mt-4"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (typed.trim() === name) void remove();
          }}
        >
          <p className="font-display m-0 text-xs text-cyan">Delete {name}?</p>
          <p className="mt-3 mb-0">Every player, play, ticket, badge and prize goes, and every grown-up's way in. It cannot be undone. Download a copy first if you may want one.</p>
          <label className="mt-3 block">
            Type its name to be sure: {name}
            <input className="field field-plain" value={typed} onChange={(ev) => setTyped(ev.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
          </label>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button type="button" className="btn btn-quiet" onClick={() => (setDeleting(false), setTyped(""), setError(null))}>
              Keep it
            </button>
            <button type="submit" className="btn btn-bad" disabled={busy || typed.trim() !== name}>
              Delete for good
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/** The owner hands the arcade to another of its grown-ups (Settings). */
function HandOver({ pin, signed }: { pin: string; signed: Signed }) {
  const [others, setOthers] = useState<MembersReply["members"] | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getMembers(pin).then((r) => setOthers(r.members.filter((m) => !m.you)), (e) => setError(message(e)));
  }, [pin]);
  const target = others?.find((m) => m.userId === to) ?? null;
  const nameOf = (m: { name: string | null }) => m.name ?? "A grown-up";

  return (
    <div className="panel mt-4">
      <h3 className="font-display m-0 text-xs text-dim">Hand over the arcade</h3>
      {error && (
        <p role="alert" className="mt-2 mb-0 text-cyan">
          {error}
        </p>
      )}
      {others && others.length === 0 && <p className="mt-2 mb-0">Invite another grown-up first, in Family.</p>}
      {others && others.length > 0 && !target && (
        <>
          <p className="mt-2 mb-0">Who will own it? You stay as a grown-up.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {others.map((m) => (
              <button key={m.userId} type="button" className="btn btn-quiet" onClick={() => setTo(m.userId)}>
                {nameOf(m)}
              </button>
            ))}
          </div>
        </>
      )}
      {target && (
        <>
          <p className="mt-2 mb-0">
            Hand it to {nameOf(target)}? Only they can then invite, take out or rename. They can hand it back.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-bad"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setError(null);
                handOver(pin, target.userId).then(
                  () => signed.reload(),
                  (e) => (setError(message(e)), setBusy(false)),
                );
              }}
            >
              Hand over
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setTo(null)}>
              Keep it
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Add a prize, or change one. */
function PrizeForm({ editing, busy, onSave, onCancel }: { editing: Prize | null; busy: boolean; onSave: (prize: PrizeFields) => void; onCancel: () => void }) {
  const [name, setName] = useState(editing?.name ?? "");
  const [icon, setIcon] = useState(editing?.icon ?? PRIZE_ICONS[0]);
  const [cost, setCost] = useState(editing ? String(editing.cost) : "");
  const [badge, setBadge] = useState(editing?.badge ?? "");
  const prize = cleanPrize({ name, icon, cost: /^[0-9]+$/.test(cost) ? Number(cost) : NaN, badge });
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (typeof prize !== "string") onSave(prize);
  };
  return (
    <form className="panel panel-cyan" onSubmit={submit}>
      <p className="font-display m-0 text-xs text-cyan">{editing ? "Change this prize" : "A new prize"}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <label className="block min-w-48 flex-1">
          What it is
          <input className="field field-plain" value={name} maxLength={PRIZE_NAME_MAX} onChange={(ev) => setName(ev.target.value)} placeholder="A trip to the park" autoFocus />
        </label>
        <label className="block w-32">
          Tickets
          <input className="field field-plain" inputMode="numeric" value={cost} onChange={(ev) => setCost(ev.target.value.replace(/[^0-9]/g, "").slice(0, String(PRIZE_COST_MAX).length))} placeholder="200" />
        </label>
        <label className="block min-w-48 flex-1">
          Also needs a badge
          <select className="field field-plain" value={badge} onChange={(ev) => setBadge(ev.target.value)}>
            <option value="">No badge needed</option>
            {BADGES.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title} ({b.how.toLowerCase()})
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-8" role="group" aria-label="Picture">
        {PRIZE_ICONS.map((id) => (
          <button key={id} type="button" className="panel pick flex justify-center" aria-pressed={icon === id} aria-label={id} onClick={() => setIcon(id)}>
            <Picture id={id} size={48} />
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-3">
        {typeof prize === "string" && (name || cost) && <p className="m-0 flex-1 text-dim">{prize}</p>}
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-cyan" disabled={typeof prize === "string" || busy}>
          {editing ? "Save" : "Put it on the shelf"}
        </button>
      </div>
    </form>
  );
}

export function Grownups() {
  const { player, reload, setTickets } = useArcade();
  /** Whether a PIN exists, and if not whether this device may choose it; null until the server has said. */
  const [pinState, setPinState] = useState<PinState | null>(null);
  const [pin, setPin] = useState<string | null>(null);
  /** Choosing a PIN: the first typing, waiting for the second. */
  const [first, setFirst] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  /** The Sound check page is open (Sound Machine's clips, to listen through). */
  const [checking, setChecking] = useState(false);
  const [data, setData] = useState<GrownupReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [prizeForm, setPrizeForm] = useState<{ editing: Prize | null } | null>(null);
  const signed = useSigned();
  // Family first when there are accounts; on the Mac at home there are none.
  const family = authOn && signed !== null;
  const [open, setOpen] = useState<string[]>(() => openSections(family ? "family" : "players"));
  const toggle = (id: string) => {
    const next = open.includes(id) ? open.filter((x) => x !== id) : [...open, id];
    setOpen(next);
    try {
      sessionStorage.setItem(SECTIONS_KEY, JSON.stringify(next));
    } catch {
      /* this screen only */
    }
  };

  useEffect(() => {
    getPinState().then(setPinState, (e) => setError(message(e)));
  }, []);

  const leave = () => go(player ? "lobby" : "players");

  /** Typed twice the same, a new PIN is chosen. `current` is the old one when changing it. */
  const choose = async (typed: string, current?: string): Promise<string | null> => {
    if (first === null) {
      setFirst(typed);
      return null;
    }
    setFirst(null);
    if (typed !== first) return "Those two did not match. Start again.";
    try {
      await choosePin(typed, current);
      setData(await getGrownup(typed));
      setPin(typed);
      setPinState({ set: true, mayChoose: false });
      if (current) setNotice("The PIN is changed.");
      setChanging(false);
      return null;
    } catch (e) {
      // A first PIN refused: someone chose one meanwhile, or this is not the
      // Mac. Ask again which it is, so the screen offers only what can be done.
      if (current === undefined) getPinState().then(setPinState, () => {});
      return message(e);
    }
  };

  const enter = async (typed: string): Promise<string | null> => {
    try {
      setData(await getGrownup(typed));
      setPin(typed);
      return null;
    } catch (e) {
      return message(e);
    }
  };

  if (pinState === null) {
    return (
      <main className="screen items-center justify-center text-center">
        {error ? (
          <div role="alert" className="panel panel-cyan max-w-xl">
            <p className="font-display m-0 text-sm text-cyan">No signal</p>
            <p className="mt-4">{error}</p>
            <button type="button" className="btn btn-quiet mt-4" onClick={leave}>
              Back
            </button>
          </div>
        ) : (
          <p className="font-display blink text-sm text-dim">Loading</p>
        )}
      </main>
    );
  }
  if (!pinState.set && !pinState.mayChoose) {
    return (
      <main className="screen items-center justify-center text-center">
        <div className="panel panel-cyan max-w-xl">
          <h1 className="font-display glow m-0 text-sm text-cyan">No PIN yet</h1>
          {authOn ? (
            <p className="mt-4 mb-0">The grown-up who made this arcade chooses it, signed in on their own device.</p>
          ) : (
            <>
              <p className="mt-4 mb-0">A grown-up chooses it on the Mac.</p>
              <p className="mt-2 mb-0 break-all text-cyan">http://localhost:38900</p>
            </>
          )}
          <button type="button" className="btn btn-quiet mt-4" onClick={leave}>
            Back
          </button>
        </div>
      </main>
    );
  }
  if (pin === null || data === null) {
    return (
      <main className="screen">
        {pinState.set ? (
          <PinPad title="Grown-ups only" hint="Type the PIN." onPin={enter} onCancel={leave} />
        ) : (
          <PinPad
            title={first === null ? "Choose a grown-up PIN" : "Type it again"}
            hint={first === null ? "Four digits. You will need it to hand over a prize, so pick one a six-year-old will not guess." : "The same four digits, to be sure."}
            onPin={(typed) => choose(typed)}
            onCancel={leave}
          />
        )}
      </main>
    );
  }

  if (checking) return <SoundCheck onBack={() => setChecking(false)} />;

  /** Do one thing behind the PIN, then read everything again. */
  const act = async (what: (pin: string) => Promise<unknown>, done?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await what(pin);
      const fresh = await getGrownup(pin);
      setData(fresh);
      setError(null);
      setNotice(done ?? null);
      // The rest of the arcade shows players and tickets too.
      void reload();
      const me = fresh.players.find((p) => p.id === player?.id);
      if (me) setTickets(me.tickets);
      return true;
    } catch (e) {
      setNotice(null);
      setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="screen">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display glow m-0 text-base text-cyan">Grown-ups</h1>
        <div className="flex flex-wrap gap-3">
          {authOn && (
            <button type="button" className="btn btn-bad" onClick={() => void signOut().then(() => go("home"))}>
              Sign out
            </button>
          )}
          <button type="button" className="btn" onClick={leave}>
            Done
          </button>
        </div>
      </header>
      <p className="mt-3 mb-0 text-dim">Tickets are earned by playing: one for a right answer on Easy, two on Arcade, and bonuses for stars, badges and beating a best. A prize is handed over at the Prize Counter, with this PIN.</p>

      {error && (
        <p role="alert" className="panel panel-cyan mt-3 text-cyan">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="panel panel-cyan mt-3">
          {notice}
        </p>
      )}

      {family && signed && (
        <Section id="family" title="Family" open={open.includes("family")} onToggle={() => toggle("family")}>
          <Family pin={pin} signed={signed} />
        </Section>
      )}
      <Section id="players" title="Players" open={open.includes("players")} onToggle={() => toggle("players")}>
          {data.players.length ? (
            <ul className="m-0 mt-1 list-none p-0">
              {data.players.map((p) => (
                <PlayerRow
                  key={p.id}
                  p={p}
                  busy={busy}
                  onOpen={(gameId, level) => void act((k) => openLevelFor(k, { playerId: p.id, gameId, level }), `Opened for ${p.name}.`)}
                  onChange={(id, input) => changePlayerAsGrownup(pin, id, input)}
                  onChanged={(changed) => void act(async () => {}, `Saved: ${changed.name}.`)}
                  onRetire={() => void act((k) => retirePlayer(k, p.id), `${p.name} is retired.`)}
                />
              ))}
            </ul>
          ) : (
            <p className="panel mt-1 text-dim">Nobody has joined the arcade yet.</p>
          )}
          <AddPlayers players={data.players} busy={busy} onAdd={(inputs) => act((k) => addPlayers(k, inputs), inputs.length === 1 ? `${inputs[0].name} has joined.` : `${inputs.length} players have joined.`)} />
      </Section>
      <Section id="spelling" title="Spelling" open={open.includes("spelling")} onToggle={() => toggle("spelling")}>
        <SpellingLists pin={pin} players={data.players} />
      </Section>
      <Section id="prizes" title="Prizes" open={open.includes("prizes")} onToggle={() => toggle("prizes")}>
          <ul className="m-0 mt-1 list-none p-0">
            {data.prizes.map((z) =>
              prizeForm?.editing?.id === z.id ? (
                <li key={z.id}>
                  <PrizeForm editing={z} busy={busy} onCancel={() => setPrizeForm(null)} onSave={(f) => void act((k) => changePrize(k, z.id, f), "Saved.").then((ok) => ok && setPrizeForm(null))} />
                </li>
              ) : (
                <li key={z.id} className="panel flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Picture id={z.icon} size={40} />
                  <span className="min-w-32 flex-1">
                    {z.name}
                    {z.badge && <span className="block text-dim">Also needs the {badgeById(z.badge)?.title ?? z.badge} badge</span>}
                  </span>
                  <span className="flex items-center gap-2 text-yellow">
                    <Sprite id="ticket" size={28} />
                    <span className="font-display text-sm">{z.cost}</span>
                  </span>
                  <button type="button" className="btn btn-quiet" onClick={() => setPrizeForm({ editing: z })}>
                    Change
                  </button>
                  <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void act((k) => removePrize(k, z.id), `${z.name} is off the shelf.`)}>
                    Remove
                  </button>
                </li>
              ),
            )}
          </ul>
          {prizeForm && !prizeForm.editing ? (
            <PrizeForm editing={null} busy={busy} onCancel={() => setPrizeForm(null)} onSave={(f) => void act((k) => addPrize(k, f), `${f.name} is on the shelf.`).then((ok) => ok && setPrizeForm(null))} />
          ) : (
            <button type="button" className="btn btn-cyan mt-2 self-start" onClick={() => setPrizeForm({ editing: null })}>
              Add a prize
            </button>
          )}
          {data.handed.length > 0 && (
            <>
              <h3 className="font-display mt-4 mb-0 text-xs text-dim">Prizes handed over</h3>
              <ul className="panel mt-1 list-none">
                {data.handed.map((h) => (
                  <li key={h.id} className="flex items-center gap-3 py-1">
                    <Picture id={h.icon} size={28} />
                    <span className="flex-1">
                      {h.player}: {h.name}
                    </span>
                    <span className="text-dim">
                      {h.cost} tickets, {day(h.at)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
      </Section>
      <Section id="tickets" title="Tickets" open={open.includes("tickets")} onToggle={() => toggle("tickets")}>
        {data.players.length > 0 && (
          <ul className="m-0 list-none p-0">
            {data.players.map((p) => (
              <TicketRow
                key={p.id}
                p={p}
                busy={busy}
                onAdjust={(delta, note) => act((k) => adjustTickets(k, { playerId: p.id, delta, ...(note.trim() ? { note } : {}) }), `${p.name}: ${delta > 0 ? `${delta} tickets added` : `${-delta} tickets taken away`}.`)}
              />
            ))}
          </ul>
        )}
          {data.ledger.length > 0 && (
            <>
              <h3 className="font-display mt-4 mb-0 text-xs text-dim">Latest tickets</h3>
              <ul className="panel mt-1 list-none">
                {data.ledger.map((l) => (
                  <li key={l.id} className="flex gap-3 py-0.5">
                    <span className="w-20 shrink-0 truncate text-magenta sm:w-24">{l.name}</span>
                    <span className={`w-12 shrink-0 text-right sm:w-16 ${l.delta > 0 ? "text-yellow" : "text-fg"}`}>{l.delta > 0 ? `+${l.delta}` : l.delta}</span>
                    <span className="flex-1">{why(l)}</span>
                    <span className="text-dim max-sm:hidden">{day(l.at)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
      </Section>
      <Section id="settings" title="Settings" open={open.includes("settings")} onToggle={() => toggle("settings")}>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-quiet" onClick={() => setChanging(true)}>
            Change PIN
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setChecking(true)}>
            Sound check
          </button>
        </div>
        {family && signed.arcade.role === "owner" && <HandOver pin={pin} signed={signed} />}
        <LegalLinks className="mt-4 justify-start!" />
      </Section>

      {changing && (
        <PinPad
          title={first === null ? "The new PIN" : "Type it again"}
          hint={first === null ? "Four digits." : "The same four digits, to be sure."}
          onPin={(typed) => choose(typed, pin)}
          onCancel={() => {
            setFirst(null);
            setChanging(false);
          }}
        />
      )}
    </main>
  );
}
