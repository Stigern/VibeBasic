// Run-time side of GameView, VibeBasic's own 2D game control (not a VB6 control). It is made for programs a small local model writes:
// pixels everywhere (no twips, no ScaleMode), sprites that the control keeps and draws (no Cls / redraw), polled keys, built-in
// movement and collisions, and looks that need no picture file ("circle:16:red", an emoji, "sprite:alien" pixel art).
//
// The game runs here, in the run session: a fixed loop (FrameRate per second) raises Tick(DeltaTime), moves the sprites by their
// velocity, finds new overlaps (Collision), and sends the frame to the window (model/game.ts). A tick whose Tick handler has not
// finished (a MsgBox, break mode) is skipped, as a Timer's is.

import type { VBObject } from '../../lang/host';
import { VBRuntimeError } from '../../lang/errors';
import { Empty, Nothing, VBArray, VBRef, coerce, isObject, toBool, toNumber, toStr, type VBValue } from '../../lang/values';
import { vbColorToCss } from '../../model/colors';
import { FLAG, KIND, encodeFrame, frameSceneKey, gameScreen, parseLook, textBox, type DrawOp, type FrameSprite } from '../../model/game';
import type { PictureRef, PropValue } from '../../model/types';
import { generateSprite, sheetDataUrl, sheetRgba, type SpriteSheet } from '../../sprite/generate';
import type { SpriteAnim } from '../../sprite/presets';
import { SpriteError } from '../../sprite/recipe';
import { lookName, unknownSpriteText } from '../../sprite/library';
import { encodePng } from '../../sprite/png';
import { PictureObject } from './appObjects';
import { userAction, type RichControl, type RichHost } from './richControl';

export interface GameHost extends RichHost {
  /** A picture file of the program (relative to App.Path) as a Picture object (LoadPicture). */
  loadPicture(path: string): Promise<VBValue>;
  resolveAsset(ref: PictureRef): string | null;
  /** The look of the project's sprite `name` ("@name" as a look; sprite/library.ts), or undefined. */
  spriteLook?(name: string): string | undefined;
  /** The size of a picture (px); null when it cannot be decoded here. */
  imageSize(url: string): Promise<[number, number] | null>;
  /** Writes a file of the program (SaveSprite); without it SaveSprite gives error 75. */
  saveBytes?(path: string, bytes: Uint8Array): Promise<void>;
  /** The control's inside in px (the logical screen when ScreenWidth / ScreenHeight are 0). */
  sizePx(): { w: number; h: number };
  /** The clock (ms); a test passes its own. */
  now?(): number;
  /** Schedules the next tick; a test passes its own (and runs ticks by hand). */
  schedule?(fn: () => void, ms: number): () => void;
}

const lc = (s: string): string => s.toLowerCase();
const num = (v: VBValue): number => toNumber(v);
const opt = (args: VBValue[], i: number): VBValue | undefined => (args[i] === undefined || args[i] === Empty ? undefined : args[i]);
const r1 = (n: number): number => Math.round(n * 10) / 10;
const DEG = Math.PI / 180;
const COLOR_TEXT = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]+)$/i;

/** A colour argument: a VB colour (RGB(), vbRed, &HFF&) or a CSS colour name / #rrggbb. */
export function cssColor(v: VBValue | undefined, def: string): string {
  if (v === undefined) return def;
  if (typeof v === 'string' && COLOR_TEXT.test(v.trim())) return v.trim();
  const n = toNumber(v);
  return Number.isFinite(n) ? vbColorToCss(n) : def;
}

class Sprite {
  removed = false;
  x = 0; y = 0; vx = 0; vy = 0; ax = 0; ay = 0;
  /** An explicitly chosen motion direction, used when velocity is zero. */
  direction: number | null = null;
  angle = 0; spin = 0; scale = 1; alpha = 1;
  visible = true; flipX = false; flipY = false; fixed = false; layer = 0; seq = 0;
  /** Solid: other sprites cannot move into it (platforms, floors, walls). onGround: it rests on top of a solid sprite this tick. */
  solid = false; onGround = false;
  /** The size before Scale. */
  w = 32; h = 32;
  kind: number = KIND.rect;
  color = 'white'; text = ''; size = 32;
  image = -1; frame = 0; frameW = 0; frameH = 0; frames = 1;
  /** remove: the sprite goes away when a play-once animation ends (a generated explosion or spark). */
  anim: { list: number[]; fps: number; loop: boolean; t: number; remove?: boolean } | null = null;
  /** A generated sprite (a sprite recipe): drawn with sharp pixels, and its named animations ("walk"). */
  pixel = false;
  anims: Record<string, SpriteAnim> | null = null;
  target: { x: number; y: number; speed: number } | null = null;
  tag = '';
  value: VBValue = Empty;
  /** Properties the program made up (`s.Health = 3`). */
  extra = new Map<string, VBValue>();
  readonly obj: SpriteObject;
  constructor(readonly id: number, public name: string, readonly game: GameControl) { this.obj = new SpriteObject(this); }
  get dw(): number { return this.w * this.scale; }
  get dh(): number { return this.h * this.scale; }
  /** Is a circle (collisions use the circle). */
  get round(): boolean { return this.kind === KIND.ellipse && Math.abs(this.w - this.h) < 0.5; }
  is(nameOrTag: string): boolean { const l = lc(nameOrTag); return lc(this.name) === l || (this.tag !== '' && lc(this.tag) === l); }
  fitText(): void {
    if (this.kind !== KIND.text) return;
    [this.w, this.h] = textBox(this.text, this.size);
  }
}

/** A sprite that runs into a Solid one this little higher than its feet steps up onto it (px). */
const SOLID_STEP_PX = 8;

interface SolidHit { wall: Sprite; at: number; axis: 'x' | 'y'; edge: number; top: number }

