import { useEffect, useState, type ReactNode } from "react";
import type { Choice, PlayConfig } from "../../shared/play.ts";
import type { BoardReply, ProgressReply } from "../../shared/wire.ts";
import { getBoard } from "../api/client.ts";
import { Hud } from "../arcade/Hud.tsx";
import { useGuest } from "../guest.ts";
import { Stars } from "../arcade/Stars.tsx";
import { sfx } from "../sound.ts";
import { Sprite } from "../sprites/Sprite.tsx";
import type { CabinetGame } from "./Cabinet.tsx";
import { fmtScore, fmtStopwatch } from "./format.ts";
import { ScoreTable } from "./Scores.tsx";

/** How many columns a row of choices takes once there is room, by how many there are. */
const COLUMNS: Record<number, string> = { 2: "", 3: "sm:grid-cols-3", 4: "sm:grid-cols-4", 5: "sm:grid-cols-5", 6: "sm:grid-cols-3 lg:grid-cols-6" };

export interface SetupExtras {
  /** What an open level shows under its title (its blurb, unless the game draws its own). */
  levelFace?: (level: Choice) => ReactNode;
  /** What stands in the table's place for a mode that keeps none. */
  unranked?: string;
  /** Something the player must see to before starting (the game needs sound, and it is off). Start waits for it. */
  notice?: ReactNode;
  /** A row with one choice is left out (Spelling Hive has one level, one game and one skill). */
  hideSingles?: boolean;
  /** Games not offered now (Spelling Hive's Review, with nothing to review): their buttons are left out. */
  hideModes?: string[];
  /** What stands beside the choices in place of the high scores (Spelling Hive: the hive), for a guest too. */
  aside?: { title: string; body: ReactNode };
}

/**
 * Before a round, on any cabinet: which level, which game, which skill. A
 * locked level is shown dark with what opens it. The table for the chosen
 * set-up sits beside the choices, so there is always a score to beat.
 */
