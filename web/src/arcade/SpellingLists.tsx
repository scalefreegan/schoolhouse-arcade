import { useEffect, useState, type FormEvent } from "react";
import { LIST_MAX, LIST_MIN, SENTENCE_MAX, TOP_RUNG, WORD_MAX, cleanList, cleanSentence, cleanWord, wordsFrom } from "../../shared/spellinghive/list.ts";
import { clipUrl, type GrownupPlayer, type GrownupSpellingReply, type SpellingList, type SpellingTest, type SpellingWord } from "../../shared/wire.ts";
import { ApiError, getSpelling, saveSpelling } from "../api/client.ts";
import { Cell } from "../games/spellinghive/Hive.tsx";
import { say } from "../speech.ts";
import { AvatarSprite, Sprite } from "../sprites/Sprite.tsx";

// Grown-ups, Spelling: each player's list for Spelling Hive. A grown-up
// types this week's words (and, for a word that needs one, a sentence to
// say with it), for one player or several. Saving has every new word said
// by the arcade's voice (web/server/spelling.ts), so a saved list can
// always be heard, here and in the game.

const message = (e: unknown) => (e instanceof ApiError ? e.message : String(e));
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

interface Row {
  /** Stable while the row is on screen (React's key). */
  id: number;
  word: string;
  sentence: string;
}

let nextRow = 1;
const row = (word = "", sentence = ""): Row => ({ id: nextRow++, word, sentence });
const rowsOf = (list: SpellingList | undefined): Row[] => (list ? list.words.map((w) => row(w.word, w.sentence ?? "")) : [row(), row(), row()]);

/** What is said for a word: the word, its sentence, the word again. */
const hear = (w: SpellingWord) => void say(w.sentenceClip ? [clipUrl(w.clip), clipUrl(w.sentenceClip), clipUrl(w.clip)] : [clipUrl(w.clip)], { gap: 0.35 });

