import { useEffect, useImperativeHandle, useRef, type CSSProperties, type Ref } from "react";

// A pad to write a word on by hand, with a finger, a Pencil or a mouse.
// What is drawn is ink on this canvas and nothing else: it is never read,
// judged, sent or kept, and it is gone when the pad is wiped or the word
// moves on. The arcade cannot read a child's handwriting, so it does not
// pretend to: the child looks at the word beside it and says if it matches.
//
// The guide is the word itself, drawn faintly on the pad's line in the
// letters' own face: there from the start it is a word to trace, and
// brought up after writing it lies over the ink, to check by eye. It is
// only something to see: nothing is compared, and what is drawn is still
// never read.

export interface PadHandle {
  wipe: () => void;
}

/** How thick the pen is, in the pad's own pixels (before the screen's density). */
const PEN = 7;

/** `guide`: the word to show on the pad's line, or null for an empty pad. */
export function Pad({ ref, label, guide = null, onInk }: { ref?: Ref<PadHandle>; label: string; guide?: string | null; onInk: (inked: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  /** Where each pointer that is down was last: a palm and a finger, or two fingers, each draw their own line. */
  const last = useRef(new Map<number, { x: number; y: number }>());
  const inked = useRef(false);

  // The newest onInk, for the effect below (which must not run again for it).
  const tell = useRef(onInk);
  useEffect(() => {
    tell.current = onInk;
  }, [onInk]);

  // The guide is sized by the pad (index.css .sh-guide: its height, or its
  // width shared among the letters at a usual letter's width). A word of
  // wide letters ("mummy") can still be wider than the pad at that size, so
  // it is measured as drawn and made smaller until it fits, with a margin.
  const word = useRef<SVGTextElement>(null);
  useEffect(() => {
    const text = word.current;
    const svg = text?.ownerSVGElement;
    if (!text || !svg) return;
    const fit = () => {
      text.style.fontSize = "";
      const room = svg.clientWidth * 0.92;
      const wide = text.getComputedTextLength();
      if (room > 0 && wide > room) text.style.fontSize = `${(parseFloat(getComputedStyle(text).fontSize) * room) / wide}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(svg);
    // The letters' face may arrive after the first drawing, and is wider than what stands in for it.
    void document.fonts?.ready.then(fit);
    return () => watch.disconnect();
  }, [guide]);

  /** Fit the canvas to its box at the screen's density. Sizing it wipes it, so only when the box changes. A new pad is empty, and says so. */
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    tell.current(false);
    const fit = () => {
      const box = el.getBoundingClientRect();
      const scale = window.devicePixelRatio || 1;
      const [w, h] = [Math.round(box.width * scale), Math.round(box.height * scale)];
      if (el.width === w && el.height === h) return;
      el.width = w;
      el.height = h;
      if (inked.current) {
        inked.current = false;
        tell.current(false);
      }
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const wipe = () => {
    const el = canvas.current;
    el?.getContext("2d")?.clearRect(0, 0, el.width, el.height);
    last.current.clear();
    if (inked.current) {
      inked.current = false;
      onInk(false);
    }
  };
  useImperativeHandle(ref, () => ({ wipe }));

  const at = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const el = ev.currentTarget;
    const box = el.getBoundingClientRect();
    return { x: ((ev.clientX - box.left) / box.width) * el.width, y: ((ev.clientY - box.top) / box.height) * el.height };
  };
  const draw = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const el = ev.currentTarget;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const to = at(ev);
    const from = last.current.get(ev.pointerId) ?? to;
    // The player's colour (magenta), from the tokens: a component writes no colour of its own.
    ctx.strokeStyle = ctx.fillStyle = getComputedStyle(el).color;
    ctx.lineWidth = PEN * (window.devicePixelRatio || 1);
    ctx.lineCap = "square";
    ctx.lineJoin = "bevel";
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    last.current.set(ev.pointerId, to);
    if (!inked.current) {
      inked.current = true;
      onInk(true);
    }
  };

  return (
    <div className="sh-padbox">
      {/* Over the canvas, and drawn through (it takes no pointer). Its baseline is the pad's line. The canvas keeps its place among the children, so bringing the guide up wipes nothing. */}
      {guide && (
        <svg className="sh-guide sm-letter" aria-hidden style={{ "--n": Math.max(guide.length, 3) } as CSSProperties}>
          <text ref={word} x="50%" y="72%" textAnchor="middle">
            {guide}
          </text>
        </svg>
      )}
      <canvas
        ref={canvas}
        className="sh-pad"
        role="img"
        aria-label={label}
        onPointerDown={(ev) => {
          ev.currentTarget.setPointerCapture(ev.pointerId);
          last.current.delete(ev.pointerId);
          draw(ev);
        }}
        onPointerMove={(ev) => {
          if (last.current.has(ev.pointerId)) draw(ev);
        }}
        onPointerUp={(ev) => last.current.delete(ev.pointerId)}
        onPointerCancel={(ev) => last.current.delete(ev.pointerId)}
      />
    </div>
  );
}