/** First entry into a solid's box expanded by the moving sprite's half size. Starting overlaps use penetration recovery. */
function sweptSolid(s: Sprite, wall: Sprite, x: number, y: number, dx: number, dy: number): SolidHit | null {
  const hw = (s.dw + wall.dw) / 2, hh = (s.dh + wall.dh) / 2;
  const left = wall.x - hw, right = wall.x + hw, top = wall.y - hh, bottom = wall.y + hh;
  if (!(left < right && top < bottom)) return null;
  if ((dx === 0 && !(x > left && x < right)) || (dy === 0 && !(y > top && y < bottom))) return null;
  const edgeX = dx > 0 ? left : right, edgeY = dy > 0 ? top : bottom;
  const enterX = dx === 0 ? -Infinity : (edgeX - x) / dx, enterY = dy === 0 ? -Infinity : (edgeY - y) / dy;
  const exitX = dx === 0 ? Infinity : ((dx > 0 ? right : left) - x) / dx;
  const exitY = dy === 0 ? Infinity : ((dy > 0 ? bottom : top) - y) / dy;
  const at = Math.max(enterX, enterY);
  if (!(at >= 0 && at < 1 && at < Math.min(exitX, exitY))) return null;
  return enterX > enterY ? { wall, at, axis: 'x', edge: edgeX, top } : { wall, at, axis: 'y', edge: edgeY, top };
}

export const SPRITE_PROPS = new Set(['name', 'tag', 'value', 'x', 'y', 'vx', 'vy', 'ax', 'ay', 'speed', 'direction', 'angle', 'spin', 'scale', 'alpha', 'visible',
  'flipx', 'flipy', 'fixed', 'layer', 'width', 'height', 'left', 'top', 'right', 'bottom', 'color', 'text', 'size', 'frame', 'framecount', 'removed', 'moving',
  'solid', 'onground']);
export const SPRITE_METHODS = new Set(['remove', 'moveto', 'stop', 'pointto', 'animate', 'distanceto', 'angleto', 'overlaps', 'touching', 'setframes', 'bringtofront', 'sendtoback']);

/** The Sprite object a program holds (`Set p = Game1.AddSprite(...)`). Its default member is Name, so `If A = "rock"` works. */
export class SpriteObject implements VBObject {
  readonly vbTypeName = 'Sprite';
  readonly defaultMember = 'Name';
  /** `s.Health = 3` adds a property of the program's own. */
  readonly expando = true;
  constructor(readonly s: Sprite) {}

  hasMember(name: string): boolean { const l = lc(name); return SPRITE_PROPS.has(l) || SPRITE_METHODS.has(l) || this.s.extra.has(l); }

  getMember(name: string, args: VBValue[]): VBValue {
    const l = lc(name);
    if (SPRITE_METHODS.has(l)) return this.callMethod(name, args) as VBValue;
    if (args.length) throw new VBRuntimeError(450);
    const s = this.s;
    switch (l) {
      case 'name': return s.name;
      case 'tag': return s.tag;
      case 'value': return s.value;
      case 'x': return s.x;
      case 'y': return s.y;
      case 'vx': return s.vx;
      case 'vy': return s.vy;
      case 'ax': return s.ax;
      case 'ay': return s.ay;
      case 'speed': return Math.hypot(s.vx, s.vy);
      case 'direction': return s.vx === 0 && s.vy === 0 ? s.direction ?? s.angle : norm(Math.atan2(s.vy, s.vx) / DEG);
      case 'angle': return s.angle;
      case 'spin': return s.spin;
      case 'scale': return s.scale;
      case 'alpha': return s.alpha;
      case 'visible': return s.visible;
      case 'flipx': return s.flipX;
      case 'flipy': return s.flipY;
      case 'fixed': return s.fixed;
      case 'layer': return s.layer;
      case 'width': return s.dw;
      case 'height': return s.dh;
      case 'left': return s.x - s.dw / 2;
      case 'top': return s.y - s.dh / 2;
      case 'right': return s.x + s.dw / 2;
      case 'bottom': return s.y + s.dh / 2;
      case 'color': return s.color;
      case 'text': return s.text;
      case 'size': return s.size;
      case 'frame': return s.frame;
      case 'framecount': return s.frames;
      case 'removed': return s.removed;
      case 'moving': return s.target !== null;
      case 'solid': return s.solid;
      case 'onground': return s.onGround;
    }
    if (s.extra.has(l)) return s.extra.get(l)!;
    throw new VBRuntimeError(438, `Sprite has no property ${name} (set it first, e.g. s.${name} = 0)`);
  }

  setMember(name: string, args: VBValue[], value: VBValue): void {
    if (args.length) throw new VBRuntimeError(450);
    const s = this.s, n = (): number => num(value);
    switch (lc(name)) {
      case 'name': s.name = toStr(value); return;
      case 'tag': s.tag = toStr(value); return;
      case 'value': s.value = value; return;
      case 'x': s.x = n(); return;
      case 'y': s.y = n(); return;
      case 'vx': s.vx = n(); return;
      case 'vy': s.vy = n(); return;
      case 'ax': s.ax = n(); return;
      case 'ay': s.ay = n(); return;
      case 'speed': {
        const d = (this.getMember('Direction', []) as number) * DEG, v = n();
        s.vx = Math.cos(d) * v; s.vy = Math.sin(d) * v; return;
      }
      case 'direction': {
        s.direction = norm(n());
        const v = Math.hypot(s.vx, s.vy), d = s.direction * DEG;
        s.vx = Math.cos(d) * v; s.vy = Math.sin(d) * v; return;
      }
      case 'angle': s.angle = n(); return;
      case 'spin': s.spin = n(); return;
      case 'scale': s.scale = n(); return;
      case 'alpha': s.alpha = Math.max(0, Math.min(1, n())); return;
      case 'visible': s.visible = toBool(value); return;
      case 'flipx': s.flipX = toBool(value); return;
      case 'flipy': s.flipY = toBool(value); return;
      case 'fixed': s.fixed = toBool(value); return;
      case 'layer': s.layer = n(); return;
      case 'width': s.w = Math.max(0, n()) / (s.scale || 1); return;
      case 'height': s.h = Math.max(0, n()) / (s.scale || 1); return;
      case 'left': s.x = n() + s.dw / 2; return;
      case 'top': s.y = n() + s.dh / 2; return;
      case 'right': s.x = n() - s.dw / 2; return;
      case 'bottom': s.y = n() - s.dh / 2; return;
      case 'color': s.color = cssColor(value, s.color); return;
      case 'text': s.text = toStr(value); s.fitText(); return;
      case 'size': s.size = Math.max(1, n()); s.fitText(); return;
      case 'frame': s.frame = Math.max(0, Math.floor(n())); s.anim = null; return;
      case 'solid': s.solid = toBool(value); return;
      case 'framecount': case 'removed': case 'moving': case 'onground': throw new VBRuntimeError(383);
    }
    s.extra.set(lc(name), value);   // a property of the program's own (Health, Ammo ...)
  }