function Editor({ player, others, list, busy, onSave, onCancel }: { player: GrownupPlayer; others: GrownupPlayer[]; list: SpellingList | undefined; busy: boolean; onSave: (playerIds: string[], words: { word: string; sentence: string | null }[], fresh: boolean) => void; onCancel: () => void }) {
  const [rows, setRows] = useState<Row[]>(() => rowsOf(list));
  const [paste, setPaste] = useState("");
  const [also, setAlso] = useState<string[]>([]);
  // Rows left empty are not part of the list.
  const typed = rows.filter((r) => r.word.trim() || r.sentence.trim());
  const clean = cleanList(typed.map((r) => ({ word: r.word, sentence: r.sentence })));
  const fault = typeof clean === "string" ? clean : null;
  const pasted = wordsFrom(paste);
  const room = LIST_MAX - typed.length;

  const change = (id: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addPasted = () => {
    const have = new Set(typed.map((r) => cleanWord(r.word)));
    const fresh = pasted.words.filter((w) => !have.has(w)).slice(0, room);
    setRows([...typed, ...fresh.map((w) => row(w))]);
    setPaste("");
  };
  const submit = (fresh: boolean) => (ev: FormEvent) => {
    ev.preventDefault();
    if (typeof clean !== "string" && !busy) onSave([player.id, ...also], clean, fresh);
  };
  /** The saved word a row still spells, sentence and all: it can be heard as it will be said. */
  const savedAs = (r: Row) => list?.words.find((w) => w.word === cleanWord(r.word) && (w.sentence ?? null) === cleanSentence(r.sentence));

  return (
    <form className="panel panel-cyan mt-2" onSubmit={submit(false)}>
      <p className="font-display m-0 flex items-center gap-2 text-xs text-cyan">
        <AvatarSprite avatar={player.avatar} colour={player.colour} size={28} />
        <span>
          Words for <span className="text-magenta">{player.name}</span>
        </span>
      </p>
      <p className="mt-2 mb-0 text-dim">
        {LIST_MIN} to {LIST_MAX} words, in small letters, up to {WORD_MAX} letters each. A sentence is optional: it is said between the word and the word again, which tells there from their.
      </p>
      <ol className="m-0 mt-3 list-none p-0">
        {rows.map((r, i) => {
          const saved = savedAs(r);
          return (
            <li key={r.id} className="mt-2 grid grid-cols-[1.5rem_1fr_auto_auto] items-center gap-2 sm:grid-cols-[1.5rem_11rem_1fr_auto_auto]">
              <span className="text-right text-dim">{i + 1}</span>
              <input className="field field-plain sm-letter w-auto! min-w-0 max-sm:col-span-3" aria-label={`Word ${i + 1}`} value={r.word} maxLength={WORD_MAX + 2} autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="word" onChange={(ev) => change(r.id, { word: ev.target.value })} />
              <input className="field field-plain w-auto! min-w-0 max-sm:col-start-2" aria-label={`A sentence for word ${i + 1}`} value={r.sentence} maxLength={SENTENCE_MAX} autoComplete="off" placeholder="A sentence (optional)" onChange={(ev) => change(r.id, { sentence: ev.target.value })} />
              <button type="button" className="btn btn-quiet" disabled={!saved} aria-label={saved ? `Hear ${saved.word}` : "Save the list to hear this word"} onClick={() => saved && hear(saved)}>
                <Sprite id="speaker" size={20} />
              </button>
              <button type="button" className="btn btn-quiet" aria-label={`Take out word ${i + 1}`} onClick={() => setRows((all) => all.filter((x) => x.id !== r.id))}>
                ×
              </button>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <button type="button" className="btn btn-quiet" disabled={rows.length >= LIST_MAX} onClick={() => setRows((all) => [...all, row()])}>
          Add a word
        </button>
        <label className="block min-w-48 flex-1">
          Or paste several
          <textarea className="field field-plain block" rows={2} value={paste} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder={"ship, fish, dish"} onChange={(ev) => setPaste(ev.target.value)} />
        </label>
        <button type="button" className="btn btn-quiet" disabled={!pasted.words.length || room <= 0} onClick={addPasted}>
          {pasted.words.length > 1 ? `Add ${Math.min(pasted.words.length, Math.max(room, 0))} words` : "Add"}
        </button>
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

/** ". Last test 3 Dec: 5 of 6 right", counting only words still on the list; nothing if no test asked any of them. */
function tested(list: SpellingList, test: SpellingTest | undefined): string {
  const asked = list.words.flatMap((w) => (test?.words[w.word] ? [test.words[w.word]] : []));
  return test && asked.length ? `. Last test ${day(test.at)}: ${asked.filter((a) => a.correct).length} of ${asked.length} right` : "";
}

/**
 * A list as a grown-up reads it: each word with its cell of the hive (how
 * far up the ladder it is), and, for a word missed in the newest Test, what
 * was typed.
 */
function Words({ list, test }: { list: SpellingList; test: SpellingTest | undefined }) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">
      {list.words.map((w) => {
        const last = test?.words[w.word];
        return (
          <li key={w.word} className="flex max-w-full flex-wrap items-center gap-x-1" aria-label={`${w.word}: ${Math.min(w.rung, TOP_RUNG)} of ${TOP_RUNG}${w.sealed && w.rung >= TOP_RUNG ? ", written by hand" : ""}${last ? (last.correct ? ", right in the test" : `, typed ${last.made} in the test`) : ""}`}>
            <Cell rung={w.rung} sealed={w.sealed} size={20} />
            <span className="sm-letter">{w.word}</span>
            {last && !last.correct && (
              <span className="text-dim">
                (typed <span className="sm-letter">{last.made}</span>)
              </span>
            )}
          </li>
        );
      })}
    </ul>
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

  const save = async (playerIds: string[], words: { word: string; sentence: string | null }[], fresh: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      setData(await saveSpelling(pin, { playerIds, words, fresh }));
      setError(null);
      setEditing(null);
      const names = players.filter((p) => playerIds.includes(p.id)).map((p) => p.name);
      setNotice(`Saved ${words.length} words for ${names.join(", ")}. Press a speaker to hear one.`);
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
                  <Editor player={p} others={players.filter((o) => o.id !== p.id)} list={list} busy={busy} onSave={(ids, words, fresh) => void save(ids, words, fresh)} onCancel={() => setEditing(null)} />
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
                        {list.words.length} words, since {day(list.startedAt)}
                        {tested(list, data.tests[p.id])}
                      </span>
                    </>
                  ) : (
                    <span className="text-dim">No list yet</span>
                  )}
                </span>
                <button type="button" className="btn btn-quiet" disabled={editing !== null} onClick={() => setEditing(p.id)}>
                  {list ? "Change" : "Add a list"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
