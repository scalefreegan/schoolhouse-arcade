import { useEffect, useEffectEvent, useReducer, useRef, useState, type CSSProperties } from "react";
import type { AnswerInput } from "../../../shared/play.ts";
import { letterUrl, soundsOf } from "../../../shared/spellinghive/letters.ts";
import { MADE_MAX, climb, parseAnswer, sealedBy } from "../../../shared/spellinghive/rules.ts";
import { PACE, SAY_DELAY_MS, advance, lettersOf, lookMs, madeOf, revealDone, sealable, startSession, typedKind } from "../../../shared/spellinghive/session.ts";
import type { Player } from "../../../shared/wire.ts";
import { sfx } from "../../sound.ts";
import { hush, say } from "../../speech.ts";
import { looksLeft } from "../../sprites/facing.ts";
import { AvatarSprite, Sprite } from "../../sprites/Sprite.tsx";
import { useArcade } from "../../state.tsx";
import { fmtScore } from "../format.ts";
import { SoundOff } from "../NeedsSound.tsx";
import { Cell } from "./Hive.tsx";
import { Pad, type PadHandle } from "./Pad.tsx";
import { guideKept, keepGuide, type HiveWord } from "./words.ts";

// One round: some of the list's words, each asked on the rung it stands on
// (Practice), or every one of them heard and typed (the Test), or some of
// them written by hand (Write it).
// What happens is decided by the session (shared/spellinghive/session.ts):
// this file sends it events (a tile tapped, a key pressed, OK), says the
// word, times what follows, and draws. It hands back the answers; the
// server judges them again and its numbers are the ones kept. There is no
// clock the player sees.
//
//   copy   the word is written above; its letters, and two more, are tiles
//   fill   some letters stand in their places; the missing ones are tiles
//   fix    the word's own letters, mixed up, are tiles
//   look   the word is written above for a few seconds (lookMs), then
//          hidden, and typed from memory; a letter typed hides it at once
//   spell  nothing to see: the word is heard and typed
//   write  the word is written above; a pad to write it on by hand
//
// A letter put in the word (a tile tapped, a key pressed) is said by its
// name, as a word is spelled aloud (shared/spellinghive/letters.ts): it
// says nothing of whether the letter is right.
//
// The pad (Pad.tsx) is also there after a miss, under the word spelled
// right, to write it once; and after a word is typed right from hearing in
// Practice, where writing it seals its cell with wax. What is written is
// never read: the child says whether it matches. Nothing drawn is sent.
//
// The comb along the top is the round's scene, and only something to see: a
// cell for each word, as full as its rung, the player's character by the
// one being asked. Nothing is scored, paid or stored from it.

const seed = () => Math.floor(Math.random() * 2 ** 32);

/** An answer is said this long after it goes up: the right or wrong beep first. */
const REVEAL_DELAY_MS = 380;

/** The quiet between a word, its sentence and the word again (seconds: speech.ts say()). */
const WORD_GAP = 0.3;
/** The quiet between the letters of what has been made, said back one by one, and between a letter's name and its sound (seconds). */
const LETTER_GAP = 0.12;
/** The quiet between the sounds of what has been made, said back one by one (seconds). */
const SOUND_GAP = 0.3;

const KEYS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

/** More words than this (the Test of a long list) and the lamps along the top give way to a count. */
const LAMPS_MAX = 10;