  callMethod(name: string, args: VBValue[]): VBValue | Promise<VBValue> {
    const s = this.s, g = s.game;
    switch (lc(name)) {
      case 'remove': g.removeSprite(s); return Empty;
      case 'moveto': {
        const x = num(args[0] ?? 0), y = num(args[1] ?? 0), speed = opt(args, 2) !== undefined ? num(args[2]) : 200;
        s.target = { x, y, speed: Math.max(1, speed) };
        return Empty;
      }
      case 'stop': s.vx = 0; s.vy = 0; s.target = null; return Empty;
      case 'pointto': { const [x, y] = g.pointArg(args, 0); s.angle = norm(Math.atan2(y - s.y, x - s.x) / DEG); return Empty; }
      case 'angleto': { const [x, y] = g.pointArg(args, 0); return norm(Math.atan2(y - s.y, x - s.x) / DEG); }
      case 'distanceto': { const [x, y] = g.pointArg(args, 0); return Math.hypot(x - s.x, y - s.y); }
      case 'overlaps': {
        const o = g.spriteArg(args[0]);
        return o !== null && o !== s && overlap(s, o);
      }
      case 'touching': {
        const hit = g.touching(s, toStr(args[0] ?? ''));
        return hit ? hit.obj : Nothing;
      }
      case 'setframes': {   // a sprite sheet: frames of FrameWidth x FrameHeight, left to right, top to bottom
        s.frameW = Math.max(1, num(args[0] ?? 0)); s.frameH = Math.max(1, num(opt(args, 1) ?? s.frameW));
        return g.fitFrames(s).then(() => Empty);
      }
      case 'animate': {
        const text = toStr(args[0] ?? '').trim();
        const named = /^[a-z]/i.test(text) ? s.anims?.[lc(text)] : undefined;
        if (/^[a-z]/i.test(text) && !named) {
          const have = Object.keys(s.anims ?? {});
          throw new VBRuntimeError(5, have.length
            ? `Invalid procedure call or argument: this sprite has no animation "${text}"; it has ${have.map(a => `"${a}"`).join(', ')}`
            : `Invalid procedure call or argument: "${text}" is not an animation of this sprite; Animate needs frames such as "0-3" or "0,1,2,1"`);
        }
        const list = named ? named.frames.slice() : frameList(text, s.frames);
        if (!list.length) throw new VBRuntimeError(5, 'Animate needs frames such as "0-3" or "0,1,2,1"');
        const fps = opt(args, 1) !== undefined ? num(args[1]) : named?.fps ?? 8;
        const loop = opt(args, 2) !== undefined ? toBool(args[2]) : named?.loop ?? true;
        const same = s.anim && s.anim.list.join() === list.join() && s.anim.fps === fps && s.anim.loop === loop;
        if (!same) { s.anim = { list, fps, loop, t: 0 }; s.frame = list[0]; }   // the same animation every tick keeps playing
        else s.anim!.remove = false;   // the program's own Animate: the sprite stays when it ends
        return Empty;
      }
      case 'bringtofront': s.seq = g.nextSeq(); return Empty;
      case 'sendtoback': s.seq = -g.nextSeq(); return Empty;
    }
    throw new VBRuntimeError(438);
  }
}

/** Generated sprite sheets by recipe, shared by every GameView of the run (most recently used last). */
const SPRITE_CACHE_MAX = 128;
const spriteCache = new Map<string, { sheet: SpriteSheet; url: string }>();

/** The sheet and picture of a sprite recipe; a VB error 5 that names the problem when it is wrong. */
export function spriteOf(recipe: string): { sheet: SpriteSheet; url: string } {
  const key = recipe.trim();
  const hit = spriteCache.get(key);
  if (hit) { spriteCache.delete(key); spriteCache.set(key, hit); return hit; }
  let sheet: SpriteSheet;
  try { sheet = generateSprite(key); } catch (e) {
    if (e instanceof SpriteError) throw new VBRuntimeError(5, `Invalid procedure call or argument: ${e.message}`);
    throw e;
  }
  const made = { sheet, url: sheetDataUrl(sheet) };
  spriteCache.set(key, made);
  if (spriteCache.size > SPRITE_CACHE_MAX) spriteCache.delete(spriteCache.keys().next().value!);
  return made;
}

const clampScale = (n: number): number => Math.max(1, Math.min(16, Math.round(n) || 1));

/** An angle in 0 <= a < 360. */
const norm = (a: number): number => ((a % 360) + 360) % 360;

/** "0-3", "0,1,2,1", "2" -> frame numbers (below `count` when it is known). */
export function frameList(s: string, count: number): number[] {
  const out: number[] = [];
  for (const part of s.split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!m) return [];
    const a = Number(m[1]), b = m[2] !== undefined ? Number(m[2]) : a;
    for (let i = a; a <= b ? i <= b : i >= b; i += a <= b ? 1 : -1) out.push(i);
  }
  return count > 1 ? out.map(f => f % count) : out;
}

/** Do two sprites overlap (circles as circles, everything else as its box, rotation ignored)? */
function overlap(a: Sprite, b: Sprite): boolean {
  if (a.round && b.round) return Math.hypot(a.x - b.x, a.y - b.y) < (a.dw + b.dw) / 2;
  if (a.round || b.round) {
    const c = a.round ? a : b, r = a.round ? b : a;
    const nx = Math.max(r.x - r.dw / 2, Math.min(c.x, r.x + r.dw / 2)), ny = Math.max(r.y - r.dh / 2, Math.min(c.y, r.y + r.dh / 2));
    return Math.hypot(c.x - nx, c.y - ny) < c.dw / 2;
  }
  return Math.abs(a.x - b.x) * 2 < a.dw + b.dw && Math.abs(a.y - b.y) * 2 < a.dh + b.dh;
}

