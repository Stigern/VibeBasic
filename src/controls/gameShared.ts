// What the GameView (gameView.ts) and Game3DView (game3dView.ts) windows share: the keyboard and mouse reports to the run session,
// the queue of frames that plays them about one tick behind (so that motion stays steady when a frame arrives late), and the
// screen drawing of one tick (DrawText, DrawLine ...).

import type { DrawOp } from '../model/game';
import type { Ctx } from './render';

const shiftBits = (e: KeyboardEvent | MouseEvent): number => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0);
const buttonOf = (e: MouseEvent): number => (e.button === 2 ? 2 : e.button === 1 ? 4 : 1);
/** Keys a game uses that the window would otherwise act on (scrolling, a focused button's click). */
const GAME_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'Tab']);
const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);
/** On a box around game controls: they draw nothing (a hidden check run of the AI's, tryRun.ts, that takes no pictures). */
export const NO_PAINT = 'data-vb-no-paint';

export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
/** The shorter way round from angle a to b (degrees). */
export const lerpAngle = (a: number, b: number, k: number): number => a + ((((b - a) % 360) + 540) % 360 - 180) * k;

/** VB key codes are the browser's keyCode values (vbKeyLeft 37, vbKeyA 65 ...). */
function vbKey(e: KeyboardEvent): number {
  if (e.keyCode) return e.keyCode;
  const k = e.key;
  if (k.length === 1) return k.toUpperCase().charCodeAt(0);
  return ({ ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Escape: 27, Tab: 9, ' ': 32, Shift: 16, Control: 17, Alt: 18 } as Record<string, number>)[k] ?? 0;
}

export interface GameInput {
  /** Sends the last mouse move, if there is one (once a frame: moves are many). */
  flushMove(): void;
  /** Lets go of every key and button held (the session hears a `blur`). */
  release(): void;
  dispose(): void;
}

/** The keyboard (anywhere in the window) and the canvas's mouse, sent to the session as `vbuseraction`.
 *  `logical`: a mouse event's point in the game's screen px. */
export function gameInput(c: Ctx, canvas: HTMLCanvasElement, logical: (e: MouseEvent) => [number, number], acceptsInput: () => boolean): GameInput {
  const cleanup: (() => void)[] = [];
  const heldKeys = new Set<number>();
  const heldButtons = new Set<number>();
  let pendingMove: MouseEvent | null = null;
  const send = (d: Record<string, unknown>): void => { c.fire('vbuseraction', d); };

  function mouse(kind: 'down' | 'up' | 'move', e: MouseEvent, click = true): void {
    const [x, y] = logical(e);
    send({ verb: 'mouse', kind, button: kind === 'move' ? 0 : buttonOf(e), shift: shiftBits(e), x, y, ...(!click ? { click: false } : {}) });
  }
  function flushMove(): void {
    if (!pendingMove) return;
    const e = pendingMove;
    pendingMove = null;
    mouse('move', e);
  }
  function release(): void {
    const held = heldKeys.size > 0 || heldButtons.size > 0;
    heldKeys.clear();
    heldButtons.clear();
    pendingMove = null;
    if (held) send({ verb: 'blur' });
  }
  function listen<K extends keyof WindowEventMap>(t: Window | HTMLElement, type: K, fn: (e: WindowEventMap[K]) => void, capture = false): void {
    t.addEventListener(type, fn as EventListener, capture);
    cleanup.push(() => t.removeEventListener(type, fn as EventListener, capture));
  }

  const win = c.el.ownerDocument.defaultView ?? window;
  listen(win, 'keydown', e => {
    if (!acceptsInput() || isTyping(e.target)) return;
    const code = vbKey(e);
    const held = heldKeys.has(code);
    if (e.repeat && !held) return;   // the press may have started while the game was disabled
    if (GAME_KEYS.has(e.key)) e.preventDefault();
    if (held) return;
    heldKeys.add(code);
    send({ verb: 'key', code, down: 1, shift: shiftBits(e) });
  });
  listen(win, 'keyup', e => {
    const code = vbKey(e);
    if (heldKeys.delete(code)) send({ verb: 'key', code, down: 0, shift: shiftBits(e) });
  });
  listen(win, 'blur', release);
  listen(canvas, 'mousedown', e => {
    if (!acceptsInput()) return;
    e.preventDefault();
    flushMove();
    heldButtons.add(e.button);
    mouse('down', e);
  });
  listen(win, 'mouseup', e => {
    const inside = e.target === canvas;
    if (!acceptsInput() || (!inside && !heldButtons.has(e.button))) return;
    flushMove();
    const held = heldButtons.delete(e.button);
    mouse('up', e, inside && held);
  }, true);
  listen(canvas, 'mousemove', e => { if (acceptsInput()) pendingMove = e; });
  listen(canvas, 'contextmenu', e => { if (acceptsInput()) e.preventDefault(); });
  return { flushMove, release, dispose: () => { for (const f of cleanup.splice(0)) f(); } };
}

