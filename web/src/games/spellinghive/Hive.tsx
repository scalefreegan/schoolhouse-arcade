import { TOP_RUNG } from "../../../shared/spellinghive/list.ts";
import { Sprite } from "../../sprites/Sprite.tsx";
import type { HiveWord } from "./words.ts";

// The hive drawn: a cell of the comb is a word, and its honey is the rung:
// a band for each one climbed, full at the top.

const full = (rung: number) => Math.max(0, Math.min(TOP_RUNG, Math.trunc(rung)));

/** One cell of the comb, as full as its word's rung. */
export function Cell({ rung, size = 40 }: { rung: number; size?: number }) {
  return <Sprite id="comb" palette={`r${full(rung)}`} size={size} />;
}

/** The whole list as a comb, each word under its cell: the set-up screen's side. */
export function Comb({ words }: { words: HiveWord[] }) {
  const done = words.filter((w) => w.rung >= TOP_RUNG).length;
  return (
    <div className="text-center">
      <ul className="sh-comb" aria-label="My words">
        {words.map((w) => (
          <li key={w.word} aria-label={`${w.word}: ${full(w.rung)} of ${TOP_RUNG}`}>
            <Cell rung={w.rung} />
            <span className="sm-letter">{w.word}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 mb-0 text-dim">
        Full <span className="font-display text-sm text-yellow">{done}</span> of {words.length}
      </p>
    </div>
  );
}