export function Setup({ game, progress, config, onChange, onStart, onExit, levelFace, unranked, notice, aside, hideSingles, hideModes }: { game: CabinetGame; progress: ProgressReply; config: PlayConfig; onChange: (c: PlayConfig) => void; onStart: () => void; onExit: () => void } & SetupExtras) {
  const [board, setBoard] = useState<BoardReply | null>(null);
  const { levels, skills } = game.rules;
  const mode = game.rules.modes.find((m) => m.id === config.mode)!;
  const modes = game.rules.modes.filter((m) => !hideModes?.includes(m.id));
  const best = progress.bests.find((b) => b.level === config.level && b.mode === config.mode && b.skill === config.skill);
  // A guest has no high scores: nothing of theirs is kept, and nothing is asked.
  const guest = useGuest() !== null;
  const show = (choices: unknown[]) => !hideSingles || choices.length > 1;
  /** No table is shown: none is asked for. */
  const noBoard = guest || !!aside;

  useEffect(() => {
    if (noBoard) return;
    let live = true;
    getBoard(game.id, config).then(
      (b) => live && setBoard(b),
      () => live && setBoard(null),
    );
    return () => {
      live = false;
    };
  }, [game.id, config, noBoard]);

  const pick = (patch: Partial<PlayConfig>) => {
    sfx.tap();
    onChange({ ...config, ...patch });
  };

  return (
    <main className="screen">
      <Hud>
        <button type="button" className="btn btn-quiet" onClick={onExit}>
          Games
        </button>
      </Hud>
      <h1 className="marquee mt-4 mb-0 text-center text-cyan text-[clamp(1.25rem,4.2vw,2.25rem)]" style={{ "--marquee-depth": "var(--cyan-depth)" } as React.CSSProperties}>
        {game.title}
      </h1>

      {/* A choice of one is no choice: a game may leave its row out. */}
      {show(levels) && <h2 className="font-display mt-5 mb-0 text-xs text-dim">Level</h2>}
      <div hidden={!show(levels)} className={`mt-1 grid grid-cols-2 gap-3 ${COLUMNS[levels.length] ?? ""}`} role="group" aria-label="Level">
        {levels.map((l, i) => {
          const open = progress.open.includes(l.id);
          return (
            <button
              key={l.id}
              type="button"
              className="panel pick flex flex-col items-center gap-2"
              aria-pressed={config.level === l.id}
              disabled={!open}
              {...(open ? {} : { "aria-label": `${l.title}: locked. Get a star on ${levels[i - 1].title} to open it.` })}
              onClick={() => pick({ level: l.id })}
            >
              <span className={`font-display text-xs ${open ? "text-cyan" : "text-dim"}`}>{l.title}</span>
              {open ? (
                <>
                  {levelFace ? levelFace(l) : <span className="font-display text-sm">{l.blurb}</span>}
                  <Stars count={progress.stars[l.id] ?? 0} size={20} />
                </>
              ) : (
                <Sprite id="lock" size={36} className="my-1" />
              )}
            </button>
          );
        })}
      </div>
      {progress.open.length < levels.length && <p className="mt-1 mb-0 text-center text-dim">A star on a level opens the next one.</p>}

      <div className="mt-4 grid gap-x-6 gap-y-4 lg:grid-cols-[3fr_2fr]">
        <div>
          {show(modes) && <h2 className="font-display m-0 text-xs text-dim">Game</h2>}
          {/* Beside an aside the column is narrow: four games sit two by two there, so their blurbs are not a word a line. */}
          <div hidden={!show(modes)} className={`mt-1 grid grid-cols-2 gap-3 ${aside && modes.length === 4 ? "" : (COLUMNS[modes.length] ?? "")}`} role="group" aria-label="Game">
            {modes.map((m) => (
              <button key={m.id} type="button" className="panel pick flex flex-col items-center gap-1" aria-pressed={config.mode === m.id} onClick={() => pick({ mode: m.id })}>
                <span className="font-display text-xs text-cyan">{m.title}</span>
                <span className="text-dim">{m.blurb}</span>
              </button>
            ))}
          </div>

          {show(skills) && <h2 className="font-display mt-4 mb-0 text-xs text-dim">Skill</h2>}
          <div hidden={!show(skills)} className="mt-1 grid grid-cols-2 gap-3" role="group" aria-label="Skill">
            {skills.map((s) => (
              <button key={s.id} type="button" className="panel pick flex flex-col items-center gap-1" aria-pressed={config.skill === s.id} onClick={() => pick({ skill: s.id })}>
                <span className="font-display text-xs text-cyan">{s.title}</span>
                <span className="text-dim">{s.blurb}</span>
              </button>
            ))}
          </div>

          {notice}
          <div className="mt-4 flex items-center justify-center gap-6">
            {best && mode.board && (
              <p className="m-0">
                Your best <span className="font-display text-sm text-yellow">{mode.board === "score" ? fmtScore(best.score) : fmtStopwatch(best.timeMs)}</span>
              </p>
            )}
            <button
              type="button"
              className="btn btn-lg"
              disabled={!!notice}
              onClick={() => {
                sfx.coin();
                onStart();
              }}
            >
              Start
            </button>
          </div>
        </div>

        {aside ? (
          <div className="flex flex-col">
            <h2 className="font-display m-0 text-xs text-dim">{aside.title}</h2>
            <div className="panel mt-1 flex-1">{aside.body}</div>
          </div>
        ) : guest ? (
          <div className="flex flex-col">
            <h2 className="font-display m-0 text-xs text-dim">Guest</h2>
            <div className="panel mt-1 flex flex-1 items-center justify-center">
              <p className="m-0 text-center text-dim">Guest play: not saved</p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col">
            <h2 className="font-display m-0 text-xs text-dim">{mode.board ? "High scores" : mode.title}</h2>
            <div className="panel mt-1 flex-1">{mode.board ? board ? <ScoreTable board={board} /> : <p className="m-0 text-center text-dim">…</p> : <p className="m-0 text-center text-dim">{unranked ?? "No scores here."}</p>}</div>
          </div>
        )}
      </div>
    </main>
  );
}
