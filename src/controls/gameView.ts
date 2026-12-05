// GameView renderer (VBGAME.OCX, VibeBasic's own 2D game control). In the designer a dark panel with its name. At run time a canvas
// that draws the frames the run session sends (`GameFrame`, see model/game.ts) as the scene changes. Running games interpolate
// between frames about one tick behind so that motion stays steady when a frame arrives late. Stopped games draw the latest scene.
// The keyboard and canvas mouse events go to the session as `vbuseraction`; mouse coordinates are in logical screen pixels.

import { FLAG, KIND, decodeFrame, frameSceneKey, type FrameSprite, type GameFrame } from '../model/game';
import { h } from '../ui98/dom';
import type { Ctx, Renderer } from './render';

interface Arrived { f: GameFrame; content: string }
interface Sample { a: Arrived; b: Arrived; k: number }
interface PaintState { sample: Sample | null; width: number; height: number; dpr: number }

const shiftBits = (e: KeyboardEvent | MouseEvent): number => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0);
const buttonOf = (e: MouseEvent): number => (e.button === 2 ? 2 : e.button === 1 ? 4 : 1);
/** Keys a game uses that the window would otherwise act on (scrolling, a focused button's click). */
const GAME_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'Tab']);
const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
/** The shorter way round from angle a to b (degrees). */
const lerpAngle = (a: number, b: number, k: number): number => a + ((((b - a) % 360) + 540) % 360 - 180) * k;

/** VB key codes are the browser's keyCode values (vbKeyLeft 37, vbKeyA 65 ...). */
function vbKey(e: KeyboardEvent): number {
  if (e.keyCode) return e.keyCode;
  const k = e.key;
  if (k.length === 1) return k.toUpperCase().charCodeAt(0);
  return ({ ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Escape: 27, Tab: 9, ' ': 32, Shift: 16, Control: 17, Alt: 18 } as Record<string, number>)[k] ?? 0;
}