/** Collision bounds use the actual radius for both axes of a round sprite. */
function collisionBounds(s: Sprite, order: number) {
  const w = s.dw, h = s.round ? w : s.dh;
  const left = s.x - w / 2, right = s.x + w / 2, top = s.y - h / 2, bottom = s.y + h / 2;
  const valid = w >= 0 && h >= 0 && Math.max(w, h) <= Number.MAX_VALUE / 2 &&
    Number.isFinite(left) && Number.isFinite(right) && Number.isFinite(top) && Number.isFinite(bottom);
  return { order, left, right, top, bottom, valid };
}

type CollisionBounds = ReturnType<typeof collisionBounds>;

export function collisionProjection<Start extends string, End extends string, B extends Record<Start | End, number>>(
  bounds: readonly B[], start: Start, end: End,
) {
  const list = bounds.slice().sort((a, b) => a[start] - b[start]);
  const ends = list.map(b => b[end]).sort((a, b) => a - b);
  let ended = 0, pairs = 0;
  for (let i = 0; i < list.length; i++) {
    // Each earlier interval that has yet to end will be examined by this sweep.
    while (ended < i && ends[ended] < list[i][start]) ended++;
    pairs += i - ended;
  }
  return { list, start, end, pairs };
}

/** Choose the axis that will visit the fewest pairs, even when sprites are clustered. */
export function collisionSweep(bounds: readonly CollisionBounds[]) {
  const horizontal = collisionProjection(bounds, 'left', 'right');
  if (horizontal.pairs === 0) return horizontal;
  const vertical = collisionProjection(bounds, 'top', 'bottom');
  return vertical.pairs < horizontal.pairs ? vertical : horizontal;
}

interface KeyEdges {
  pressed: Set<number>;
  released: Set<number>;
}

export class GameControl implements RichControl {
  private sprites: Sprite[] = [];
  private ids = 0;
  private seqs = 0;
  private images: string[] = [];
  private imageSizes: [number, number][] = [];
  private imageIds = new Map<string, Promise<number>>();
  /** Generated sprite sheets already in GameImages, by data URL. */
  private spriteImages = new Map<string, number>();
  private draw: DrawOp[] = [];
  private keys = new Set<number>();
  private keyEdges: KeyEdges = { pressed: new Set(), released: new Set() };
  private tickEdges: KeyEdges | null = null;
  private mouse = { x: 0, y: 0, buttons: 0 };
  /** Pairs that overlapped after the last tick, keyed by their IDs in sprite list order. */
  private touchingPairs = new Set<string>();
  private cancelTick: (() => void) | null = null;
  private running = false;
  private busy = false;
  private last = 0;
  private started = 0;
  private ticks = 0;
  /** Frames sent (the window ignores a frame number it has seen). */
  private frames = 0;
  /** While stopped: what the program changes is still shown, a few times a second (the last frame sent, to send only changes). */
  private idle: ReturnType<typeof setInterval> | null = null;
  private lastSent = '';
  private fps = 0;
  private fpsWindow: number[] = [];
  private follow: Sprite | null = null;
  private camX = 0;
  private camY = 0;
  private zoom = 1;
  private disposed = false;

  constructor(private h: GameHost) {}

  private now(): number { return this.h.now?.() ?? performance.now(); }
  private get p(): Record<string, PropValue> { return this.h.props; }
  nextSeq(): number { return ++this.seqs; }

  /** The logical screen (the program's coordinates). */
  screen(): [number, number] {
    const { w, h } = this.h.sizePx();
    return gameScreen(Number(this.p.ScreenWidth), Number(this.p.ScreenHeight), w, h);
  }

  // --- the loop ---------------------------------------------------------------------------------------------------------

  async formLoaded(): Promise<void> {
    if (this.disposed) return;
    if (this.p.Running !== false) this.start();
    else {
      this.stop();
      this.emitIfChanged();
    }
  }

  start(): void {
    if (this.running || this.disposed) return;
    this.stopIdle();
    this.setRunning(true);
    this.last = this.now();
    if (!this.started) this.started = this.last;
    this.plan();
  }

  stop(): void {
    this.setRunning(false);
    this.cancelTick?.();
    this.cancelTick = null;
    if (!this.disposed && !this.idle && !this.h.schedule) this.idle = setInterval(() => this.emitIfChanged(), 100);
  }

  private setRunning(running: boolean): void {
    this.running = running;
    if (this.p.Running === running) return;
    this.p.Running = running;
    if (!this.disposed) this.h.send({ Running: running });
  }

  private stopIdle(): void { if (this.idle) { clearInterval(this.idle); this.idle = null; } }

  /** Stopped: sends the scene when the program changed it (a "Game over" drawn after Stop). Exported for tests. */
  emitIfChanged(): void {
    const f = this.frame(false, this.frames + 1);
    const scene = frameSceneKey(f) ?? f;
    if (scene !== this.lastSent) this.emit(f, scene);
  }

  private interval(): number { return 1000 / Math.max(1, Math.min(240, Number(this.p.FrameRate) || 60)); }

  private plan(): void {
    if (!this.running) return;
    const ms = this.interval();
    const schedule = this.h.schedule ?? ((fn, t) => { const id = setTimeout(fn, t); return () => clearTimeout(id); });
    const wait = Math.max(0, this.last + ms - this.now());
    this.cancelTick = schedule(() => { void this.tick(); }, wait);
  }