export function RoundScreen({ list, mode, player, onDone, onQuit }: { list: HiveWord[]; mode: string; player: Player; onDone: (answers: AnswerInput[]) => void; onQuit: () => void }) {
  const [s, send] = useReducer(advance, null, () => startSession(list, seed(), mode));
  const { muted } = useArcade();
  /** The hear button glows while the word is said; remembered with its step (s.seq), so it does not outlive its word. */
  const [litAt, setLitAt] = useState(-1);
  const lit = litAt === s.seq;
  /** A missed word has been up long enough, and said, to move on from. */
  const [goAt, setGoAt] = useState(-1);
  const mayGo = goAt === s.seq;
  /** There is ink on the pad that is up now (a new one comes with each step). */
  const [inkAt, setInkAt] = useState(-1);
  const padInk = inkAt === s.seq;
  const pad = useRef<PadHandle>(null);
  /** The word is shown on the pad's line: to trace (left on), or to check what was written (brought up after). Kept on the device. */
  const [guide, setGuide] = useState(guideKept);
  const showGuide = () => {
    keepGuide(!guide);
    setGuide(!guide);
  };

  const next = () => send({ type: "next", now: performance.now(), seed: seed() });
  const clips = (word: string) => list.find((w) => w.word === word);

  /** Say the word as it is asked (with its sentence, if it has one), or only the word. */
  const sayWord = (word: string, whole = true) => {
    const seq = s.seq;
    const w = clips(word);
    if (!w) return Promise.resolve();
    return say(whole ? w.say : [w.clip], { gap: WORD_GAP, onEach: () => setLitAt(seq), onStop: () => setLitAt((at) => (at === seq ? -1 : at)) });
  };

  // The pause box (and the sound-off box, which pauses) stops the voice at
  // once, whatever is up. `boxUp` is for what a reveal does later: it says
  // nothing new while the box is open.
  const boxUp = useRef(false);
  useEffect(() => {
    boxUp.current = s.wantPause;
    if (s.wantPause) hush();
  }, [s.wantPause]);

  // What follows each change of phase: a sound now, the next thing later.
  const follow = useEffectEvent(() => {
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => timers.push(window.setTimeout(fn, ms));
    const word = s.ask?.word;
    switch (s.phase) {
      case "start":
        later(next, 250);
        break;
      case "ask":
        // A new word (or the same one after a pause): whatever was being
        // said stops, then the word is said, once the screen has settled.
        hush();
        if (word) later(() => void sayWord(word), SAY_DELAY_MS);
        // Look: the word goes once it has been up its time (again from the
        // start after a pause, if it was still up: it is never brought back).
        if (word && s.shown) later(() => send({ type: "hide" }), lookMs(word));
        break;
      case "right":
      case "wrong": {
        const right = s.phase === "right";
        if (right) sfx.right(Math.max(0, Math.min(4, s.tally.streak - 1)));
        else sfx.wrong();
        // The word stands spelled right and is said. A right answer then
        // moves on by itself, unless the word may be sealed (the pad is
        // offered, and the player moves on); a wrong one lights the arrow.
        // Neither waits past REVEAL_WAIT_MS for a clip that will not come,
        // nor moves sooner than the session lets.
        const offered = sealable(s);
        const seq = s.seq;
        const shownAt = s.shownAt;
        let said = !word;
        const done = () => (said = true);
        later(() => {
          if (!word || boxUp.current) done();
          else void sayWord(word, false).then(done, done);
        }, REVEAL_DELAY_MS);
        later(
          () =>
            timers.push(
              window.setInterval(() => {
                if (!revealDone({ said, shownAt, now: performance.now() })) return;
                if (right && !offered) next();
                else setGoAt(seq);
              }, 100),
            ),
          PACE[s.phase] + 30,
        );
        break;
      }
      case "paused":
        hush();
        break;
      case "done":
        hush();
        sfx.over();
        later(() => onDone(s.answers), PACE.done);
        break;
    }
    return () => {
      for (const t of timers) {
        window.clearTimeout(t);
        window.clearInterval(t);
      }
    };
  });
  useEffect(() => follow(), [s.seq]);
  // The sound switched off in the middle of a round: the round waits (the
  // word is asked by voice) and the screen says so.
  useEffect(() => {
    if (muted) send({ type: "pause", now: performance.now() });
  }, [muted]);
  // Leaving the cabinet stops it talking.
  useEffect(() => hush, []);

  const ask = s.ask;
  const judged = s.phase === "right" || s.phase === "wrong";
  const made = madeOf(s);
  const typing = !!ask && typedKind(ask.kind);
  /** Look: the word is up for a while, then hidden. */
  const looking = ask?.kind === "look";
  const writing = ask?.kind === "write";
  /** The word just typed right may be written by hand too, to seal it. */
  const offer = sealable(s);
  /** Where the pad is up: to write the word (Write it), under a word missed, or to seal one. */
  const padUp = (s.phase === "ask" && writing) || s.phase === "wrong" || offer;
  const onInk = (inked: boolean) => {
    const seq = s.seq;
    setInkAt((at) => (inked ? seq : at === seq ? -1 : at));
    if (writing) send({ type: "ink", inked });
  };
  const seal = () => {
    send({ type: "seal" });
    next();
  };
  const tap = () => sfx.tap();
  /** The places whose letter or sound is being said back (with the step they belong to, so the light does not outlive its word). */
  const [spoken, setSpoken] = useState<{ seq: number; from: number; to: number } | null>(null);
  const saidAt = (at: number) => spoken !== null && spoken.seq === s.seq && at >= spoken.from && at <= spoken.to;
  /**
   * Say back what has been made so far, each place lit as it is said: to
   * check a word before OK. By the letters' names ("double-u, ee, en, tee")
   * or by their sounds (letters.ts soundsOf: a letter's usual sound, a pair
   * such as sh as one), one at a time. Nothing says whether they are right,
   * and the word is not said as made: the arcade has no voice for a word
   * nobody has typed before, and never calls for one from a child's screen.
   */
  const sayMade = (how: "names" | "sounds") => {
    const seq = s.seq;
    const letters = lettersOf(s);
    const made =
      how === "sounds"
        ? soundsOf(letters)
        : letters.flatMap((c, at) => {
            const url = c ? letterUrl(c) : null;
            return url ? [{ from: at, to: at, url }] : [];
          });
    if (s.phase !== "ask" || !made.length) return;
    void say(
      made.map((m) => m.url),
      { gap: how === "sounds" ? SOUND_GAP : LETTER_GAP, onEach: (i) => setSpoken({ seq, from: made[i].from, to: made[i].to }), onStop: () => setSpoken((now) => (now?.seq === seq ? null : now)) },
    );
  };
  /**
   * Put a tile in the word, or type a letter: said only if the session
   * takes it. The session itself is asked (it hands back the same round
   * when an event changes nothing), so the two cannot disagree.
   */
  /** Take a letter back out. Whatever was being said back stops: it may be naming the letter that has gone. */
  const undo = (ev: { type: "back" } | { type: "take"; place: number }) => {
    hush();
    send(ev);
  };
  const put = (ev: { type: "place"; tile: number } | { type: "key"; letter: string }) => {
    const after = ask ? advance(s, ev) : s;
    if (after === s) return;
    // The letter's name, then the sound it makes where it now stands (with
    // the letter beside it, if the two make one sound: "aitch, sh").
    // Whatever was being said stops for it.
    const was = lettersOf(s);
    const now = lettersOf(after);
    const at = now.findIndex((c, i) => c !== was[i]);
    const name = at < 0 ? null : letterUrl(now[at] ?? "");
    const sound = soundsOf(now).find((u) => at >= u.from && at <= u.to);
    if (name) void say(sound ? [name, sound.url] : [name], { gap: LETTER_GAP });
    send(ev);
  };
  const place = (tile: number) => {
    tap();
    put({ type: "place", tile });
  };
  const key = (letter: string) => {
    tap();
    put({ type: "key", letter });
  };
  const go = () => {
    if (s.phase !== "ask" || made === null) return;
    hush();
    send({ type: "go", now: performance.now() });
  };

  /** The player is moving by keyboard: a Tab since the last tap or click. */
  const byKeys = useRef(false);
  const onKey = useEffectEvent((ev: KeyboardEvent) => {
    // A held key repeating is not a new press, nor a press of whatever has
    // focus: Enter held would press a button last tapped again on every repeat.
    if (ev.repeat) {
      if (ev.key === "Enter" && !(byKeys.current && ev.target instanceof HTMLButtonElement && !ev.target.disabled)) ev.preventDefault();
      return;
    }
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    // While the sound-off box is up the round is not there to play: its keys are the box's own.
    if (muted) return;
    if (ev.key === "Tab") byKeys.current = true;
    // Moving by keyboard, Enter on a button is that button's own press.
    if (ev.key === "Enter" && byKeys.current && ev.target instanceof HTMLButtonElement && !ev.target.disabled) return;
    const letter = ev.key.length === 1 ? ev.key.toLowerCase() : "";
    if (ev.key === "Escape") send({ type: "toggle", now: performance.now() });
    else if (ev.key === "Enter" && (s.phase === "wrong" || offer) && mayGo && !s.wantPause) next();
    else if (ev.key === "Enter" && s.phase === "ask") go();
    else if (ev.key === "Backspace" && s.phase === "ask") undo({ type: "back" });
    else if (s.phase === "ask" && ask && /^[a-z]$/.test(letter)) {
      // A letter typed: the keyboard's own, or the first tile still in the tray that holds it.
      if (typing) put({ type: "key", letter });
      else {
        const tile = ask.tray.findIndex((t, i) => t === letter && !s.placed.includes(i));
        if (tile >= 0) put({ type: "place", tile });
      }
    } else return;
    ev.preventDefault();
  });
  useEffect(() => {
    const down = (ev: KeyboardEvent) => onKey(ev);
    const point = () => (byKeys.current = false);
    const hide = () => {
      if (document.hidden) send({ type: "pause", now: performance.now() });
    };
    window.addEventListener("keydown", down);
    window.addEventListener("pointerdown", point, true);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("pointerdown", point, true);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);

  // ---------- drawing ----------

  const state = s.phase === "right" ? "right" : s.phase === "wrong" ? "wrong" : "ask";
  const total = s.plan.length;
  const rightAt = (i: number) => parseAnswer(String(s.answers[i]?.given))?.made === s.plan[i].word;
  /** Where each of the round's words stands now: where it stood, or where its answer took it. */
  const rungAt = (i: number) => (i < s.answers.length ? climb(s.plan[i].rung, s.plan[i].kind, rightAt(i), mode) : s.plan[i].rung);
  /** Whether a word of the round has its wax: it came with it, or this round's answer sealed it. */
  const waxAt = (i: number) => s.plan[i].sealed || (i < s.answers.length && sealedBy({ [s.plan[i].word]: rungAt(i) }, [s.answers[i]]).length > 0);
  /** The cell the character stands by: the word being asked, or just answered. */
  const spot = Math.min(judged ? s.answers.length - 1 : s.answers.length, total - 1);
  const letters = lettersOf(s);
  /** The places to draw: the word spelled right once judged; else what is made so far (typed letters and, while there is room, one more place). */
  const places: { letter: string | null; from: "fixed" | "made" | "none"; at: number }[] =
    ask && judged
      ? [...ask.word].map((letter, at) => ({ letter, from: "fixed", at }))
      : ask && typing
        ? [...letters, null].slice(0, MADE_MAX).map((letter, at) => ({ letter, from: letter ? "made" : "none", at }))
        : (ask?.fixed ?? []).map((shown, at) => ({ letter: letters[at] ?? null, from: shown !== null ? "fixed" : letters[at] ? "made" : "none", at }));

  return (
    <main className="screen sm-round">
      <header className="flex items-center justify-between gap-3">
        <p className="readout m-0 text-left">
          Score
          <b className="glow text-magenta">{fmtScore(s.tally.score)}</b>
        </p>
        {total > LAMPS_MAX ? (
          <p className="readout m-0" aria-label={`Word ${Math.min(s.answers.length + (judged ? 0 : 1), total)} of ${total}`}>
            Word
            <b className="glow text-cyan">
              {Math.min(s.answers.length + (judged ? 0 : 1), total)}/{total}
            </b>
          </p>
        ) : (
          <ol className="m-0 flex list-none gap-1 p-0 sm:gap-2" aria-label={`Word ${Math.min(s.answers.length + (judged ? 0 : 1), total)} of ${total}`}>
            {s.plan.map((_, i) => {
              const done = i < s.answers.length;
              const good = done && rightAt(i);
              return <li key={i} className="lamp" data-state={done ? (good ? "right" : "wrong") : i === s.answers.length && !judged && s.phase !== "done" ? "now" : "off"} aria-label={done ? `${i + 1}: ${good ? "right" : "missed"}` : undefined} />;
            })}
          </ol>
        )}
        <button type="button" className="btn btn-quiet" onClick={() => send({ type: "pause", now: performance.now() })} aria-label="Pause">
          II
        </button>
      </header>

      <section className="machine mt-3 flex-1" data-state={state} aria-live="polite">
        {s.phase === "done" ? (
          <p className="font-display glow m-auto text-center text-2xl text-yellow">Done!</p>
        ) : !ask || s.phase === "paused" || s.phase === "start" ? (
          <p className="font-display m-auto text-center text-base text-dim">{s.phase === "paused" ? "Paused" : " "}</p>
        ) : (
          <div className="sh-board" data-word={ask.word} data-kind={ask.kind}>
            <div className="sh-scene" aria-hidden style={{ "--at": spot, "--cells": total } as CSSProperties}>
              <ol className="sh-cells">
                {s.plan.map((_, i) => (
                  <li key={i} data-new={judged && i === s.answers.length - 1 && rightAt(i)}>
                    <Cell rung={rungAt(i)} sealed={waxAt(i)} size={36} />
                  </li>
                ))}
              </ol>
              <span className="sh-keeper" data-turn={looksLeft(player.avatar, player.colour)}>
                <span key={s.phase === "right" ? `right-${s.seq}` : "still"} className="sw-trick" data-trick={s.phase === "right" ? "jump" : undefined}>
                  <span className="sw-face">
                    <AvatarSprite avatar={player.avatar} colour={player.colour} size={36} />
                  </span>
                </span>
              </span>
            </div>

            {/* A trick word is told as one, on any rung: it says nothing of the spelling. */}
            {clips(ask.word)?.trick && <p className="sh-trick font-display m-0">Trick word</p>}
            <div className="sh-top">
              <button type="button" className="btn btn-cyan sw-hear" data-lit={lit} aria-label="Hear the word" onClick={() => void sayWord(ask.word)}>
                <Sprite id="speaker" palette="ink" size={48} />
              </button>
              {/* Copy it, and Write it: the word is there to look at. The game's own writing (cyan). */}
              {(ask.kind === "copy" || writing) && !judged && (
                <p className="sh-model sm-letter m-0" aria-label={`The word is ${ask.word}`}>
                  {ask.word}
                </p>
              )}
              {/* Look: the word is there for a while (the bar under it runs down), then gone. Its room is kept, so nothing moves. */}
              {looking && !judged && (
                <p key={s.seq} className="sh-model sh-look sm-letter m-0" data-gone={!s.shown} aria-hidden={!s.shown} aria-label={s.shown ? `Look: the word is ${ask.word}` : undefined} style={{ "--look": `${lookMs(ask.word)}ms` } as CSSProperties}>
                  {s.shown ? ask.word : "\u00a0".repeat(ask.word.length)}
                </p>
              )}
            </div>

            {(!writing || judged) && (
              <div className="sh-places" style={{ "--n": Math.max(places.length, 3) } as CSSProperties} role="group" aria-label={judged ? ask.word : "The word so far"}>
                {places.map((p) =>
                  !judged && p.from === "made" && !typing ? (
                    <button key={p.at} type="button" className="sh-box" data-state="made" data-lit={saidAt(p.at)} aria-label={`Take ${p.letter} back`} onClick={() => undo({ type: "take", place: p.at })}>
                      {p.letter}
                    </button>
                  ) : (
                    <span key={p.at} className="sh-box" data-state={judged ? "right" : p.from} data-lit={!judged && saidAt(p.at)}>
                      {p.letter ?? ""}
                    </span>
                  ),
                )}
              </div>
            )}
            {/* After a miss: what was made, under the word spelled right. */}
            {!writing && (
              <p className="sm-tried m-0 text-dim" aria-label={s.phase === "wrong" && s.last ? `You made ${s.last.made}` : undefined}>
                {s.phase === "wrong" && s.last ? s.last.made : " "}
              </p>
            )}

            {padUp && (
              <div className="sh-write">
                {/* A new pad for each step of the round (the key): what was written does not outlive its word. */}
                <Pad key={s.seq} ref={pad} label={`Write ${writing ? ask.word : "the word"} here`} guide={guide ? ask.word : null} onInk={onInk} />
                <div className="sh-padkeys">
                  {/* The word on the pad's line: on from the start it is traced; pressed after writing it is checked against. */}
                  <button type="button" className="btn btn-quiet" aria-pressed={guide} aria-label="Trace: show the word on the pad" onClick={showGuide}>
                    Trace
                  </button>
                  <button type="button" className="btn btn-quiet sh-wipe" disabled={!padInk} onClick={() => pad.current?.wipe()}>
                    Wipe
                  </button>
                </div>
              </div>
            )}

            {!judged &&
              !writing &&
              (typing ? (
                <div className="sh-keys" role="group" aria-label="Letters">
                  {KEYS.map((row) => (
                    <div key={row}>
                      {[...row].map((k) => (
                        <button key={k} type="button" className="sh-key" aria-label={`The letter ${k}`} onClick={() => key(k)}>
                          {k}
                        </button>
                      ))}
                      {row === KEYS[2] && (
                        <button type="button" className="sh-key sh-key-wide" aria-label="Rub out" disabled={!s.typed} onClick={() => undo({ type: "back" })}>
                          <Sprite id="arrow" size={28} className="sh-flip" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="sm-tray sh-tray" role="group" aria-label="Letters">
                  {ask.tray.map((tile, i) => (
                    <button key={`${s.answers.length}-${i}`} type="button" className="sm-tile" disabled={s.placed.includes(i)} aria-label={`The letter ${tile}`} onClick={() => place(i)}>
                      {tile}
                    </button>
                  ))}
                </div>
              ))}

            <div className={`sm-after${offer ? " sh-offer" : ""}`}>
              {/* Before OK: hear what has been made, by its letters' names or by their sounds. The game talking, so cyan. */}
              {s.phase === "ask" && !writing && (
                <>
                  <button type="button" className="btn btn-cyan sh-back" disabled={!letters.some((c) => c !== null)} aria-label="Hear my letters" onClick={() => sayMade("names")}>
                    <Sprite id="speaker" palette="ink" size={32} />
                    <span className="sm-letter" aria-hidden>
                      abc
                    </span>
                  </button>
                  <button type="button" className="btn btn-cyan sh-back" disabled={!letters.some((c) => c !== null)} aria-label="Hear my sounds" onClick={() => sayMade("sounds")}>
                    <Sprite id="blend" palette="ink" size={32} />
                  </button>
                </>
              )}
              {s.phase === "ask" && (
                <button type="button" className="btn btn-lg sm-go" disabled={made === null} onClick={go}>
                  {writing ? "It matches" : "OK"}
                </button>
              )}
              {s.phase === "right" && s.last && s.last.gained > 0 && (
                <p key={s.seq} className="font-display glow m-0 text-xl text-yellow">
                  +{s.last.gained}
                </p>
              )}
              {/* Typed right from hearing: write it too, and its cell is sealed. Or go on. */}
              {offer && (
                <>
                  <button type="button" className="btn btn-lg" disabled={!mayGo || !padInk} onClick={seal}>
                    It matches
                  </button>
                  <button type="button" className="btn btn-quiet sm-next" disabled={!mayGo} aria-label="Next word" onClick={next}>
                    <Sprite id="arrow" size={40} />
                  </button>
                </>
              )}
              {s.phase === "wrong" && (
                <button type="button" className="btn btn-lg sm-next" disabled={!mayGo} aria-label="Next word" onClick={next} autoFocus>
                  <Sprite id="arrow" size={40} />
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {muted ? (
        <SoundOff onQuit={onQuit} onResume={() => send({ type: "resume", now: performance.now() })} />
      ) : (
        s.wantPause && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-tube/90 p-4" role="dialog" aria-modal="true" aria-label="Paused">
            <div className="panel panel-cyan max-w-md text-center">
              <p className="font-display glow m-0 text-base text-cyan">Paused</p>
              <p className="mt-4">Stop now and this round will not count.</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button type="button" className="btn btn-quiet" onClick={onQuit}>
                  Stop the round
                </button>
                <button type="button" className="btn" onClick={() => send({ type: "resume", now: performance.now() })} autoFocus>
                  Keep playing
                </button>
              </div>
            </div>
          </div>
        )
      )}
    </main>
  );
}