export function gameView(c: Ctx): Renderer {
  let canvas: HTMLCanvasElement | null = null;
  let g: CanvasRenderingContext2D | null = null;
  let raf = 0;
  const frames: Arrived[] = [];
  /** Local clock minus the session's clock, as low as it has been seen (the least delayed frame). */
  let offset = Infinity;
  let lastSeen = -1;
  let running = c.bool('Running');
  const images: HTMLImageElement[] = [];
  let imageList: string[] = [];
  const cleanup: (() => void)[] = [];
  let view = { x: 0, y: 0, k: 1 };   // the logical screen's placement in the canvas (css px)
  let pendingMove: MouseEvent | null = null;
  const heldKeys = new Set<number>();
  const heldButtons = new Set<number>();
  let dirty = true;
  let painted: PaintState | null = null;

  function send(d: Record<string, unknown>): void { c.fire('vbuseraction', d); }

  function logical(e: MouseEvent): [number, number] {
    const r = canvas!.getBoundingClientRect();
    return [Math.round((e.clientX - r.left - view.x) / view.k), Math.round((e.clientY - r.top - view.y) / view.k)];
  }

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

  function acceptsInput(): boolean {
    return c.bool('Enabled') && c.bool('Visible') && !c.bool('GameInputBlocked');
  }

  function releaseInput(): void {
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

  function buildRun(): void {
    canvas = h('canvas', { class: 'game-canvas' }) as HTMLCanvasElement;
    canvas.style.cssText = 'display:block;width:100%;height:100%;outline:none';
    c.el.replaceChildren(canvas);
    c.setInput(canvas);
    g = canvas.getContext('2d');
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
    listen(win, 'blur', releaseInput);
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
    painted = null;
    const loop = (): void => {
      raf = win.requestAnimationFrame(loop);
      flushMove();
      paint();
    };
    raf = win.requestAnimationFrame(loop);
  }

  function arrive(s: unknown): void {
    const f = decodeFrame(s);
    if (!f || f.n === lastSeen) return;
    lastSeen = f.n;
    // The first running frame after a pause starts a new interpolation sequence.
    if (!running || offset === Infinity) frames.length = 0;
    const at = performance.now();
    offset = Math.min(offset + 0.05, at - f.t);
    const content = frameSceneKey(s) ?? JSON.stringify({ cam: f.cam, scr: f.scr, s: f.s, d: f.d });
    frames.push({ f, content });
    while (frames.length > 6) frames.shift();
  }

  function image(i: number): HTMLImageElement | null {
    const url = imageList[i];
    if (url === undefined) return null;
    let im = images[i];
    if (!im || im.dataset.src !== url) {
      im = new Image();
      im.dataset.src = url;
      images[i] = im;
      im.onload = () => { if (images[i] === im && imageList[i] === url) dirty = true; };
      im.src = url;
    }
    return im.complete && im.naturalWidth > 0 ? im : null;
  }

  /** The two frames around the moment to draw, and how far between them. */
  function pick(): Sample | null {
    if (!frames.length) return null;
    const first = frames[0], last = frames[frames.length - 1];
    if (!running || offset === Infinity || first === last) return { a: last, b: last, k: 1 };
    const span = Math.max(1, (last.f.t - first.f.t) / (frames.length - 1));   // the session's tick length
    const at = performance.now() - offset - span * 1.5;
    for (let i = frames.length - 1; i > 0; i--) {
      const a = frames[i - 1], b = frames[i];
      if (at < a.f.t) continue;
      if (at >= b.f.t || a.content === b.content) return { a: b, b, k: 1 };
      return { a, b, k: (at - a.f.t) / Math.max(1, b.f.t - a.f.t) };
    }
    return { a: first, b: first, k: 1 };
  }

  function paint(): void {
    if (!canvas || !g) return;
    const dpr = (c.el.ownerDocument.defaultView ?? window).devicePixelRatio || 1;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    const width = Math.round(cw * dpr), height = Math.round(ch * dpr);
    const resized = canvas.width !== width || canvas.height !== height;
    const p = pick();
    const prev = painted?.sample;
    if (!dirty && !resized && painted?.width === cw && painted.height === ch && painted.dpr === dpr
      && prev?.a.content === p?.a.content && prev?.b.content === p?.b.content && prev?.k === p?.k) return;

    dirty = false;
    painted = { sample: p, width: cw, height: ch, dpr };
    if (resized) { canvas.width = width; canvas.height = height; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.imageSmoothingEnabled = !c.bool('PixelArt');
    const [sw, sh] = p ? p.b.f.scr : [cw, ch];
    const k = Math.min(cw / Math.max(1, sw), ch / Math.max(1, sh));
    view = { x: (cw - sw * k) / 2, y: (ch - sh * k) / 2, k };
    g.fillStyle = '#000';
    g.fillRect(0, 0, cw, ch);
    g.save();
    g.translate(view.x, view.y);
    g.scale(k, k);
    g.beginPath(); g.rect(0, 0, sw, sh); g.clip();
    g.fillStyle = c.color('BackColor');
    g.fillRect(0, 0, sw, sh);
    if (p) drawFrame(g, p.a.f, p.b.f, p.k);
    g.restore();
  }

  function drawFrame(g: CanvasRenderingContext2D, a: GameFrame, b: GameFrame, k: number): void {
    const before = new Map<number, FrameSprite>();
    if (a !== b) for (const s of a.s) before.set(s[0], s);
    const [cx, cy, zoom] = a === b ? b.cam : [lerp(a.cam[0], b.cam[0], k), lerp(a.cam[1], b.cam[1], k), lerp(a.cam[2], b.cam[2], k)];
    for (const s of b.s) {
      const o = before.get(s[0]);
      const x = o ? lerp(o[2], s[2], k) : s[2], y = o ? lerp(o[3], s[3], k) : s[3];
      const angle = o ? lerpAngle(o[6], s[6], k) : s[6];
      const fixed = (s[8] & FLAG.fixed) !== 0;
      g.save();
      if (fixed) g.translate(x, y);
      else { g.translate((x - cx) * zoom, (y - cy) * zoom); g.scale(zoom, zoom); }
      if (angle) g.rotate(angle * Math.PI / 180);
      if (s[8] & (FLAG.flipX | FLAG.flipY)) g.scale(s[8] & FLAG.flipX ? -1 : 1, s[8] & FLAG.flipY ? -1 : 1);
      g.globalAlpha = s[7];
      drawSprite(g, s);
      g.restore();
    }
    for (const d of b.d) {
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

  function drawSprite(g: CanvasRenderingContext2D, s: FrameSprite): void {
    const w = s[4], hh = s[5];
    switch (s[1]) {
      case KIND.rect:
        g.fillStyle = s[9]; g.fillRect(-w / 2, -hh / 2, w, hh);
        break;
      case KIND.ellipse:
        g.fillStyle = s[9]; g.beginPath(); g.ellipse(0, 0, w / 2, hh / 2, 0, 0, Math.PI * 2); g.fill();
        break;
      case KIND.text:
        g.fillStyle = s[9]; g.font = `${hh / 1.2}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(s[10]), 0, 0);
        break;
      case KIND.image: {
        const [i, frame, fw, fh] = s[10] as number[];
        const im = image(i);
        if (!im) break;
        if (fw > 0 && fh > 0) {
          const cols = Math.max(1, Math.floor(im.naturalWidth / fw));
          g.drawImage(im, (frame % cols) * fw, Math.floor(frame / cols) * fh, fw, fh, -w / 2, -hh / 2, w, hh);
        } else g.drawImage(im, -w / 2, -hh / 2, w, hh);
        break;
      }
    }
  }

  return {
    build() {
      for (const f of cleanup.splice(0)) f();
      if (raf) (c.el.ownerDocument.defaultView ?? window).cancelAnimationFrame(raf);
      raf = 0;
      if (c.mode === 'run') { buildRun(); return; }
      canvas = null; g = null;
      c.el.replaceChildren(h('div', { class: 'game-design' }, 'GameView'));
    },
    patch(keys) {
      if (c.mode !== 'run') return;
      if ((keys === null || keys.has('Enabled') || keys.has('Visible') || keys.has('GameInputBlocked')) && !acceptsInput()) releaseInput();
      const active = c.bool('Running');
      if (active !== running) {
        running = active;
        offset = Infinity;
      }
      if (keys === null || keys.has('GameImages')) {
        imageList = c.list('GameImages');
        dirty = true;
      }
      if (keys === null || keys.has('PixelArt') || keys.has('BackColor')) dirty = true;
      if (keys === null || keys.has('GameFrame')) arrive(c.props.GameFrame);
    },
    destroy() {
      for (const im of images) if (im) im.onload = null;
      for (const f of cleanup.splice(0)) f();
      if (raf) (c.el.ownerDocument.defaultView ?? window).cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}
