// Game3DView renderer (VBGAME3D.OCX, VibeBasic's own 3D game control). In the designer a dark panel with its name. At run time a
// canvas that draws the frames the run session sends (`GameFrame`, see model/game3d.ts): the scene is rendered by raster3d.ts at the
// game's own low resolution, scaled up with sharp pixels, and the screen drawing (DrawText ...) goes on top at the window's resolution.
// Running games play the frames about one tick behind and move between them, as GameView does (gameShared.ts).

import { frameSceneKey } from '../model/game';
import { decodeFrame3d, type FrameObject, type Game3DFrame } from '../model/game3d';
import { h } from '../ui98/dom';
import { FrameQueue, NO_PAINT, drawScreenOps, gameInput, lerp, lerpAngle, placeScreen, type GameInput, type Sample } from './gameShared';
import { Raster3D, type Texture } from './raster3d';
import type { Ctx, Renderer } from './render';

interface PaintState { sample: Sample<Game3DFrame> | null; width: number; height: number; dpr: number; aim?: string }

/** The fields of a frame object that move smoothly between frames: position and size, then the angles (yaw, pitch, roll). */
const LERPED = [2, 3, 4, 8, 9, 10] as const, TURNED = [5, 6, 7] as const;

/** The objects of a moment between frames a and b (k: 0 at a, 1 at b). */
export function between(a: Game3DFrame, b: Game3DFrame, k: number): { cam: number[]; objects: FrameObject[] } {
  if (a === b || k >= 1) return { cam: b.cam, objects: b.o };
  const before = new Map<number, FrameObject>();
  for (const o of a.o) before.set(o[0], o);
  const objects = b.o.map(o => {
    const p = before.get(o[0]);
    if (!p) return o;
    const m = o.slice() as FrameObject;
    for (const i of LERPED) m[i] = lerp(p[i] as number, o[i] as number, k);
    for (const i of TURNED) m[i] = lerpAngle(p[i] as number, o[i] as number, k);
    return m;
  });
  const cam = [lerp(a.cam[0], b.cam[0], k), lerp(a.cam[1], b.cam[1], k), lerp(a.cam[2], b.cam[2], k),
    lerpAngle(a.cam[3], b.cam[3], k), lerp(a.cam[4], b.cam[4], k), b.cam[5]];
  return { cam, objects };
}

