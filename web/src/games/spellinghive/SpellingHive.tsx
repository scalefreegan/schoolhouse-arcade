import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AnswerInput, PlayConfig } from "../../../shared/play.ts";
import { LETTERS, letterUrl, soundUrls } from "../../../shared/spellinghive/letters.ts";
import { TOP_RUNG } from "../../../shared/spellinghive/list.ts";
import { climbed, parseAnswer, sealedBy, spellingHiveRules } from "../../../shared/spellinghive/rules.ts";
import { ApiError, getHive } from "../../api/client.ts";
import { setGuestHive, useGuest } from "../../guest.ts";
import { preload, say } from "../../speech.ts";
import { Sprite } from "../../sprites/Sprite.tsx";
import { useArcade } from "../../state.tsx";
import { Cabinet, type CabinetGame } from "../Cabinet.tsx";
import type { GameProps } from "../index.ts";
import { NeedsSound } from "../NeedsSound.tsx";
import { Comb } from "./Hive.tsx";
import { guestHive, hiveOf, type HiveWord } from "./words.ts";
import { RoundScreen } from "./Round.tsx";

/** The clips that say the letters' names (shared/spellinghive/letters.ts). */
const LETTER_URLS = [...LETTERS.flatMap((l) => letterUrl(l) ?? []), ...soundUrls()];

const GAME: CabinetGame = {
  id: "spelling-hive",
  title: "Spelling Hive",
  rules: spellingHiveRules,
  first: { level: "list", mode: "practice", skill: "hive" },
  remember: "spelling-hive",
  streak: "Best run",
  unjudged: (config) => (config.mode === "write" ? "Words written" : null),
};

const NO_LIST = "There are no words here yet. A grown-up adds them in Grown-ups, under Spelling.";
const NO_REVIEW = "There is nothing to review. Every word from before is full.";

/** The hive as this screen has it: not read yet, read (a list or none, and the words from before still to review), or not to be had. */
type Held = { at: "loading" } | { at: "ready"; words: HiveWord[] | null; review: HiveWord[] } | { at: "error"; message: string };

