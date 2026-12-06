import { useEffect, useRef, useState, type FormEvent } from "react";
import { KINDS, LIST_MAX, LIST_MIN, LIST_NAME_MAX, cleanListName, SENTENCE_MAX, TOP_RUNG, WORD_MAX, cleanList, cleanSentence, cleanWord, wordsFrom, type ListWord, type WordKind } from "../../shared/spellinghive/list.ts";
import { clipUrl, shareLink, shareTokenFrom, type GrownupPlayer, type GrownupSpellingReply, type SharedSpellingReply, type SpellingList, type SpellingTest, type SpellingWord } from "../../shared/wire.ts";
import { ApiError, getSharedSpelling, getSpelling, hearSpelling, importSpelling, saveSpelling, shareSpelling } from "../api/client.ts";
import { forgetSharedList, pendingSharedList } from "../sharedlist.ts";
import { Cell } from "../games/spellinghive/Hive.tsx";
import { say } from "../speech.ts";
import { AvatarSprite, Sprite } from "../sprites/Sprite.tsx";

// Grown-ups, Spelling: each player's list for Spelling Hive. A grown-up
// types this week's words (and, for a word that needs one, a sentence to
// say with it), for one player or several. Saving has every new word said
// by the arcade's voice (web/server/spelling.ts), so a saved list can
// always be heard, here and in the game. A word is a core word or a trick
// word, as a school's sheet has them: typed in its own group, shown in it.

/** A kind's name, as a heading and inside a sentence. */
const KIND_NAME: Record<WordKind, { title: string; one: string; hint: string }> = {
  core: { title: "Core words", one: "core word", hint: "Words that follow this week's pattern." },
  trick: { title: "Trick words", one: "trick word", hint: "Words that do not sound out, learned by heart." },
};

const message = (e: unknown) => (e instanceof ApiError ? e.message : String(e));
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

interface Row {
  /** Stable while the row is on screen (React's key). */
  id: number;
  kind: WordKind;
  word: string;
  sentence: string;
}

let nextRow = 1;
const row = (kind: WordKind, word = "", sentence = ""): Row => ({ id: nextRow++, kind, word, sentence });
const rowsOf = (list: SpellingList | undefined): Row[] => (list ? list.words.map((w) => row(w.kind, w.word, w.sentence ?? "")) : [row("core"), row("core"), row("core")]);
/** The words of one kind, in the list's order. */
const ofKind = <W extends { kind: WordKind }>(words: W[], kind: WordKind): W[] => words.filter((w) => w.kind === kind);

/** What is said for a word: the word, its sentence, the word again. */
const hear = (w: Pick<SpellingWord, "clip" | "sentenceClip">) => void say(w.sentenceClip ? [clipUrl(w.clip), clipUrl(w.sentenceClip), clipUrl(w.clip)] : [clipUrl(w.clip)], { gap: 0.35 });

