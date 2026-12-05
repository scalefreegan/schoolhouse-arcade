import type { Player } from "../../../shared/wire.ts";
import { looksLeft } from "../../sprites/facing.ts";
import { AvatarSprite, Picture, Sprite } from "../../sprites/Sprite.tsx";

// The machine's line, only something to see: the player's character at the
// machine, and a belt the round's words roll out on, newest first, as their
// pictures (in Read, as books: there a picture is an answer to come). A word made right is its picture and a jump; a word the machine
// had to show is its outline, so a miss still leaves something and takes
// nothing away. The oldest roll off the end. Drawn from the round's answers;
// nothing is scored, paid or stored from it.

/** A word the round has answered: what the belt shows for it (a drawing's id), and whether the player got it. */
export type Made = { picture: string; right: boolean };

export function Line({ player, made, phase, seq }: { player: Player; made: Made[]; /** "right" or "wrong" while an answer is on show. */ phase: string; /** The step of the round: a right answer's jump is made anew for each. */ seq: number }) {
  const right = phase === "right";
  const judged = right || phase === "wrong";
  return (
    <div className="sm-line" aria-hidden>
      <span className="sm-line-op" data-turn={looksLeft(player.avatar, player.colour)}>
        <span key={right ? seq : "still"} className="sw-trick" data-trick={right ? "jump" : undefined}>
          <span className="sw-face">
            <AvatarSprite avatar={player.avatar} colour={player.colour} size={48} />
          </span>
        </span>
      </span>
      <span key={right ? `on-${seq}` : "still"} className="sm-line-mach" data-on={right}>
        <Sprite id="machine" size={56} />
      </span>
      <div className="sm-line-belt" data-run={judged}>
        {/* Made anew as each word comes out (the key): the row rolls one place along. */}
        <div key={made.length} className="sm-line-row" data-new={judged}>
          {made
            .map((m, i) => (
              <span key={i}>
                <Picture id={m.picture} size={40} off={!m.right} />
              </span>
            ))
            .reverse()}
        </div>
      </div>
    </div>
  );
}
