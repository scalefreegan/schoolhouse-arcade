import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { FactStat } from "../../shared/deal.ts";
import { guestOpen, guestReply } from "../../shared/guest.ts";
import { RULES } from "../../shared/rules.ts";
import { guestNow, setGuestStars } from "../guest.ts";
import { playable, type AnswerInput, type GameRules, type PlayConfig } from "../../shared/play.ts";
import { newRoundId } from "../../shared/roundid.ts";
import { within } from "../../shared/within.ts";
import type { PlayReply, ProgressReply } from "../../shared/wire.ts";
import { ApiError, getProgress, postPlay, startRound } from "../api/client.ts";
import type { GameProps } from "./index.ts";
import { Results } from "./Results.tsx";
import { Setup, type SetupExtras } from "./Setup.tsx";

/** What the arcade needs to know of a game to run its cabinet. */
export interface CabinetGame {
  /** Its id in shared/games.ts. */
  id: string;
  title: string;
  rules: Pick<GameRules, "levels" | "modes" | "skills">;
  /** The set-up a new player starts on. */
  first: PlayConfig;
  /** Where this device remembers each player's last set-up: arcade.<remember>.setup.<player>. */
  remember: string;
  /** What the results call the longest run of right answers ("Best combo" unless said). */
  streak?: string;
  /** For a round in which nothing is judged: what its answers are called on the results ("Words written"), in place of the score and what was right and missed. */
  unjudged?(config: PlayConfig): string | null;
}

/** What a game is handed to play one round. */
export interface RoundProps {
  config: PlayConfig;
  /** How the player has done on each fact lately. */
  stats: Record<string, FactStat>;
  onDone: (answers: AnswerInput[]) => void;
  onQuit: () => void;
}

/** The set-up this player used last on this device, if it still makes sense. */
function remembered(game: CabinetGame, playerId: string): PlayConfig {
  try {
    const c = JSON.parse(localStorage.getItem(`arcade.${game.remember}.setup.${playerId}`) ?? "null") as Partial<PlayConfig> | null;
    if (c && game.rules.levels.some((l) => l.id === c.level) && game.rules.modes.some((m) => m.id === c.mode) && game.rules.skills.some((s) => s.id === c.skill)) return c as PlayConfig;
  } catch {
    /* nothing remembered */
  }
  return game.first;
}

/** How long getting a round ready may take before the player is told and
 *  can try again: the game's own fetching (its sounds), and the server's answer. */
const PREPARE_MS = 20_000;
const START_MS = 10_000;
/** How long the server may take over a finished round before the player is
 *  told and can send it again. */
const SAVE_MS = 10_000;
/** How long "Ready" may be up before it offers a way back. */
const BACK_AFTER_MS = 3_000;

/** A round is being made ready. If that goes on, a way back appears: nothing
 *  here waits for ever, but a child should not have to wait it out. */
function Starting({ onBack }: { onBack: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), BACK_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div>
      <p className="font-display blink text-sm text-dim">Ready</p>
      {slow && (
        <button type="button" className="btn btn-quiet mt-6" onClick={onBack}>
          Back
        </button>
      )}
    </div>
  );
}

/** A round the server has started: the set-up it is played on (so what is
 *  sent, and shown, is what was played), its id, and the server's clock. */
interface Begun {
  config: PlayConfig;
  roundId: string;
  clock: string;
}

type Stage =
  | { at: "setup" }
  | { at: "starting"; config: PlayConfig; roundId: string; error: string | null }
  | ({ at: "round"; round: number } & Begun)
  | ({ at: "saving"; answers: AnswerInput[]; error: string | null } & Begun)
  | { at: "results"; config: PlayConfig; answers: AnswerInput[]; reply: PlayReply };

/**
 * A cabinet, whatever the game: set up, play, see how it went. The server
 * starts a round's clock, the round is played in the browser, and when it
 * ends its answers (and the clock) go to the server, and what the results
 * screen shows is the server's reckoning. The game supplies the round
 * itself (`round`), anything it must fetch before one (`prepare`: its
 * sounds), and its own word on what was missed (`missed`).
 */