function Editor({ pin, voice, player, others, list, busy, onSave, onCancel }: { pin: string; voice: boolean; player: GrownupPlayer; others: GrownupPlayer[]; list: SpellingList | undefined; busy: boolean; onSave: (playerIds: string[], words: ListWord[], fresh: boolean, name: string | null) => void; onCancel: () => void }) {
  const [rows, setRows] = useState<Row[]>(() => rowsOf(list));
  const [name, setName] = useState(list?.name ?? "");
  const named = cleanListName(name);
  const [paste, setPaste] = useState("");
  const [also, setAlso] = useState<string[]>([]);
  // Rows left empty are not part of the list. It is kept a group at a time: the core words, then the trick words.
  const typed = KINDS.flatMap((kind) => ofKind(rows, kind)).filter((r) => r.word.trim() || r.sentence.trim());
  const clean = cleanList(typed.map((r) => ({ word: r.word, kind: r.kind, sentence: r.sentence })));
  // A sentence typed with no word: told by its place in its own group, which is how the rows are numbered here.
  const wordless = typed.find((r) => !r.word.trim());
  const fault = named === false ? `The list's name: up to ${LIST_NAME_MAX} letters, digits and plain marks.` : wordless ? `${KIND_NAME[wordless.kind].title}, row ${ofKind(rows, wordless.kind).indexOf(wordless) + 1}: type the word this sentence goes with.` : typeof clean === "string" ? clean : null;
  const pasted = wordsFrom(paste);
  const room = LIST_MAX - typed.length;

  const change = (id: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addPasted = (kind: WordKind) => {
    const have = new Set(typed.map((r) => cleanWord(r.word)));
    const fresh = pasted.words.filter((w) => !have.has(w)).slice(0, room);
    setRows([...typed, ...fresh.map((w) => row(kind, w))]);
    setPaste("");
  };
  const adding = Math.min(pasted.words.length, Math.max(room, 0));
  const submit = (fresh: boolean) => (ev: FormEvent) => {
    ev.preventDefault();
    // A name left as it was is not sent: the list keeps it, a new week is
    // numbered afresh, and anyone else given the list is numbered in their
    // own order. A name typed is sent; one cleared is sent empty: numbered.
    if (typeof clean !== "string" && named !== false && !busy) onSave([player.id, ...also], clean, fresh, list && named === list.name ? null : (named ?? ""));
  };
  /** The saved word a row still spells, sentence and all: it is heard without asking for anything. */
  const savedAs = (r: Row) => list?.words.find((w) => w.word === cleanWord(r.word) && (w.sentence ?? null) === cleanSentence(r.sentence));
  /** What a row would be said as, once it is a word (and a sentence) a list can hold; else null. */
  const sayable = (r: Row) => {
    const [word, sentence] = [cleanWord(r.word), cleanSentence(r.sentence)];
    return word && sentence !== false ? { word, sentence } : null;
  };
  // A row not saved yet is said by the arcade's voice when its speaker is
  // pressed: the very clip a save would make, so it is made once. The
  // server is asked each time (it makes nothing it holds): a clip this form
  // remembered could have been dropped by a save elsewhere since.
  const [asking, setAsking] = useState<number | null>(null);
  const [unheard, setUnheard] = useState<string | null>(null);
  const hearRow = async (r: Row) => {
    const saved = savedAs(r);
    if (saved) return hear(saved);
    const what = sayable(r);
    if (!what || asking !== null) return;
    setAsking(r.id);
    setUnheard(null);
    try {
      hear(await hearSpelling(pin, what));
    } catch (e) {
      setUnheard(message(e));
    } finally {
      setAsking(null);
    }
  };

  return (
    <form className="panel panel-cyan mt-2" onSubmit={submit(false)}>
      <p className="font-display m-0 flex items-center gap-2 text-xs text-cyan">
        <AvatarSprite avatar={player.avatar} colour={player.colour} size={28} />
        <span>
          Words for <span className="text-magenta">{player.name}</span>
        </span>
      </p>
      <p className="mt-2 mb-0 text-dim">
        {LIST_MIN} to {LIST_MAX} words in all, in small letters, up to {WORD_MAX} letters each. A sentence is optional: it is said between the word and the word again, which tells there from their. Press a speaker to hear a word as the arcade will say it.
      </p>
      <label className="mt-3 block">
        Name
        <input className="field field-plain block" value={name} maxLength={LIST_NAME_MAX} autoComplete="off" placeholder="Spelling List (numbered if left empty)" onChange={(ev) => setName(ev.target.value)} />
      </label>
      {KINDS.map((kind) => {
        const name = KIND_NAME[kind];
        const mine = ofKind(rows, kind);
        return (
          <fieldset key={kind} className="m-0 mt-4 border-0 p-0">
            <legend className="p-0">
              <span className="font-display text-xs text-cyan">{name.title}</span> <span className="text-dim">{name.hint}</span>
            </legend>
            <ol className="m-0 list-none p-0">
              {mine.map((r, i) => {
                // A saved row's clip is there to play whether or not the voice can make new ones.
                const can = savedAs(r) !== undefined || (voice && sayable(r) !== null);
                const nth = `${name.one} ${i + 1}`;
                return (
                  <li key={r.id} className="mt-2 grid grid-cols-[1.5rem_1fr_auto_auto] items-center gap-2 sm:grid-cols-[1.5rem_11rem_1fr_auto_auto]">
                    <span className="text-right text-dim">{i + 1}</span>
                    <input className="field field-plain sm-letter w-auto! min-w-0 max-sm:col-span-3" aria-label={`The ${nth}`} value={r.word} maxLength={WORD_MAX + 2} autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="word" onChange={(ev) => change(r.id, { word: ev.target.value })} />
                    <input className="field field-plain w-auto! min-w-0 max-sm:col-start-2" aria-label={`A sentence for ${nth}`} value={r.sentence} maxLength={SENTENCE_MAX} autoComplete="off" placeholder="A sentence (optional)" onChange={(ev) => change(r.id, { sentence: ev.target.value })} />
                    <button type="button" className="btn btn-quiet" disabled={!can || asking !== null} aria-label={can ? `Hear ${cleanWord(r.word)}` : "Type a word to hear it"} title={can ? "Hear it as the arcade will say it" : "Type a word to hear it"} onClick={() => void hearRow(r)}>
                      {asking === r.id ? "…" : <Sprite id="speaker" size={20} />}
                    </button>
                    <button type="button" className="btn btn-quiet" aria-label={`Take out ${nth}`} onClick={() => setRows((all) => all.filter((x) => x.id !== r.id))}>
                      ×
                    </button>
                  </li>
                );
              })}
            </ol>
            <button type="button" className="btn btn-quiet mt-2" disabled={rows.length >= LIST_MAX} onClick={() => setRows((all) => [...all, row(kind)])}>
              Add a {name.one}
            </button>
          </fieldset>
        );
      })}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="block min-w-48 flex-1">
          Or paste several
          <textarea className="field field-plain block" rows={2} value={paste} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder={"ship, fish, dish"} onChange={(ev) => setPaste(ev.target.value)} />
        </label>
        {KINDS.map((kind) => (
          <button key={kind} type="button" className="btn btn-quiet" disabled={!adding} onClick={() => addPasted(kind)}>
            {adding > 1 ? `Add ${adding} as ${KIND_NAME[kind].one}s` : `Add as a ${KIND_NAME[kind].one}`}
          </button>
        ))}
      </div>
      {pasted.skipped.length > 0 && <p className="mt-2 mb-0 text-dim">Not words a list can hold: {pasted.skipped.slice(0, 6).join(", ")}</p>}

      {others.length > 0 && (
        <fieldset className="m-0 mt-4 border-0 p-0">
          <legend className="p-0 text-dim">Give the same list to (a list they have now is kept as an old one)</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {others.map((o) => (
              <button key={o.id} type="button" className="panel pick flex items-center gap-2 py-1!" aria-pressed={also.includes(o.id)} onClick={() => setAlso((ids) => (ids.includes(o.id) ? ids.filter((x) => x !== o.id) : [...ids, o.id]))}>
                <AvatarSprite avatar={o.avatar} colour={o.colour} size={24} />
                <span className="font-display text-xs">{o.name}</span>
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {unheard && (
        <p role="alert" className="mt-3 mb-0 text-cyan">
          {unheard}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        <p className="m-0 flex-1 text-dim" role={fault && typed.length ? "alert" : undefined}>
          {fault && typed.length ? fault : `${typed.length} ${typed.length === 1 ? "word" : "words"}. Saving has each new one said by the arcade's voice; it takes a few seconds.`}
        </p>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
        {list && (
          <button type="button" className="btn btn-quiet" disabled={fault !== null || busy} onClick={submit(true)} title="Last week's list is kept, and these words become the new one">
            Save as a new week
          </button>
        )}
        <button type="submit" className="btn btn-cyan" disabled={fault !== null || busy}>
          {busy ? "Saving…" : list ? "Save changes" : "Save the list"}
        </button>
      </div>
    </form>
  );
}

/**
 * ". Last test 3 Dec: 5 of 6 right", counting only words still on the list;
 * nothing if no test asked any of them. A list of both kinds says each:
 * "4 of 5 core words, 1 of 1 trick words right".
 */
function tested(list: SpellingList, test: SpellingTest | undefined): string {
  if (!test) return "";
  const score = (words: SpellingList["words"]) => {
    const asked = words.flatMap((w) => (test.words[w.word] ? [test.words[w.word]] : []));
    return { right: asked.filter((a) => a.correct).length, of: asked.length };
  };
  const all = score(list.words);
  if (!all.of) return "";
  const each = KINDS.map((kind) => ({ kind, ...score(ofKind(list.words, kind)) })).filter((k) => k.of);
  const told = each.length > 1 ? each.map((k) => `${k.right} of ${k.of} ${KIND_NAME[k.kind].one}s`).join(", ") : `${all.right} of ${all.of}`;
  return `. Last test ${day(test.at)}: ${told} right`;
}

/**
 * A list as a grown-up reads it: each word with its cell of the hive (how
 * far up the ladder it is), and, for a word missed in the newest Test, what
 * was typed.
 */
function Words({ list, test }: { list: SpellingList; test: SpellingTest | undefined }) {
  // A list of one kind reads as it always did; one of both has each group under its name.
  const groups = KINDS.map((kind) => ({ kind, words: ofKind(list.words, kind) })).filter((g) => g.words.length);
  return (
    <>
      {groups.map((g) => (
        <span key={g.kind} className="block">
          {groups.length > 1 && <span className="block text-dim">{KIND_NAME[g.kind].title}</span>}
          <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0" aria-label={KIND_NAME[g.kind].title}>
            {g.words.map((w) => {
              const last = test?.words[w.word];
              return (
                <li key={w.word} className="flex max-w-full flex-wrap items-center gap-x-1" aria-label={`${w.word}: ${Math.min(w.rung, TOP_RUNG)} of ${TOP_RUNG}${w.sealed && w.rung >= TOP_RUNG ? ", written by hand" : ""}${last ? (last.correct ? ", right in the test" : `, typed ${last.made} in the test`) : ""}`}>
                  <button type="button" className="sl-word" title={`Hear ${w.word}`} onClick={() => hear(w)}>
                    <Cell rung={w.rung} sealed={w.sealed} size={20} />
                    <span className="sm-letter">{w.word}</span>
                  </button>
                  {last && !last.correct && (
                    <span className="text-dim">
                      (typed <span className="sm-letter">{last.made}</span>)
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </span>
      ))}
    </>
  );
}

/**
 * A list someone shared, by its link: looked at, then copied for players
 * of this arcade. Opened from a link, the list is here already; a link can
 * also be pasted. A copy: later changes to either list do not reach the other.
 */
function Import({ pin, players, onDone }: { pin: string; players: GrownupPlayer[]; onDone: (data: GrownupSpellingReply, said: string) => void }) {
  const [link, setLink] = useState("");
  const [found, setFound] = useState<{ token: string; list: SharedSpellingReply } | null>(null);
  const [who, setWho] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const look = async (token: string | null) => {
    if (!token) return setFault("That is not a shared list's link.");
    setBusy(true);
    setFault(null);
    try {
      setFound({ token, list: await getSharedSpelling(pin, token) });
    } catch (e) {
      setFault(message(e));
      forgetSharedList();
    } finally {
      setBusy(false);
    }
  };
  // A link opened on this device: its list is looked up once, and shown.
  useEffect(() => {
    const waiting = pendingSharedList();
    if (!waiting) return;
    box.current?.scrollIntoView({ block: "center" });
    getSharedSpelling(pin, waiting).then(
      (list) => setFound({ token: waiting, list }),
      (e) => {
        setFault(message(e));
        forgetSharedList();
      },
    );
  }, [pin]);

  const close = () => {
    forgetSharedList();
    setFound(null);
    setWho([]);
    setLink("");
  };
  const take = async () => {
    if (!found || !who.length || busy) return;
    setBusy(true);
    setFault(null);
    try {
      const data = await importSpelling(pin, { token: found.token, playerIds: who });
      const names = players.filter((p) => who.includes(p.id)).map((p) => p.name);
      onDone(data, `${found.list.name} is now ${names.join(", ")}'s list. Press a word to hear it.`);
      close();
    } catch (e) {
      setFault(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={box} className="panel mt-3">
      <p className="font-display m-0 text-xs text-cyan">A list someone shared</p>
      {!found && (
        <form
          className="mt-2 flex flex-wrap items-end gap-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            void look(shareTokenFrom(link));
          }}
        >
          <label className="block min-w-48 flex-1">
            Paste its link
            <input className="field field-plain block" value={link} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="https://…/#/list/…" onChange={(ev) => setLink(ev.target.value)} />
          </label>
          <button type="submit" className="btn btn-quiet" disabled={!link.trim() || busy}>
            {busy ? "Looking…" : "Look"}
          </button>
        </form>
      )}
      {found && (
        <>
          <p className="mt-2 mb-0">
            <span className="text-cyan">{found.list.name}</span>: {found.list.words.length} words
          </p>
          {KINDS.map((kind) => {
            const words = ofKind(found.list.words, kind);
            return words.length ? (
              <p key={kind} className="mt-1 mb-0">
                <span className="text-dim">{KIND_NAME[kind].title}: </span>
                <span className="sm-letter">{words.map((w) => w.word).join("  ")}</span>
              </p>
            ) : null;
          })}
          {found.list.words.some((w) => w.sentence) && <p className="mt-1 mb-0 text-dim">Sentences: {found.list.words.flatMap((w) => (w.sentence ? [w.sentence] : [])).join(" ")}</p>}
          <fieldset className="m-0 mt-3 border-0 p-0">
            <legend className="p-0 text-dim">Give a copy to (a list they have now is kept as an old one)</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {players.map((o) => (
                <button key={o.id} type="button" className="panel pick flex items-center gap-2 py-1!" aria-pressed={who.includes(o.id)} onClick={() => setWho((ids) => (ids.includes(o.id) ? ids.filter((x) => x !== o.id) : [...ids, o.id]))}>
                  <AvatarSprite avatar={o.avatar} colour={o.colour} size={24} />
                  <span className="font-display text-xs">{o.name}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <div className="mt-3 flex flex-wrap justify-end gap-3">
            <button type="button" className="btn btn-quiet" onClick={close}>
              Not now
            </button>
            <button type="button" className="btn btn-cyan" disabled={!who.length || busy} onClick={() => void take()}>
              {busy ? "Copying…" : "Use this list"}
            </button>
          </div>
        </>
      )}
      {fault && (
        <p role="alert" className="mt-2 mb-0 text-cyan">
          {fault}
        </p>
      )}
    </div>
  );
}

/** A list's link, to send to another grown-up, and the way to switch it off. */
function Shared({ token, busy, onStop }: { token: string; busy: boolean; onStop: () => void }) {
  const link = shareLink(window.location.origin, token);
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard?.writeText(link).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  return (
    <div className="mt-2 flex w-full flex-wrap items-end gap-3">
      <label className="block min-w-48 flex-1">
        <span className="text-dim">Anyone with this link who has an arcade can copy this list: its name, words and sentences, nothing of the player.</span>
        <input className="field field-plain block" readOnly value={link} aria-label="The list's link" onFocus={(ev) => ev.target.select()} />
      </label>
      <button type="button" className="btn btn-quiet" onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </button>
      <button type="button" className="btn btn-quiet" disabled={busy} onClick={onStop}>
        Stop sharing
      </button>
    </div>
  );
}

export function SpellingLists({ pin, players }: { pin: string; players: GrownupPlayer[] }) {
  const [data, setData] = useState<GrownupSpellingReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    getSpelling(pin).then(
      (d) => live && setData(d),
      (e) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [pin]);

  const save = async (playerIds: string[], words: ListWord[], fresh: boolean, name: string | null) => {
    setBusy(true);
    setNotice(null);
    try {
      setData(await saveSpelling(pin, { playerIds, words, fresh, name }));
      setError(null);
      setEditing(null);
      const names = players.filter((p) => playerIds.includes(p.id)).map((p) => p.name);
      setNotice(`Saved ${words.length} words for ${names.join(", ")}. Press a word to hear it.`);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const share = async (playerId: string, on: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      setData(await shareSpelling(pin, { playerId, on }));
      setError(null);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  if (!players.length) return <p className="panel mt-1 text-dim">Add a player first: a spelling list is a player's.</p>;
  return (
    <>
      <p className="mt-1 mb-0 text-dim">This week's spelling words, for Spelling Hive (in Reading): it asks each word with less help each time, up to hearing it and typing it.</p>
      {error && (
        <p role="alert" className="panel panel-cyan mt-2 text-cyan">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="panel panel-cyan mt-2">
          {notice}
        </p>
      )}
      {data && !data.voice && <p className="panel mt-2 text-dim">The arcade's voice is not set up on this server yet, so a list cannot be saved (docs/HOSTING.md, AZURE_SPEECH_KEY).</p>}
      {!data && !error && <p className="mt-2 text-dim">…</p>}
      {data && (
        <ul className="m-0 mt-2 list-none p-0">
          {players.map((p) => {
            const list = data.lists[p.id];
            if (editing === p.id) {
              return (
                <li key={p.id}>
                  <Editor pin={pin} voice={data.voice} player={p} others={players.filter((o) => o.id !== p.id)} list={list} busy={busy} onSave={(ids, words, fresh, name) => void save(ids, words, fresh, name)} onCancel={() => setEditing(null)} />
                </li>
              );
            }
            return (
              <li key={p.id} className="panel flex flex-wrap items-center gap-x-4 gap-y-2">
                <AvatarSprite avatar={p.avatar} colour={p.colour} size={32} />
                <span className="font-display w-24 truncate text-xs text-magenta">{p.name}</span>
                <span className="min-w-40 flex-1">
                  {list ? (
                    <>
                      <Words list={list} test={data.tests[p.id]} />
                      <span className="block text-dim">
                        <span className="text-cyan">{list.name}</span>: {list.words.length} words, since {day(list.startedAt)}
                        {tested(list, data.tests[p.id])}. Press a word to hear it.
                      </span>
                    </>
                  ) : (
                    <span className="text-dim">No list yet</span>
                  )}
                </span>
                {list && !data.shares[p.id] && (
                  <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void share(p.id, true)}>
                    Share
                  </button>
                )}
                <button type="button" className="btn btn-quiet" disabled={editing !== null} onClick={() => setEditing(p.id)}>
                  {list ? "Change" : "Add a list"}
                </button>
                {list && data.shares[p.id] && <Shared token={data.shares[p.id]} busy={busy} onStop={() => void share(p.id, false)} />}
              </li>
            );
          })}
        </ul>
      )}
      {data && (
        <Import
          pin={pin}
          players={players}
          onDone={(d, said) => {
            setData(d);
            setError(null);
            setNotice(said);
          }}
        />
      )}
    </>
  );
}