/** A frame as it arrived: `content` is its scene without the timing (two frames that show the same need no new paint). */
export interface Arrived<F> { f: F; content: string }
export interface Sample<F> { a: Arrived<F>; b: Arrived<F>; k: number }
interface Timed { t: number; n: number }

/** The last few frames, played about one tick behind the session's clock: `pick` gives the two around the moment to draw. */
export class FrameQueue<F extends Timed> {
  private frames: Arrived<F>[] = [];
  /** Local clock minus the session's clock, as low as it has been seen (the least delayed frame). */
  private offset = Infinity;
  private lastSeen = -1;
  running = true;

  /** The game started or stopped: a new interpolation sequence. */
  setRunning(running: boolean): void {
    if (running === this.running) return;
    this.running = running;
    this.offset = Infinity;
  }

  arrive(f: F, content: string, at = performance.now()): void {
    if (f.n === this.lastSeen) return;
    this.lastSeen = f.n;
    // The first running frame after a pause starts a new interpolation sequence.
    if (!this.running || this.offset === Infinity) this.frames.length = 0;
    this.offset = Math.min(this.offset + 0.05, at - f.t);
    this.frames.push({ f, content });
    while (this.frames.length > 6) this.frames.shift();
  }

  /** The newest frame that arrived (what the session last worked out), not delayed for smooth play. */
  latest(): Arrived<F> | null { return this.frames[this.frames.length - 1] ?? null; }

  pick(now = performance.now()): Sample<F> | null {
    const frames = this.frames;
    if (!frames.length) return null;
    const first = frames[0], last = frames[frames.length - 1];
    if (!this.running || this.offset === Infinity || first === last) return { a: last, b: last, k: 1 };
    const span = Math.max(1, (last.f.t - first.f.t) / (frames.length - 1));   // the session's tick length
    const at = now - this.offset - span * 1.5;
    for (let i = frames.length - 1; i > 0; i--) {
      const a = frames[i - 1], b = frames[i];
      if (at < a.f.t) continue;
      if (at >= b.f.t || a.content === b.content) return { a: b, b, k: 1 };
      return { a, b, k: (at - a.f.t) / Math.max(1, b.f.t - a.f.t) };
    }
    return { a: first, b: first, k: 1 };
  }
}

/** Draws one tick's screen drawing (screen px of the logical screen; the caller has scaled the context to it). */
export function drawScreenOps(g: CanvasRenderingContext2D, ops: readonly DrawOp[]): void {
  for (const d of ops) {
    g.save();
    switch (d[0]) {
      case 't':
        g.fillStyle = d[4]; g.font = `${d[5]}px sans-serif`; g.textBaseline = 'top';
        g.fillText(d[3], d[1], d[2]);
        break;
      case 'l':
        g.strokeStyle = d[5]; g.lineWidth = d[6];
        g.beginPath(); g.moveTo(d[1], d[2]); g.lineTo(d[3], d[4]); g.stroke();
        break;
      case 'r':
        if (d[6]) { g.fillStyle = d[5]; g.fillRect(d[1], d[2], d[3], d[4]); }
        else { g.strokeStyle = d[5]; g.lineWidth = 1; g.strokeRect(d[1] + 0.5, d[2] + 0.5, d[3] - 1, d[4] - 1); }
        break;
      case 'c':
        g.beginPath(); g.arc(d[1], d[2], Math.max(0, d[3]), 0, Math.PI * 2);
        if (d[5]) { g.fillStyle = d[4]; g.fill(); } else { g.strokeStyle = d[4]; g.stroke(); }
        break;
    }
    g.restore();
  }
}

/**
 * Where the game's screen (sw x sh, its own pixels) goes in a canvas of cw x ch css px: stretched to fill it (Stretch), or
 * scaled the same both ways to fit, centred between black bars.
 */
export function placeScreen(sw: number, sh: number, cw: number, ch: number, stretch: boolean): { x: number; y: number; kx: number; ky: number } {
  const kx = cw / Math.max(1, sw), ky = ch / Math.max(1, sh);
  if (stretch) return { x: 0, y: 0, kx, ky };
  const k = Math.min(kx, ky);
  return { x: (cw - sw * k) / 2, y: (ch - sh * k) / 2, kx: k, ky: k };
}