export function Cabinet({
  game,
  player,
  onExit,
  round,
  prepare,
  blocked,
  missed,
  onSaved,
  setup,
}: GameProps & {
  game: CabinetGame;
  round: (props: RoundProps & { key: number }) => ReactNode;
  /** Runs before the server is asked to start a round; a round does not start if it fails. */
  prepare?: (config: PlayConfig) => Promise<void>;
  /** A round may not start now (the set-up screen's `notice` says why): every
   *  way into a round, Play again too, leads to the set-up screen instead. */
  blocked?: boolean;
  missed?: (answers: AnswerInput[], config: PlayConfig) => ReactNode;
  /** A round was saved (or, for a guest, scored): what the game itself keeps of it on the screen. */
  onSaved?: (answers: AnswerInput[], config: PlayConfig) => void;
  setup?: SetupExtras;
}) {
  const [progress, setProgress] = useState<ProgressReply | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [config, setConfig] = useState<PlayConfig>(() => remembered(game, player.id));
  const [stage, setStage] = useState<Stage>({ at: "setup" });

  const load = useCallback(async () => {
    // A guest's progress is this visit's, in this page (web/src/guest.ts).
    const guest = guestNow();
    if (guest) {
      const stars = guest.stars[game.id] ?? {};
      setProgress({ stars, open: guestOpen(game.rules, stars), bests: [], facts: {} });
      setLoadError(null);
      return;
    }
    try {
      setProgress(await getProgress(player.id, game.id));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof ApiError ? e.message : String(e));
    }
  }, [player.id, game.id, game.rules]);

  useEffect(() => {
    // The first load. load() only sets state after the server answers.
    // oxlint-disable-next-line react/set-state-in-effect
    void load();
  }, [load]);

  const choose = (c: PlayConfig) => {
    setConfig(c);
    try {
      localStorage.setItem(`arcade.${game.remember}.setup.${player.id}`, JSON.stringify(c));
    } catch {
      /* private browsing: remembered for this visit only */
    }
  };

  // Ask the server to start a round, and play it once it has: the server
  // times the round from here (web/server/clock.ts). The round waits for
  // the answer, so the server's start is always before the first card. With
  // no answer there is no round yet, and nothing played is lost.
  const begin = useCallback(
    async (played: PlayConfig, roundId: string) => {
      setStage({ at: "starting", config: played, roundId, error: null });
      let next: Stage;
      try {
        // Neither may hang: a stalled fetch ends here with something to press.
        if (prepare) await within(prepare(played), PREPARE_MS, "The game is taking too long to get ready. Try again.");
        // A guest's round has no server clock: nothing of it is sent.
        const { clock } = guestNow() ? { clock: "" } : await within(startRound({ playerId: player.id, gameId: game.id, roundId }), START_MS, "The arcade's computer is taking too long to answer. Try again.");
        next = { at: "round", round: Date.now(), config: played, roundId, clock };
      } catch (e) {
        next = { at: "starting", config: played, roundId, error: e instanceof Error ? e.message : String(e) };
      }
      // Only if this is still the round being started (not left for set-up).
      setStage((s) => (s.at === "starting" && s.roundId === roundId ? next : s));
    },
    [player.id, game.id, prepare],
  );

  // Send a round with the set-up it was played on: not the remembered one,
  // which may name a level that is locked here. `roundId` is the round's
  // own, made once when it started: a round sent again after a lost reply is
  // stored and paid only once. The wait has a limit, as starting one has: a
  // server that never answers ends here with Try again, and the same round
  // id goes with every try, so a first try that did arrive is the play the
  // next one gets back.
  const save = useCallback(
    async (begun: Begun, answers: AnswerInput[]) => {
      setStage({ at: "saving", ...begun, answers, error: null });
      let next: Stage;
      // A guest's round is scored here, by the game's own rules, and kept only
      // for this visit: its stars open the next level until the page reloads.
      const guest = guestNow();
      if (guest) {
        try {
          const rules = RULES[game.id];
          if (!rules) throw new Error("This game cannot be played as a guest.");
          const { reply, stars } = guestReply(rules, begun.config, answers, guest.stars[game.id] ?? {});
          setGuestStars(game.id, stars);
          next = { at: "results", config: begun.config, answers, reply };
          onSaved?.(answers, begun.config);
          void load();
        } catch (e) {
          next = { at: "saving", ...begun, answers, error: e instanceof Error ? e.message : String(e) };
        }
        setStage((s) => (s.at === "saving" && s.roundId === begun.roundId ? next : s));
        return;
      }
      try {
        const sent = postPlay({ playerId: player.id, gameId: game.id, roundId: begun.roundId, clock: begun.clock, ...begun.config, answers });
        // Whenever the round is saved, the player's progress is read again:
        // also when the answer comes after the wait was given up, or after
        // the player gave up, so that set-up shows a level it opened.
        void sent.then(load, () => undefined);
        const reply = await within(sent, SAVE_MS, "The arcade's computer is taking too long to answer. Try again.");
        next = { at: "results", config: begun.config, answers, reply };
        onSaved?.(answers, begun.config);
      } catch (e) {
        next = { at: "saving", ...begun, answers, error: e instanceof Error ? e.message : String(e) };
      }
      // Only if this round is still the one being saved (not given up on).
      setStage((s) => (s.at === "saving" && s.roundId === begun.roundId ? next : s));
    },
    [player.id, game.id, load, onSaved],
  );

  if (loadError && !progress) {
    return (
      <main className="screen">
        <div role="alert" className="panel panel-cyan mx-auto mt-16 max-w-xl text-center">
          <p className="font-display m-0 text-sm text-cyan">No signal</p>
          <p className="mt-4">{loadError}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn btn-quiet" onClick={onExit}>
              Games
            </button>
            <button type="button" className="btn btn-cyan" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      </main>
    );
  }
  if (!progress) {
    return (
      <main className="screen items-center justify-center">
        <p className="font-display blink text-sm text-dim">Loading</p>
      </main>
    );
  }

  // A remembered level that is locked for this player (another device, a
  // fresh database) falls back to the hardest one that is open.
  // And a remembered game that is not offered now, to the first that is.
  const open = playable(config, progress.open);
  const hidden = setup?.hideModes ?? [];
  const live = hidden.includes(open.mode) ? { ...open, mode: game.rules.modes.find((m) => !hidden.includes(m.id))?.id ?? open.mode } : open;
  const play = () => {
    if (blocked) setStage({ at: "setup" });
    else void begin(live, newRoundId());
  };

  if (stage.at === "starting") {
    return (
      <main className="screen items-center justify-center text-center">
        {stage.error ? (
          <div role="alert" className="panel panel-cyan max-w-xl">
            <p className="font-display m-0 text-sm text-cyan">No signal</p>
            <p className="mt-4">{stage.error}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button type="button" className="btn btn-quiet" onClick={() => setStage({ at: "setup" })}>
                Back
              </button>
              <button type="button" className="btn btn-cyan" onClick={() => void begin(stage.config, stage.roundId)}>
                Try again
              </button>
            </div>
          </div>
        ) : (
          <Starting key={stage.roundId} onBack={() => setStage({ at: "setup" })} />
        )}
      </main>
    );
  }
  if (stage.at === "round") {
    const { round: key, config: played, roundId, clock } = stage;
    return round({ key, config: played, stats: progress.facts, onDone: (answers) => void save({ config: played, roundId, clock }, answers), onQuit: () => setStage({ at: "setup" }) });
  }
  if (stage.at === "saving") {
    return (
      <main className="screen items-center justify-center text-center">
        {stage.error ? (
          <div role="alert" className="panel panel-cyan max-w-xl">
            <p className="font-display m-0 text-sm text-cyan">The score did not save</p>
            <p className="mt-4">{stage.error}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button type="button" className="btn btn-quiet" onClick={() => setStage({ at: "setup" })}>
                Give up
              </button>
              <button type="button" className="btn btn-cyan" onClick={() => void save(stage, stage.answers)}>
                Try again
              </button>
            </div>
          </div>
        ) : (
          <p className="font-display blink text-sm text-dim">Adding it up</p>
        )}
      </main>
    );
  }
  if (stage.at === "results") {
    return (
      <Results game={game} config={stage.config} reply={stage.reply} answered={stage.answers.length} onAgain={play} onSetup={() => setStage({ at: "setup" })} onExit={onExit}>
        {missed?.(stage.answers, stage.config)}
      </Results>
    );
  }
  return <Setup game={game} progress={progress} config={live} onChange={choose} onStart={play} onExit={onExit} {...setup} />;
}