  /** One tick: Tick(DeltaTime), then movement, animation, collisions, the camera and the frame. Exported for tests. */
  async tick(): Promise<void> {
    if (!this.running || this.disposed) return;
    const now = this.now();
    if (this.busy) { this.plan(); return; }   // the last Tick has not finished: skip this one
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.busy = true;
    try {
      this.ticks++;
      this.fpsWindow.push(now);
      while (this.fpsWindow.length && this.fpsWindow[0] < now - 1000) this.fpsWindow.shift();
      this.fps = this.fpsWindow.length;
      this.draw = [];
      this.tickEdges = this.keyEdges;
      this.keyEdges = { pressed: new Set(), released: new Set() };
      await this.h.raise('Tick', [new VBRef(dt)]);
      this.tickEdges = null;
      const arrived = this.step(dt);
      for (const s of arrived) if (!s.removed) await this.h.raise('Arrived', [new VBRef(s.obj)]);
      await this.collide();
      this.camera();
      this.emit();
    } finally {
      this.tickEdges = null;
      this.busy = false;
      this.plan();
    }
  }

  /** Moves every sprite by dt seconds; returns the sprites that reached their MoveTo target. */
  step(dt: number): Sprite[] {
    const candidates: Sprite[] = [], done: Sprite[] = [];
    const walls = this.sprites.filter(s => s.solid && s.visible && !s.fixed);
    const origins = new Map<Sprite, [number, number]>();
    for (const s of this.sprites) {
      const { x, y } = s;
      if (s.target) {
        const dx = s.target.x - s.x, dy = s.target.y - s.y, d = Math.hypot(dx, dy), go = s.target.speed * dt;
        if (d <= go || d === 0) { s.x = s.target.x; s.y = s.target.y; s.vx = 0; s.vy = 0; candidates.push(s); }
        else { s.vx = dx / d * s.target.speed; s.vy = dy / d * s.target.speed; s.x += s.vx * dt; s.y += s.vy * dt; }
      } else {
        s.vx += s.ax * dt; s.vy += s.ay * dt;
        s.x += s.vx * dt; s.y += s.vy * dt;
      }
      if (walls.length && !s.solid && s.visible && !s.fixed && (s.x !== x || s.y !== y)) origins.set(s, [x, y]);
      if (s.spin) s.angle = norm(s.angle + s.spin * dt);
      if (s.anim) {
        const a = s.anim;
        a.t += dt;
        const i = Math.floor(a.t * a.fps);
        s.frame = a.loop ? a.list[i % a.list.length] : a.list[Math.min(i, a.list.length - 1)];
        if (a.remove && !a.loop && i >= a.list.length) done.push(s);
      }
    }
    for (const s of done) this.removeSprite(s);
    this.blocked = this.solids(walls.filter(w => !w.removed), origins);
    return candidates.filter(s => {
      if (s.removed || s.x !== s.target!.x || s.y !== s.target!.y) return false;
      s.target = null;
      return true;
    });
  }

  /** Sprites a Solid one pushed out this step (the solid one and the other): they touch, so Collision counts them. */
  private blocked: [Sprite, Sprite][] = [];

  /** Stop at the earliest face crossed by the movement, then test the remainder along that face. */
  private sweepSolids(s: Sprite, [x, y]: [number, number], walls: Sprite[], pairs: [Sprite, Sprite][]): void {
    // Each face hit stops one axis or steps onto a new obstacle. Bound the work even for degenerate geometry.
    for (let sweeps = 0; sweeps < walls.length + 2; sweeps++) {
      const dx = s.x - x, dy = s.y - y;
      if ((dx === 0 && dy === 0) || !Number.isFinite(dx) || !Number.isFinite(dy)) break;
      let first: SolidHit | null = null;
      for (const wall of walls) {
        const hit = sweptSolid(s, wall, x, y, dx, dy);
        if (hit && (first === null || hit.at < first.at)) first = hit;
      }
      if (!first) break;
      const { wall, at, axis, edge, top } = first;
      x += dx * at;
      y += dy * at;
      if (axis === 'y') {
        y = s.y = edge;
        s.vy = 0;
      } else if (y < wall.y && y - top <= SOLID_STEP_PX) {
        x = edge;
        y = top;
        s.y = Math.min(s.y, top);
        if (s.vy > 0) s.vy = 0;
      } else {
        x = s.x = edge;
        s.vx = 0;
      }
      pairs.push(wall.id < s.id ? [wall, s] : [s, wall]);
    }
  }

  /**
   * Stops sprites at solid boxes crossed during movement and resolves overlaps already present at the start. The y axis points
   * down, so "up" is a smaller Y. Fixed sprites (screen positions) neither block nor are blocked.
   */
  private solids(walls: Sprite[], origins: ReadonlyMap<Sprite, [number, number]>): [Sprite, Sprite][] {
    for (const s of this.sprites) s.onGround = false;
    if (!walls.length) return [];
    const pairs: [Sprite, Sprite][] = [];
    for (const s of this.sprites) {
      if (s.solid || !s.visible || s.fixed || s.removed) continue;
      const origin = origins.get(s);
      if (origin) this.sweepSolids(s, origin, walls, pairs);
      for (const w of walls) {
        const px = (s.dw + w.dw) / 2 - Math.abs(s.x - w.x), py = (s.dh + w.dh) / 2 - Math.abs(s.y - w.y);
        if (px > 0 && py <= 0 && py > -1 && s.y < w.y) s.onGround = true;   // standing on it
        if (px <= 0 || py <= 0) continue;
        const above = s.y <= w.y;
        if ((above && py <= Math.max(SOLID_STEP_PX, px)) || py <= px) {
          const dir = above ? -1 : 1;
          s.y += dir * py;
          if (dir * s.vy < 0) s.vy = 0;
          if (above) s.onGround = true;
        } else {
          const dir = s.x > w.x || (s.x === w.x && s.vx < 0) ? 1 : -1;
          s.x += dir * px;
          if (dir * s.vx < 0) s.vx = 0;
        }
        pairs.push(w.id < s.id ? [w, s] : [s, w]);
      }
    }
    return pairs;
  }

