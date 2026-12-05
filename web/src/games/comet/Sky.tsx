import { memo, useEffect, useRef } from "react";
import { multiplier, tailOf } from "../../../shared/comet/rules.ts";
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

/**
 * Memoised, and given the character as plain values: the round's screen draws
 * again on every frame of its clock, and the sky has nothing new to draw
 * until the round takes a step.
 */
export const Sky = memo(function Sky({ avatar, colour, combo, right, seq, flying, away }: { avatar: string; /** The player's stored colour; null is the character's own look. */ colour: string | null; combo: number; /** A right answer is on show. */ right: boolean; /** The step of the round: a spark is made anew for each right answer. */ seq: number; /** Cards are being played: not the countdown, the pause or the end. */ flying: boolean; /** The round is over and the comet has left the sky (BlastOff). */ away: boolean }) {
  const tier = multiplier(Math.max(1, combo));
  // The stars are one motion, played faster or slower: a change of speed without a jump (as the runner's trail).
  const rate = flying ? RATES[tier - 1] : 0;
  const sky = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const el of sky.current?.querySelectorAll("[data-moves]") ?? []) for (const a of el.getAnimations?.() ?? []) if (a.playbackRate !== rate) a.playbackRate = rate;
  }); // after every draw of the sky (each step of the round): an animation made anew takes the speed at the next one

  return (
    <div className="cc-sky" ref={sky} data-tier={tier} data-away={away} aria-hidden>
      {["cc-far", "cc-near"].map((layer) => (
        <div key={layer} className={`cc-stars ${layer}`} data-moves>
          {Array.from({ length: STARS * 2 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
      ))}
      <Comet avatar={avatar} colour={colour} tail={tailOf(combo)} right={right} seq={seq} />
    </div>
  );
});

/** The comet and its rider: a tail of so many pieces, and for a right answer a hop and a spark, once each (the keys), shorter than the answer is shown. */
function Comet({ avatar, colour, tail, right = false, seq = 0 }: { avatar: string; colour: string | null; tail: number; right?: boolean; seq?: number }) {
  return (
    <div className="cc-comet">
      <span className="cc-tail">
        {Array.from({ length: tail }, (_, i) => (
          <i key={i} />
        ))}
      </span>
      <span className="cc-head">
        <span key={right ? seq : "still"} className="cc-rider" data-hop={right} data-turn={looksLeft(avatar, colour)}>
          <AvatarSprite avatar={avatar} colour={colour} size={40} />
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
  );
}

/**
 * The end of a round: the comet leaves the sky and flies once round the
 * whole screen and away, its tail the round's best combo. Over inside
 * `PACE.done`, which is as long as it is for this; it takes no taps; only
 * something to see. Not drawn where motion is to be reduced.
 */
export const BlastOff = memo(function BlastOff({ avatar, colour, bestCombo }: { avatar: string; colour: string | null; bestCombo: number }) {
  return (
    <div className="cc-blast" aria-hidden>
      <div className="cc-fly">
        <Comet avatar={avatar} colour={colour} tail={tailOf(bestCombo)} />
      </div>
    </div>
  );
});