/** The words missed, on the results: each written, to hear again. */
function Missed({ answers, words }: { answers: AnswerInput[]; words: HiveWord[] }) {
  const missed = answers.flatMap((a) => {
    const read = typeof a.given === "string" ? parseAnswer(a.given) : null;
    const word = words.find((w) => w.word === a.fact);
    return read && word && read.made !== word.word ? [word] : [];
  });
  if (!missed.length) return null;
  return (
    <div className="panel mx-auto mt-5 max-w-md">
      <p className="font-display m-0 text-xs text-dim">Words to hear again</p>
      <ul className="mt-2 mb-0 flex list-none flex-wrap justify-center gap-2 p-0">
        {missed.map((w) => (
          <li key={w.word}>
            <button type="button" className="sm-again sw-again" aria-label={`Hear ${w.word}`} onClick={() => void say([w.clip])}>
              <span className="sm-letter">{w.word}</span>
              <Sprite id="speaker" size={24} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The Spelling Hive cabinet. The arcade's Cabinet runs it (set up, the
 * server's clock, saving, results); this supplies the round and the words,
 * which are the player's own list: read when the cabinet opens and again
 * before every round, with the clips that say them. Review plays the words
 * of earlier lists that are not full yet, and is offered only when there
 * are some. A guest has the sample list and no Review, and their hive is
 * kept for the visit (guest.ts). A word is asked by voice, so a
 * round will not start in silence, nor without a list.
 */
export function SpellingHive(props: GameProps) {
  const { muted } = useArcade();
  const visitor = useGuest();
  const guest = visitor !== null;
  /** A player's hive, as last read. A guest's is this visit's (guest.ts), and is read from nowhere. */
  const [asRead, setHeld] = useState<Held>({ at: "loading" });
  const held: Held = useMemo(() => (visitor ? { at: "ready", words: guestHive(visitor.rungs, visitor.sealed), review: [] } : asRead), [visitor, asRead]);
  /** The words the round being started is played on. */
  const playing = useRef<HiveWord[]>([]);

  const read = useCallback(async (): Promise<{ words: HiveWord[] | null; review: HiveWord[] }> => {
    const { list, review } = await getHive(props.player.id);
    const now = { words: list ? hiveOf(list.words) : null, review: hiveOf(review) };
    setHeld({ at: "ready", ...now });
    return now;
  }, [props.player.id]);

  const load = useCallback(() => {
    if (guest) return;
    read().catch((e: unknown) => setHeld({ at: "error", message: e instanceof ApiError ? e.message : String(e) }));
  }, [guest, read]);
  useEffect(() => {
    // The first read. load() only sets state after the server answers.
    // oxlint-disable-next-line react/set-state-in-effect
    load();
  }, [load]);

  const prepare = useCallback(
    async (config: PlayConfig) => {
      const now = guest ? (held.at === "ready" ? held : null) : await read();
      if (!now?.words?.length) throw new Error(NO_LIST);
      const words = config.mode === "review" ? now.review : now.words;
      if (!words.length) throw new Error(NO_REVIEW);
      // The letters' names are asked for and never waited on: a round starts without them.
      void preload([], LETTER_URLS);
      // Every word's clip before the round; a sentence is asked for too, but does not hold it up.
      await preload(
        words.map((w) => w.clip),
        words.flatMap((w) => w.say.slice(1, 2)),
      );
      playing.current = words;
    },
    [guest, held, read],
  );

  /**
   * A round saved moves its words on the screen as the server did (the same
   * rule), at once; a player's hive is then read again for the server's
   * own. A guest's is kept for the visit.
   */
  const moved = useCallback(
    (answers: AnswerInput[], config: PlayConfig) => {
      const now = climbed(Object.fromEntries(playing.current.map((w) => [w.word, w.rung])), answers, config.mode);
      const wax = sealedBy(now, answers);
      if (guest) return setGuestHive(now, wax);
      const at = (w: HiveWord): HiveWord => ({ ...w, rung: now[w.word] ?? w.rung, sealed: w.sealed || wax.includes(w.word) });
      setHeld((h) => (h.at === "ready" && h.words ? { at: "ready", words: h.words.map(at), review: h.review.map(at).filter((w) => w.rung < TOP_RUNG) } : h));
      load();
    },
    [guest, load],
  );

  const words = held.at === "ready" ? held.words : null;
  const review = held.at === "ready" ? held.review : [];
  const notice = muted ? (
    <NeedsSound />
  ) : held.at === "error" ? (
    <div role="alert" className="panel panel-cyan mt-4 text-center">
      <p className="m-0">{held.message}</p>
      <button type="button" className="btn btn-cyan mt-3" onClick={load}>
        Try again
      </button>
    </div>
  ) : held.at === "ready" && !words ? (
    <p className="panel panel-cyan mt-4 text-center">{NO_LIST}</p>
  ) : held.at === "loading" ? (
    <p className="font-display blink mt-4 text-center text-sm text-dim">Loading</p>
  ) : null;

  return (
    <Cabinet
      {...props}
      game={GAME}
      prepare={prepare}
      blocked={muted || !words}
      setup={{
        hideSingles: true,
        hideModes: review.length ? [] : ["review"],
        ...(notice ? { notice } : {}),
        aside: {
          title: "My hive",
          body: words ? (
            <>
              <Comb words={words} />
              {review.length > 0 && (
                <p className="mt-3 mb-0 text-center text-dim">
                  From before <b className="font-display text-cyan">{review.length}</b>
                </p>
              )}
            </>
          ) : (
            <p className="m-0 text-center text-dim">No words yet.</p>
          ),
        },
      }}
      round={({ key, config, onDone, onQuit }) => (
        <RoundScreen
          key={key}
          mode={config.mode}
          player={props.player}
          list={playing.current}
          onDone={onDone}
          onQuit={onQuit}
        />
      )}
      onSaved={moved}
      missed={(answers) => <Missed answers={answers} words={playing.current} />}
    />
  );
}