  /** Raises Collision(A, B) once for every pair that started to overlap (A the older sprite). */
  private async collide(): Promise<void> {
    const live = this.sprites.filter(s => s.visible && !s.fixed);
    const now = new Set<string>();
    const fresh: [number, number][] = [];
    const check = (i: number, j: number): void => {
      const a = live[i], b = live[j];
      if (!overlap(a, b)) return;
      const key = `${a.id}:${b.id}`;
      now.add(key);
      if (!this.touchingPairs.has(key)) fresh.push([i, j]);
    };
    const bounds = live.map(collisionBounds);
    const { list: spatial, start, end } = collisionSweep(bounds.filter(b => b.valid));
    const crossStart = start === 'top' ? 'left' : 'top', crossEnd = start === 'top' ? 'right' : 'bottom';
    for (let i = 0; i < spatial.length; i++) {
      const a = spatial[i];
      for (let j = i + 1; j < spatial.length; j++) {
        const b = spatial[j];
        if (b[start] > a[end]) break;
        if (b[crossStart] > a[crossEnd] || a[crossStart] > b[crossEnd]) continue;
        check(Math.min(a.order, b.order), Math.max(a.order, b.order));
      }
    }
    // Sizes or coordinates outside the range of the sweep still use the original overlap test.
    for (const a of bounds) {
      if (a.valid) continue;
      for (const b of bounds) {
        if (b.valid || b.order > a.order) check(Math.min(a.order, b.order), Math.max(a.order, b.order));
      }
    }
    for (const [a, b] of this.blocked) {   // pushed apart by a Solid sprite: they touch
      const ai = live.indexOf(a), bi = live.indexOf(b);
      if (ai < 0 || bi < 0) continue;
      const [lo, hi] = ai < bi ? [ai, bi] : [bi, ai];
      const key = `${live[lo].id}:${live[hi].id}`;
      if (now.has(key)) continue;
      now.add(key);
      if (!this.touchingPairs.has(key)) fresh.push([lo, hi]);
    }
    this.blocked = [];
    this.touchingPairs = now;
    // Report new pairs in the same order as visiting the sprite list from front to back.
    fresh.sort(([ai, aj], [bi, bj]) => ai - bi || aj - bj);
    for (const [i, j] of fresh) {
      const a = live[i], b = live[j];
      if (!a.removed && !b.removed) await this.h.raise('Collision', [new VBRef(a.obj), new VBRef(b.obj)]);
    }
  }

  private camera(): void {
    const [sw, sh] = this.screen();
    const vw = sw / this.zoom, vh = sh / this.zoom;
    if (this.follow) {
      if (this.follow.removed) this.follow = null;
      else { this.camX = this.follow.x - vw / 2; this.camY = this.follow.y - vh / 2; }
    }
    const ww = Number(this.p.WorldWidth) || 0, wh = Number(this.p.WorldHeight) || 0;
    if (ww > 0) this.camX = ww <= vw ? (ww - vw) / 2 : Math.max(0, Math.min(ww - vw, this.camX));
    if (wh > 0) this.camY = wh <= vh ? (wh - vh) / 2 : Math.max(0, Math.min(wh - vh, this.camY));
  }

  /** The frame as the window gets it. */
  frame(forCompare = false, sequence = this.frames): string {
    const list = this.sprites.filter(s => s.visible && s.alpha > 0).sort((a, b) => a.layer - b.layer || a.seq - b.seq);
    const s: FrameSprite[] = list.map(sp => {
      const flags = (sp.flipX ? FLAG.flipX : 0) | (sp.flipY ? FLAG.flipY : 0) | (sp.fixed ? FLAG.fixed : 0) | (sp.pixel ? FLAG.pixel : 0);
      const extra: FrameSprite[10] = sp.kind === KIND.text ? sp.text : sp.kind === KIND.image ? [sp.image, sp.frame % Math.max(1, sp.frames), sp.frameW, sp.frameH] : 0;
      return [sp.id, sp.kind, r1(sp.x), r1(sp.y), r1(sp.dw), r1(sp.dh), r1(sp.angle), sp.alpha, flags, sp.color, extra];
    });
    return encodeFrame({
      t: forCompare ? 0 : Math.round(this.now()), n: forCompare ? 0 : sequence,
      cam: [r1(this.camX), r1(this.camY), this.zoom], scr: this.screen(), s, d: this.draw,
    });
  }

  private emit(f = this.frame(false, this.frames + 1), scene = frameSceneKey(f) ?? f): void {
    this.frames++;
    this.lastSent = scene;
    this.p.GameFrame = f;
    this.h.send({ GameFrame: f });
  }

  // --- sprites ----------------------------------------------------------------------------------------------------------

  /** A sprite argument: a Sprite object, or a name / tag (the first such sprite). */
  spriteArg(v: VBValue | undefined): Sprite | null {
    if (v === undefined || v === Empty) return null;
    if (v instanceof SpriteObject) return v.s.removed ? null : v.s;
    if (isObject(v)) return null;
    const name = toStr(v);
    return this.sprites.find(s => s.is(name)) ?? null;
  }

  /** A point given as (X, Y) or as a sprite (its centre). */
  pointArg(args: VBValue[], i: number): [number, number] {
    const a = args[i];
    if (a instanceof SpriteObject || (typeof a === 'string' && opt(args, i + 1) === undefined)) {
      const s = this.spriteArg(a);
      if (!s) throw new VBRuntimeError(91);
      return [s.x, s.y];
    }
    return [num(a ?? 0), num(args[i + 1] ?? 0)];
  }

  private matching(nameOrTag: VBValue | undefined): Sprite[] {
    if (nameOrTag === undefined || nameOrTag === Empty || toStr(nameOrTag) === '') return this.sprites.slice();
    const n = toStr(nameOrTag);
    return this.sprites.filter(s => s.is(n));
  }

  touching(s: Sprite, nameOrTag: string): Sprite | null {
    for (const o of this.sprites) if (o !== s && o.visible && (nameOrTag === '' || o.is(nameOrTag)) && overlap(s, o)) return o;
    return null;
  }

  removeSprite(s: Sprite): void {
    if (s.removed) return;
    s.removed = true;
    this.sprites = this.sprites.filter(x => x !== s);
    if (this.follow === s) this.follow = null;
  }

