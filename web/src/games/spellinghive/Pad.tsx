import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

// A pad to write a word on by hand, with a finger, a Pencil or a mouse.
// What is drawn is ink on this canvas and nothing else: it is never read,
// judged, sent or kept, and it is gone when the pad is wiped or the word
// moves on. The arcade cannot read a child's handwriting, so it does not
// pretend to: the child looks at the word beside it and says if it matches.

export interface PadHandle {
  wipe: () => void;
}

/** How thick the pen is, in the pad's own pixels (before the screen's density). */
const PEN = 7;

export function Pad({ ref, label, onInk }: { ref?: Ref<PadHandle>; label: string; onInk: (inked: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const inked = useRef(false);

  // The newest onInk, for the effect below (which must not run again for it).
  const tell = useRef(onInk);
  useEffect(() => {
    tell.current = onInk;
  }, [onInk]);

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
    last.current = null;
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
    const from = last.current ?? to;
    // The player's colour (magenta), from the tokens: a component writes no colour of its own.
    ctx.strokeStyle = ctx.fillStyle = getComputedStyle(el).color;
    ctx.lineWidth = PEN * (window.devicePixelRatio || 1);
    ctx.lineCap = "square";
    ctx.lineJoin = "bevel";
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    last.current = to;
    if (!inked.current) {
      inked.current = true;
      onInk(true);
    }
  };

  return (
    <canvas
      ref={canvas}
      className="sh-pad"
      role="img"
      aria-label={label}
      onPointerDown={(ev) => {
        ev.currentTarget.setPointerCapture(ev.pointerId);
        last.current = null;
        draw(ev);
      }}
      onPointerMove={(ev) => {
        if (last.current && ev.buttons !== 0) draw(ev);
      }}
      onPointerUp={() => (last.current = null)}
      onPointerCancel={() => (last.current = null)}
    />
  );
}