export function game3dView(c: Ctx): Renderer {
  let canvas: HTMLCanvasElement | null = null;
  let g: CanvasRenderingContext2D | null = null;
  /** The game's own resolution: what the rasterizer draws into. */
  let low: { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; image: ImageData; raster: Raster3D } | null = null;
  let raf = 0;
  const queue = new FrameQueue<Game3DFrame>();
  queue.running = c.bool('Running');
  let imageList: string[] = [];
  const textures = new Map<string, Texture | 'loading' | 'failed'>();
  let input: GameInput | null = null;
  let view = { x: 0, y: 0, kx: 1, ky: 1 };   // the game's screen placed in the canvas (css px)
  let dirty = true;
  let painted: PaintState | null = null;

  /** Mouse movement not yet sent (css px): MouseDX and MouseDY, for looking around. */
  let lookDx = 0, lookDy = 0;
  let stopLook: (() => void) | null = null;
  const locked = (): boolean => !!canvas && c.el.ownerDocument.pointerLockElement === canvas;

  function logical(e: MouseEvent): [number, number] {
    if (locked()) { const f = queue.pick()?.b.f; return f ? [Math.round(f.scr[0] / 2), Math.round(f.scr[1] / 2)] : [0, 0]; }   // held: the centre
    const r = canvas!.getBoundingClientRect();
    return [Math.round((e.clientX - r.left - view.x) / view.kx), Math.round((e.clientY - r.top - view.y) / view.ky)];
  }

  function acceptsInput(): boolean {
    return c.bool('Enabled') && c.bool('Visible') && !c.bool('GameInputBlocked');
  }

  function buildRun(): void {
    canvas = h('canvas', { class: 'game-canvas' }) as HTMLCanvasElement;
    canvas.style.cssText = 'display:block;width:100%;height:100%;outline:none';
    c.el.replaceChildren(canvas);
    c.setInput(canvas);
    g = canvas.getContext('2d');
    low = null;
    const win = c.el.ownerDocument.defaultView ?? window;
    input = gameInput(c, canvas, logical, acceptsInput);
    painted = null;
    // MouseDX / MouseDY: every move over the game; with MouseLook a click holds the pointer (pointer lock; Esc lets it go), and
    // only the moves while it is held count, so a free pointer crossing the game does not turn the view
    const cv = canvas;
    let lookSent = 0;
    const sendLook = (): void => {
      if (lookDx || lookDy) { c.fire('vbuseraction', { verb: 'look', dx: lookDx, dy: lookDy }); lookDx = 0; lookDy = 0; }
      lookSent = performance.now();
    };
    const onMove = (e: MouseEvent): void => {
      if (!acceptsInput() || (c.bool('MouseLook') && !locked())) return;
      lookDx += e.movementX || 0; lookDy += e.movementY || 0;
      // sent at once (the next Tick may come before the next paint), at most every 4 ms for a fast mouse; the rest at the paint
      if (performance.now() - lookSent >= 4) sendLook();
    };
    const onDown = (): void => {
      if (!acceptsInput() || !c.bool('MouseLook') || locked()) return;
      try { void (cv.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {}); } catch { /* not offered here */ }
    };
    cv.addEventListener('mousemove', onMove);
    cv.addEventListener('mousedown', onDown);
    stopLook = () => {
      cv.removeEventListener('mousemove', onMove);
      cv.removeEventListener('mousedown', onDown);
      if (locked()) c.el.ownerDocument.exitPointerLock?.();
    };
    const loop = (): void => {
      raf = win.requestAnimationFrame(loop);
      input?.flushMove();
      sendLook();
      if (!cv.closest(`[${NO_PAINT}]`)) paint();
    };
    raf = win.requestAnimationFrame(loop);
  }

  function arrive(s: unknown): void {
    const f = decodeFrame3d(s);
    if (!f) return;
    queue.arrive(f, frameSceneKey(s) ?? JSON.stringify({ cam: f.cam, scr: f.scr, env: f.env, o: f.o, d: f.d }));
  }

  /** Texture i as pixels; null while it loads (the object is drawn in its colour until then). */
  function texture(i: number): Texture | null {
    const url = imageList[i];
    if (url === undefined) return null;
    const t = textures.get(url);
    if (t && t !== 'loading' && t !== 'failed') return t;
    if (!t) {
      textures.set(url, 'loading');
      const im = new Image();
      im.onload = () => {
        try {
          const cv = c.el.ownerDocument.createElement('canvas');
          cv.width = im.naturalWidth; cv.height = im.naturalHeight;
          const cg = cv.getContext('2d', { willReadFrequently: true });
          if (!cg) { textures.set(url, 'failed'); return; }
          cg.drawImage(im, 0, 0);
          const data = cg.getImageData(0, 0, cv.width, cv.height);
          textures.set(url, { w: cv.width, h: cv.height, px: new Uint32Array(data.data.buffer.slice(0)) });
          dirty = true;
        } catch { textures.set(url, 'failed'); }
      };
      im.onerror = () => { textures.set(url, 'failed'); };
      im.src = url;
    }
    return null;
  }

  function lowRes(w: number, hh: number): NonNullable<typeof low> | null {
    if (low && low.canvas.width === w && low.canvas.height === hh) return low;
    const cv = c.el.ownerDocument.createElement('canvas');
    cv.width = w; cv.height = hh;
    const lg = cv.getContext('2d');
    if (!lg) return null;
    const image = lg.createImageData(w, hh);
    low = { canvas: cv, g: lg, image, raster: new Raster3D(w, hh, new Uint32Array(image.data.buffer)) };
    return low;
  }

  function paint(): void {
    if (!canvas || !g) return;
    const dpr = (c.el.ownerDocument.defaultView ?? window).devicePixelRatio || 1;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    const width = Math.round(cw * dpr), height = Math.round(ch * dpr);
    const resized = canvas.width !== width || canvas.height !== height;
    const p = queue.pick();
    // looking with the held pointer: the view turns as the newest frame says, not a tick and a half behind as the rest plays
    const aim = locked() ? queue.latest() : null;
    const prev = painted?.sample;
    if (!dirty && !resized && painted?.width === cw && painted.height === ch && painted.dpr === dpr
      && prev?.a.content === p?.a.content && prev?.b.content === p?.b.content && prev?.k === p?.k && painted.aim === aim?.content) return;

    dirty = false;
    painted = { sample: p, width: cw, height: ch, dpr, aim: aim?.content };
    if (resized) { canvas.width = width; canvas.height = height; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#000';
    g.fillRect(0, 0, cw, ch);
    if (!p) {
      g.fillStyle = c.color('BackColor');
      g.fillRect(0, 0, cw, ch);
      return;
    }
    const f = p.b.f;
    const [sw, sh] = f.scr;
    view = placeScreen(sw, sh, cw, ch, c.bool('Stretch'));
    const l = lowRes(sw, sh);
    if (l) {
      const now = between(p.a.f, f, p.k), objects = now.objects;
      const cam = aim && aim.f !== f ? [...now.cam.slice(0, 3), aim.f.cam[3], aim.f.cam[4], now.cam[5]] : now.cam;
      l.raster.render({ cam, env: f.env, objects }, texture);
      l.g.putImageData(l.image, 0, 0);
      g.imageSmoothingEnabled = false;
      g.drawImage(l.canvas, view.x, view.y, sw * view.kx, sh * view.ky);
    }
    g.save();
    g.translate(view.x, view.y);
    g.scale(view.kx, view.ky);
    g.beginPath(); g.rect(0, 0, sw, sh); g.clip();
    drawScreenOps(g, f.d);
    g.restore();
  }

  return {
    build() {
      input?.dispose(); input = null;
      stopLook?.(); stopLook = null;
      if (raf) (c.el.ownerDocument.defaultView ?? window).cancelAnimationFrame(raf);
      raf = 0;
      if (c.mode === 'run') { buildRun(); return; }
      canvas = null; g = null; low = null;
      c.el.replaceChildren(h('div', { class: 'game-design' }, 'Game3DView'));
    },
    patch(keys) {
      if (c.mode !== 'run') return;
      if ((keys === null || keys.has('Enabled') || keys.has('Visible') || keys.has('GameInputBlocked')) && !acceptsInput()) input?.release();
      queue.setRunning(c.bool('Running'));
      if (keys === null || keys.has('GameImages')) {
        imageList = c.list('GameImages');
        dirty = true;
      }
      if (keys === null || keys.has('BackColor') || keys.has('Stretch')) dirty = true;
      if (keys === null || keys.has('GameFrame')) arrive(c.props.GameFrame);
    },
    destroy() {
      input?.dispose(); input = null;
      stopLook?.(); stopLook = null;
      if (raf) (c.el.ownerDocument.defaultView ?? window).cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}