  private async addSprite(args: VBValue[]): Promise<VBValue> {
    let name = toStr(args[0] ?? '');
    if (name === '') name = `Sprite${this.ids + 1}`;
    const s = new Sprite(++this.ids, name, this);
    s.seq = this.nextSeq();
    const look = opt(args, 1);
    if (look !== undefined && isObject(look)) {
      const ref = (look as { pictureRef?: PictureRef | null }).pictureRef;
      if (!ref) throw new VBRuntimeError(481);
      await this.useImage(s, this.h.resolveAsset(ref));
    } else {
      const l = parseLook(look === undefined ? 'box:32:white' : this.named(toStr(look)));
      s.kind = l.kind; s.w = l.w; s.h = l.h; s.color = l.color; s.text = l.text; s.size = l.size || 32;
      if (l.recipe) this.useSprite(s, l.recipe);
      else if (l.file) {
        const pic = await this.h.loadPicture(l.file);
        const ref = (pic as { pictureRef?: PictureRef | null }).pictureRef;
        await this.useImage(s, ref ? this.h.resolveAsset(ref) : null);
      }
      s.fitText();
    }
    if (opt(args, 2) !== undefined) s.x = num(args[2]);
    else { const [sw] = this.screen(); s.x = this.camX + sw / this.zoom / 2; }
    if (opt(args, 3) !== undefined) s.y = num(args[3]);
    else { const [, sh] = this.screen(); s.y = this.camY + sh / this.zoom / 2; }
    this.sprites.push(s);
    return s.obj;
  }

  /** A new picture for the window: its number in GameImages. */
  private addImage(url: string, size: [number, number]): number {
    const i = this.images.push(url) - 1;
    this.imageSizes[i] = size;
    this.p.GameImages = this.images.slice();
    this.h.send({ GameImages: this.images.slice() });
    return i;
  }

  /** A look that names a project sprite ("@player") as the look it has; error 5 when the project has none by that name. */
  private named(look: string): string {
    const name = lookName(look);
    if (name === null) return look;
    const found = this.h.spriteLook?.(name);
    if (found === undefined) throw new VBRuntimeError(5, `Invalid procedure call or argument: ${unknownSpriteText(name)}`);
    return found;
  }

  /** A sprite made from a sprite recipe: the generated sheet (one picture per recipe), its frames, and its own animation started. */
  private useSprite(s: Sprite, recipe: string): void {
    const { sheet, url } = spriteOf(recipe);
    let i = this.spriteImages.get(url);
    if (i === undefined) { i = this.addImage(url, [sheet.w * sheet.frames, sheet.h]); this.spriteImages.set(url, i); }
    s.kind = KIND.image; s.image = i; s.pixel = true;
    s.frameW = sheet.w; s.frameH = sheet.h; s.frames = sheet.frames;
    s.w = sheet.w * sheet.size; s.h = sheet.h * sheet.size;
    s.anims = sheet.anims;
    const idle = sheet.idle ? sheet.anims[sheet.idle] : null;
    s.anim = idle ? { list: idle.frames.slice(), fps: idle.fps, loop: idle.loop, t: 0, remove: !idle.loop } : null;   // an effect that plays once removes itself
    s.frame = idle ? idle.frames[0] : 0;
  }

  private async useImage(s: Sprite, url: string | null): Promise<void> {
    if (!url) throw new VBRuntimeError(481);
    let image = this.imageIds.get(url);
    if (!image) {
      image = this.h.imageSize(url).then(size => this.addImage(url, size ?? [32, 32]), error => {
        this.imageIds.delete(url);
        throw error;
      });
      this.imageIds.set(url, image);
    }
    const i = await image;
    s.kind = KIND.image; s.image = i; s.pixel = false; s.anims = null;
    [s.w, s.h] = this.imageSizes[i];
    s.frameW = 0; s.frameH = 0; s.frames = 1;
  }

  async fitFrames(s: Sprite): Promise<void> {
    if (s.kind !== KIND.image) throw new VBRuntimeError(5, 'SetFrames needs a sprite made from a picture');
    const [iw, ih] = this.imageSizes[s.image] ?? [s.frameW, s.frameH];
    const cols = Math.max(1, Math.floor(iw / s.frameW)), rows = Math.max(1, Math.floor(ih / s.frameH));
    s.frames = cols * rows;
    s.w = s.frameW; s.h = s.frameH;
  }

  // --- the control's members --------------------------------------------------------------------------------------------

  get(name: string): VBValue | undefined {
    switch (name) {
      case 'MouseX': return this.camX + this.mouse.x / this.zoom;
      case 'MouseY': return this.camY + this.mouse.y / this.zoom;
      case 'MouseButton': return this.mouse.buttons;
      case 'CameraX': return this.camX;
      case 'CameraY': return this.camY;
      case 'Zoom': return this.zoom;
      case 'FPS': return this.fps;
      case 'Time': return this.started ? (this.now() - this.started) / 1000 : 0;
      case 'SpriteCount': return this.sprites.length;
      case 'Running': return this.running;
      case 'ScreenWidth': return this.screen()[0];
      case 'ScreenHeight': return this.screen()[1];
    }
    return undefined;
  }

  set(name: string, v: VBValue): boolean {
    switch (name) {
      case 'CameraX': this.camX = num(v); this.follow = null; return true;
      case 'CameraY': this.camY = num(v); this.follow = null; return true;
      case 'Zoom': this.zoom = Math.max(0.05, Math.min(20, num(v))); return true;
      case 'Running': if (toBool(v)) this.start(); else this.stop(); return true;
    }
    return false;
  }

