// GameView renderer (VBGAME.OCX, VibeBasic's own 2D game control). In the designer a dark panel with its name. At run time a canvas
// that draws the frames the run session sends (`GameFrame`, see model/game.ts) as the scene changes. Running games interpolate
// between frames about one tick behind so that motion stays steady when a frame arrives late. Stopped games draw the latest scene.
// The keyboard and canvas mouse events go to the session as `vbuseraction`; mouse coordinates are in logical screen pixels.

import { FLAG, KIND, decodeFrame, frameSceneKey, type FrameSprite, type GameFrame } from '../model/game';
import { h } from '../ui98/dom';
import { FrameQueue, NO_PAINT, drawScreenOps, gameInput, lerp, lerpAngle, placeScreen, type GameInput, type Sample } from './gameShared';
import type { Ctx, Renderer } from './render';

interface PaintState { sample: Sample<GameFrame> | null; width: number; height: number; dpr: number }

export function gameView(c: Ctx): Renderer {
  let canvas: HTMLCanvasElement | null = null;
  let g: CanvasRenderingContext2D | null = null;
  let raf = 0;
  const queue = new FrameQueue<GameFrame>();
  queue.running = c.bool('Running');
  const images: HTMLImageElement[] = [];
  let imageList: string[] = [];
  let input: GameInput | null = null;
  let view = { x: 0, y: 0, kx: 1, ky: 1 };   // the logical screen's placement in the canvas (css px)
  let dirty = true;
  let painted: PaintState | null = null;

  function logical(e: MouseEvent): [number, number] {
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
    const win = c.el.ownerDocument.defaultView ?? window;
    input = gameInput(c, canvas, logical, acceptsInput);
    painted = null;
    const loop = (): void => {
      raf = win.requestAnimationFrame(loop);
      input?.flushMove();
      if (!canvas?.closest(`[${NO_PAINT}]`)) paint();
    };
    raf = win.requestAnimationFrame(loop);
  }

  function arrive(s: unknown): void {
    const f = decodeFrame(s);
    if (!f) return;
    queue.arrive(f, frameSceneKey(s) ?? JSON.stringify({ cam: f.cam, scr: f.scr, s: f.s, d: f.d }));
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

  function paint(): void {
    if (!canvas || !g) return;
    const dpr = (c.el.ownerDocument.defaultView ?? window).devicePixelRatio || 1;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    const width = Math.round(cw * dpr), height = Math.round(ch * dpr);
    const resized = canvas.width !== width || canvas.height !== height;
    const p = queue.pick();
    const prev = painted?.sample;
    if (!dirty && !resized && painted?.width === cw && painted.height === ch && painted.dpr === dpr
      && prev?.a.content === p?.a.content && prev?.b.content === p?.b.content && prev?.k === p?.k) return;

    dirty = false;
    painted = { sample: p, width: cw, height: ch, dpr };
    if (resized) { canvas.width = width; canvas.height = height; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.imageSmoothingEnabled = !c.bool('PixelArt');
    const [sw, sh] = p ? p.b.f.scr : [cw, ch];
    view = placeScreen(sw, sh, cw, ch, c.bool('Stretch'));
    g.fillStyle = '#000';
    g.fillRect(0, 0, cw, ch);
    g.save();
    g.translate(view.x, view.y);
    g.scale(view.kx, view.ky);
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
    drawScreenOps(g, b.d);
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
        if (s[8] & FLAG.pixel) g.imageSmoothingEnabled = false;   // a generated sprite: sharp pixels (the caller restores)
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
      input?.dispose(); input = null;
      if (raf) (c.el.ownerDocument.defaultView ?? window).cancelAnimationFrame(raf);
      raf = 0;
      if (c.mode === 'run') { buildRun(); return; }
      canvas = null; g = null;
      c.el.replaceChildren(h('div', { class: 'game-design' }, 'GameView'));
    },
    patch(keys) {
      if (c.mode !== 'run') return;
      if ((keys === null || keys.has('Enabled') || keys.has('Visible') || keys.has('GameInputBlocked')) && !acceptsInput()) input?.release();
      queue.setRunning(c.bool('Running'));
      if (keys === null || keys.has('GameImages')) {
        imageList = c.list('GameImages');
        dirty = true;
      }
      if (keys === null || keys.has('PixelArt') || keys.has('Stretch') || keys.has('BackColor')) dirty = true;
      if (keys === null || keys.has('GameFrame')) arrive(c.props.GameFrame);
    },
    destroy() {
      for (const im of images) if (im) im.onload = null;
      input?.dispose(); input = null;
      if (raf) (c.el.ownerDocument.defaultView ?? window).cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}
