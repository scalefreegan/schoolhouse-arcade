import { useEffect, useRef } from "react";
import { multiplier, tailOf } from "../../../shared/comet/rules.ts";
import type { Player } from "../../../shared/wire.ts";
import { looksLeft } from "../../sprites/facing.ts";
import { AvatarSprite } from "../../sprites/Sprite.tsx";

// The sky under the clock, only something to see: the player's character
// rides a comet. Its tail is the combo (a piece for each right answer in a
// row, lit once the combo multiplies), the stars go by faster as the
// multiplier steps up, and a right answer is a spark. A miss ends the combo,
// so the tail is short again; the comet flies on. Drawn from the round's
// state: nothing is scored, paid or stored from it, and it waits on nothing.

/** How fast the stars go by at each multiplier (x1 to x5), as a share of their drawn pace. */
const RATES = [1, 1.5, 2, 2.75, 3.5];
/** Stars in one screen's width of each layer. Each is drawn twice over, to slide by without a seam. */
const STARS = 9;

export function Sky({ player, combo, right, seq, flying }: { player: Player; combo: number; /** A right answer is on show. */ right: boolean; /** The step of the round: a spark is made anew for each right answer. */ seq: number; /** Cards are being played: not the countdown, the pause or the end. */ flying: boolean }) {
  const tier = multiplier(Math.max(1, combo));
  // The stars are one motion, played faster or slower: a change of speed without a jump (as the runner's trail).
  const rate = flying ? RATES[tier - 1] : 0;
  const sky = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const el of sky.current?.querySelectorAll("[data-moves]") ?? []) for (const a of el.getAnimations?.() ?? []) if (a.playbackRate !== rate) a.playbackRate = rate;
  }); // after every draw: an animation made anew takes the speed at the next one

  return (
    <div className="cc-sky" ref={sky} data-tier={tier} aria-hidden>
      {["cc-far", "cc-near"].map((layer) => (
        <div key={layer} className={`cc-stars ${layer}`} data-moves>
          {Array.from({ length: STARS * 2 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
      ))}
      <div className="cc-comet">
        <span className="cc-tail">
          {Array.from({ length: tailOf(combo) }, (_, i) => (
            <i key={i} />
          ))}
        </span>
        <span className="cc-head">
          {/* A right answer: a hop and a spark, once each (the key), and shorter than the answer is shown. */}
          <span key={right ? seq : "still"} className="cc-rider" data-hop={right} data-turn={looksLeft(player.avatar, player.colour)}>
            <AvatarSprite avatar={player.avatar} colour={player.colour} size={40} />
          </span>
          <b className="cc-core" />
          {right && (
            <span key={`spark-${seq}`} className="cc-burst">
              <i />
              <i />
              <i />
              <i />
            </span>
          )}
        </span>
      </div>
    </div>
  );
}