  call(name: string, args: VBValue[]): VBValue | Promise<VBValue> | undefined {
    switch (name) {
      case 'addsprite': return this.addSprite(args);
      case 'sprite': { const s = this.spriteArg(args[0]); return s ? s.obj : Nothing; }
      case 'sprites': {
        const list = this.matching(opt(args, 0));
        const a = new VBArray('Variant', [[0, list.length - 1]]);
        list.forEach((s, i) => a.set([i], s.obj));
        return a;
      }
      case 'count': return this.matching(opt(args, 0)).length;
      case 'remove': {
        const v = args[0];
        if (v instanceof SpriteObject) this.removeSprite(v.s);
        else for (const s of this.matching(v)) this.removeSprite(s);
        return Empty;
      }
      case 'clear': for (const s of this.sprites.slice()) this.removeSprite(s); this.draw = []; return Empty;
      case 'touching': {
        const a = this.spriteArg(args[0]);
        const hit = a ? this.touching(a, toStr(opt(args, 1) ?? '')) : null;
        return hit ? hit.obj : Nothing;
      }
      case 'spriteat': {
        const x = num(args[0] ?? 0), y = num(args[1] ?? 0), f = opt(args, 2);
        const list = this.matching(f).filter(s => s.visible).sort((a, b) => b.layer - a.layer || b.seq - a.seq);
        const hit = list.find(s => Math.abs(s.x - x) * 2 <= s.dw && Math.abs(s.y - y) * 2 <= s.dh);
        return hit ? hit.obj : Nothing;
      }
      case 'nearest': {
        const x = num(args[1] ?? 0), y = num(args[2] ?? 0), max = opt(args, 3) !== undefined ? num(args[3]) : Infinity;
        let best: Sprite | null = null, bd = max;
        for (const s of this.matching(opt(args, 0))) { const d = Math.hypot(s.x - x, s.y - y); if (d <= bd) { bd = d; best = s; } }
        return best ? best.obj : Nothing;
      }
      case 'keydown': return this.keys.has(coerce(args[0] ?? 0, 'Long') as number);
      case 'keypressed': return (this.tickEdges ?? this.keyEdges).pressed.has(coerce(args[0] ?? 0, 'Long') as number);
      case 'keyreleased': return (this.tickEdges ?? this.keyEdges).released.has(coerce(args[0] ?? 0, 'Long') as number);
      case 'follow': {
        const v = opt(args, 0);
        this.follow = v === undefined || v === Nothing ? null : this.spriteArg(v);
        this.camera();
        return Empty;
      }
      case 'drawtext': {
        const sz = opt(args, 4) !== undefined ? num(args[4]) : 16;
        this.draw.push(['t', num(args[0] ?? 0), num(args[1] ?? 0), toStr(args[2] ?? ''), cssColor(opt(args, 3), 'white'), sz]);
        return Empty;
      }
      case 'drawline':
        this.draw.push(['l', num(args[0] ?? 0), num(args[1] ?? 0), num(args[2] ?? 0), num(args[3] ?? 0), cssColor(opt(args, 4), 'white'),
          opt(args, 5) !== undefined ? num(args[5]) : 1]);
        return Empty;
      case 'drawrect':
        this.draw.push(['r', num(args[0] ?? 0), num(args[1] ?? 0), num(args[2] ?? 0), num(args[3] ?? 0), cssColor(opt(args, 4), 'white'),
          opt(args, 5) !== undefined && toBool(args[5]) ? 1 : 0]);
        return Empty;
      case 'drawcircle':
        this.draw.push(['c', num(args[0] ?? 0), num(args[1] ?? 0), num(args[2] ?? 0), cssColor(opt(args, 3), 'white'),
          opt(args, 4) !== undefined && toBool(args[4]) ? 1 : 0]);
        return Empty;
      case 'distance': return Math.hypot(num(args[2] ?? 0) - num(args[0] ?? 0), num(args[3] ?? 0) - num(args[1] ?? 0));
      case 'savesprite': {   // the whole sheet (every frame, left to right) as a PNG, Scale times larger (the recipe's size)
        if (opt(args, 0) === undefined || opt(args, 1) === undefined) throw new VBRuntimeError(449);
        const { sheet } = spriteOf(toStr(args[0]));
        const { rgba, w, h } = sheetRgba(sheet, opt(args, 2) !== undefined ? clampScale(num(args[2])) : sheet.size);
        if (!this.h.saveBytes) throw new VBRuntimeError(75);
        return this.h.saveBytes(toStr(args[1]), encodePng(rgba, w, h)).then(() => Empty);
      }
      case 'loadsprite': {   // one frame as a Picture (for a PictureBox or an Image)
        if (opt(args, 0) === undefined) throw new VBRuntimeError(449);
        const { sheet } = spriteOf(toStr(args[0]));
        const frame = opt(args, 1) !== undefined ? num(args[1]) : 0;
        return new PictureObject({ asset: sheetDataUrl(sheet, opt(args, 2) !== undefined ? clampScale(num(args[2])) : sheet.size, frame) });
      }
      case 'start': this.start(); return Empty;
      case 'stop': this.stop(); return Empty;
    }
    return undefined;
  }

  /** Keys and the mouse, reported by the window (screen px of the logical screen). */
  applyState(props: Record<string, PropValue>): void {
    const a = userAction(props);
    if (!a) return;
    const shift = Number(a.shift) || 0;
    if (a.verb === 'key') {
      const code = Number(a.code);
      if (a.down) {
        if (!this.keys.has(code)) this.keyEdges.pressed.add(code);
        this.keys.add(code);
        void this.h.raise('KeyDown', [new VBRef(code), new VBRef(shift)]);
      } else {
        this.keys.delete(code);
        this.keyEdges.released.add(code);
        void this.h.raise('KeyUp', [new VBRef(code), new VBRef(shift)]);
      }
    } else if (a.verb === 'blur') {
      for (const k of this.keys) this.keyEdges.released.add(k);
      this.keys.clear();
      this.mouse.buttons = 0;
    } else if (a.verb === 'mouse') {
      this.mouse.x = Number(a.x) || 0; this.mouse.y = Number(a.y) || 0;
      const button = Number(a.button) || 0;
      if (a.kind === 'down') this.mouse.buttons |= button;
      if (a.kind === 'up') this.mouse.buttons &= ~button;
      const ev = a.kind === 'down' ? 'MouseDown' : a.kind === 'up' ? 'MouseUp' : 'MouseMove';
      const wx = this.camX + this.mouse.x / this.zoom, wy = this.camY + this.mouse.y / this.zoom;
      void this.h.raise(ev, [new VBRef(a.kind === 'move' ? this.mouse.buttons : button), new VBRef(shift), new VBRef(wx), new VBRef(wy)]);
      const click: unknown = a.click;
      if (a.kind === 'up' && click !== false) void this.h.raise('Click', []);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.stopIdle();
    this.sprites = [];
  }
}
