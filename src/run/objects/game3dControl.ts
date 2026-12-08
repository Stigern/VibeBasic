// Run-time side of Game3DView, VibeBasic's own 3D game control in the style of 1990s console games (not a VB6 control). It works
// like GameView (gameControl.ts), in three dimensions: objects that the control keeps and draws, polled keys, built-in movement and
// collisions, a camera that can follow an object, and shapes that need no model file ("cube:2:red", "sphere:1:yellow", "sprite:tree").
//
// The game runs here, in the run session: a fixed loop (FrameRate per second) raises Tick(DeltaTime), moves the objects by their
// velocity, finds new overlaps (Collision), places the camera and sends the frame to the window (model/game3d.ts), which draws it.
// A tick whose Tick handler has not finished (a MsgBox, break mode) is skipped, as a Timer's is.

import type { VBObject } from '../../lang/host';
import { VBRuntimeError } from '../../lang/errors';
import { Empty, Nothing, VBArray, VBRef, coerce, isObject, toBool, toNumber, toStr, type VBValue } from '../../lang/values';
import { frameSceneKey, gameScreen, type DrawOp } from '../../model/game';
import {
  BLEND_NAMES, DEG, ENV, FLAG3D, SHAPE, SHAPE_NAMES, apply3, encodeFrame3d, focal, parseShape, rgbOf, rotation, shapeProblem, viewRotation, transpose3,
  type FrameObject,
} from '../../model/game3d';
import { heightAt, heightmap, isTerrainLook, parseTerrain, type TerrainSpec } from '../../model/terrain3d';
import { isModelLook, isModelName, parseModel, parseModelParts, type Def } from '../../model/models3d';
import { isTextureName, makeTexture, TEXTURE_NAMES } from '../../model/textures3d';
import type { PictureRef, PropValue } from '../../model/types';
import { lookName, unknownSpriteText } from '../../sprite/library';
import { pngDataUrl } from '../../sprite/png';
import type { SpriteAnim } from '../../sprite/presets';
import { isSpriteLook } from '../../sprite/recipe';
import { collisionProjection, cssColor, frameList, spriteOf, type GameHost } from './gameControl';
import { userAction, type RichControl } from './richControl';

const lc = (s: string): string => s.toLowerCase();
const num = (v: VBValue): number => toNumber(v);
const opt = (args: VBValue[], i: number): VBValue | undefined => (args[i] === undefined || args[i] === Empty ? undefined : args[i]);
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
/** An angle in -180 < a <= 180 (the way a program compares headings). */
const norm = (a: number): number => { const x = ((a % 360) + 360) % 360; return x > 180 ? x - 360 : x; };
const hex = (rgb: number): string => '#' + rgb.toString(16).padStart(6, '0');
/** A colour argument (a VB colour, a CSS name, #rrggbb) as 0xRRGGBB. */
const rgbArg = (v: VBValue | undefined, def: number): number => (v === undefined ? def : rgbOf(cssColor(v, hex(def)), def));
const PICTURE_RE = /\.(png|gif|jpe?g|bmp|webp|svg)$/i;
/** Billboards from sprites: 16 picture pixels to a world unit. */
const PX_PER_UNIT = 16;

/** One object of the scene. */
class Thing {
  removed = false;
  x = 0; y = 0; z = 0; vx = 0; vy = 0; vz = 0; ax = 0; ay = 0; az = 0;
  yaw = 0; pitch = 0; roll = 0; spin = 0; scale = 1; alpha = 1;
  visible = true; glow = false; flipX = false;
  /** Blend (BLEND): how the object mixes with what is behind it. */
  blend = 0;
  /** The size before Scale (world units). */
  w = 1; h = 1; d = 1;
  kind: number = SHAPE.box;
  color = 0xffffff;
  /** The Texture property as the program wrote it, and the picture it gave (-1: none). */
  texture = ''; image = -1; tile = 0;
  frame = 0; frameW = 0; frameH = 0; frames = 1;
  anim: { list: number[]; fps: number; loop: boolean; t: number; remove?: boolean } | null = null;
  anims: Record<string, SpriteAnim> | null = null;
  target: { x: number; y: number; z: number; speed: number } | null = null;
  parent: Thing | null = null;
  /** A model's root ("model:soldier"): not drawn itself, its parts are. A model's part: hidden from Objects, Count, ObjectAt and the like. */
  group = false; inner = false;
  /** A model part's colour role: the main or second colour follows the root's Color. */
  role: 'main' | 'second' | 'fixed' = 'fixed';
  /** Solid: other objects cannot move into it (walls, floors, buildings). onGround: it rests on a solid object this tick. */
  solid = false; onGround = false;
  /** A terrain ("terrain:..."): what its heights are made from. Its Y is its lowest level, not its centre. */
  ground: TerrainSpec | null = null;
  tag = '';
  value: VBValue = Empty;
  extra = new Map<string, VBValue>();
  readonly obj: Object3D;
  constructor(readonly id: number, public name: string, readonly game: Game3DControl) { this.obj = new Object3D(this); }
  get dw(): number { return this.w * this.scale; }
  get dh(): number { return this.h * this.scale; }
  get dd(): number { return this.d * this.scale; }
  is(nameOrTag: string): boolean { const l = lc(nameOrTag); return lc(this.name) === l || (this.tag !== '' && lc(this.tag) === l); }
  /** The root of its Parent chain (itself without one). */
  root(): Thing { let t: Thing = this; for (let i = 0; i < 32 && t.parent; i++) t = t.parent; return t; }
}

/** Where an object is in the world: its own place, or its place on its Parent. */
interface Placed { x: number; y: number; z: number; yaw: number; pitch: number; roll: number;
  /** The Scale of its parents multiplied (1 without one): a part of a scaled model is that much bigger and farther out. */
  s: number }

function placed(t: Thing, depth = 0): Placed {
  if (!t.parent || depth > 32) return { x: t.x, y: t.y, z: t.z, yaw: t.yaw, pitch: t.pitch, roll: t.roll, s: 1 };
  const p = placed(t.parent, depth + 1);
  const k = p.s * t.parent.scale;
  const [ox, oy, oz] = apply3(rotation(p.yaw, p.pitch, p.roll), t.x * k, t.y * k, t.z * k);
  return { x: p.x + ox, y: p.y + oy, z: p.z + oz, yaw: p.yaw + t.yaw, pitch: p.pitch + t.pitch, roll: p.roll + t.roll, s: k };
}

/** The box an object takes in the world (rotation: only Yaw turns it), and whether it is a ball. */
interface Bounds { x: number; y: number; z: number; hx: number; hy: number; hz: number; ball: boolean }

function bounds(t: Thing): Bounds {
  const p = placed(t);
  let hx = t.dw / 2, hz = t.dd / 2;
  const hy = t.kind === SHAPE.plane ? 0.05 : t.dh / 2;
  if (t.ground) return { x: p.x, y: p.y + hy, z: p.z, hx, hy, hz, ball: false };
  const ball = t.kind === SHAPE.sphere && Math.abs(t.w - t.h) < 1e-6 && Math.abs(t.w - t.d) < 1e-6;
  if (ball) return { x: p.x, y: p.y, z: p.z, hx, hy: hx, hz: hx, ball };
  if (t.kind === SHAPE.billboard) hz = hx;
  else if (p.yaw % 180 !== 0) {
    const c = Math.abs(Math.cos(p.yaw * DEG)), s = Math.abs(Math.sin(p.yaw * DEG));
    [hx, hz] = [c * hx + s * hz, s * hx + c * hz];
  }
  return { x: p.x, y: p.y, z: p.z, hx, hy, hz, ball };
}

const GRID_CELL = 8;
/** A wall spread over more cells than this is checked against everything (a big floor) instead of filling the grid. */
const GRID_MAX_CELLS = 64;

/**
 * The Solid boxes in a grid over X and Z: `near(b)` gives, in ascending order, the index of every box whose X and Z range overlaps
 * b's (and a few more), so an object is tested against the walls around it, not every wall of the world.
 */
export function wallGrid(boxes: readonly Bounds[]): (b: Bounds) => number[] {
  const cells = new Map<string, number[]>();
  const always: number[] = [];
  const cell = (v: number): number => Math.floor(v / GRID_CELL);
  boxes.forEach((w, i) => {
    const x0 = cell(w.x - w.hx), x1 = cell(w.x + w.hx), z0 = cell(w.z - w.hz), z1 = cell(w.z + w.hz);
    if (!Number.isFinite(x0 + x1 + z0 + z1) || (x1 - x0 + 1) * (z1 - z0 + 1) > GRID_MAX_CELLS) { always.push(i); return; }
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const k = `${x},${z}`, l = cells.get(k);
      if (l) l.push(i); else cells.set(k, [i]);
    }
  });
  return b => {
    const x0 = cell(b.x - b.hx), x1 = cell(b.x + b.hx), z0 = cell(b.z - b.hz), z1 = cell(b.z + b.hz);
    if (!Number.isFinite(x0 + x1 + z0 + z1) || (x1 - x0 + 1) * (z1 - z0 + 1) > GRID_MAX_CELLS) return boxes.map((_, i) => i);
    const found = new Set(always);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (const i of cells.get(`${x},${z}`) ?? []) found.add(i);
    return [...found].sort((p, q) => p - q);
  };
}

function overlap(a: Bounds, b: Bounds): boolean {
  if (a.ball && b.ball) return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < a.hx + b.hx;
  if (a.ball || b.ball) {
    const c = a.ball ? a : b, r = a.ball ? b : a;
    const nx = Math.max(r.x - r.hx, Math.min(c.x, r.x + r.hx)), ny = Math.max(r.y - r.hy, Math.min(c.y, r.y + r.hy)), nz = Math.max(r.z - r.hz, Math.min(c.z, r.z + r.hz));
    return Math.hypot(c.x - nx, c.y - ny, c.z - nz) < c.hx;
  }
  return Math.abs(a.x - b.x) < a.hx + b.hx && Math.abs(a.y - b.y) < a.hy + b.hy && Math.abs(a.z - b.z) < a.hz + b.hz;
}

/** Where a ray (from o along unit d) first enters a box; null: it misses. */
function rayHit(o: number[], d: number[], b: Bounds): number | null {
  let near = -Infinity, far = Infinity;
  const c = [b.x, b.y, b.z], hlf = [b.hx, b.hy, b.hz];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) { if (Math.abs(o[i] - c[i]) > hlf[i]) return null; continue; }
    let t1 = (c[i] - hlf[i] - o[i]) / d[i], t2 = (c[i] + hlf[i] - o[i]) / d[i];
    if (t1 > t2) [t1, t2] = [t2, t1];
    near = Math.max(near, t1); far = Math.min(far, t2);
    if (near > far) return null;
  }
  return far < 0 ? null : Math.max(0, near);
}

export const OBJECT3D_PROPS = new Set(['name', 'tag', 'value', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'ax', 'ay', 'az', 'speed', 'yaw', 'pitch', 'roll',
  'spin', 'scale', 'alpha', 'blend', 'visible', 'glow', 'flipx', 'width', 'height', 'depth', 'bottom', 'top', 'color', 'texture', 'texturesize',
  'shape', 'frame', 'framecount', 'parent', 'removed', 'moving', 'solid', 'onground']);
export const OBJECT3D_METHODS = new Set(['remove', 'moveto', 'stop', 'pointto', 'turn', 'move', 'strafe', 'distanceto', 'overlaps', 'touching',
  'animate']);

/** The object a program holds (`Set p = Game3D1.AddObject(...)`). Its default member is Name, so `If A = "coin"` works. */
export class Object3D implements VBObject {
  readonly vbTypeName = 'Object3D';
  readonly defaultMember = 'Name';
  /** `o.Health = 3` adds a property of the program's own. */
  readonly expando = true;
  constructor(readonly t: Thing) {}

  hasMember(name: string): boolean { const l = lc(name); return OBJECT3D_PROPS.has(l) || OBJECT3D_METHODS.has(l) || this.t.extra.has(l); }

  /** A property (built-in or the program's own) without side effects: see VBObject.readMember. */
  readMember(name: string): VBValue | undefined {
    const l = lc(name);
    return OBJECT3D_PROPS.has(l) || this.t.extra.has(l) ? this.getMember(name, []) : undefined;
  }

  getMember(name: string, args: VBValue[]): VBValue {
    const l = lc(name);
    if (OBJECT3D_METHODS.has(l)) return this.callMethod(name, args) as VBValue;
    if (args.length) throw new VBRuntimeError(450);
    const t = this.t;
    switch (l) {
      case 'name': return t.name;
      case 'tag': return t.tag;
      case 'value': return t.value;
      case 'x': return t.x;
      case 'y': return t.y;
      case 'z': return t.z;
      case 'vx': return t.vx;
      case 'vy': return t.vy;
      case 'vz': return t.vz;
      case 'ax': return t.ax;
      case 'ay': return t.ay;
      case 'az': return t.az;
      case 'speed': return Math.hypot(t.vx, t.vz);
      case 'yaw': return t.yaw;
      case 'pitch': return t.pitch;
      case 'roll': return t.roll;
      case 'spin': return t.spin;
      case 'scale': return t.scale;
      case 'alpha': return t.alpha;
      case 'visible': return t.visible;
      case 'glow': return t.glow;
      case 'blend': return t.blend;
      case 'flipx': return t.flipX;
      case 'width': return t.dw;
      case 'height': return t.dh;
      case 'depth': return t.dd;
      case 'bottom': return t.y - (t.kind === SHAPE.plane || t.ground ? 0 : t.dh / 2);
      case 'top': return t.y + (t.kind === SHAPE.plane ? 0 : t.ground ? t.dh : t.dh / 2);
      case 'color': return hex(t.color);
      case 'texture': return t.texture;
      case 'texturesize': return t.tile;
      case 'shape': return t.group ? 'model' : SHAPE_NAMES[t.kind];
      case 'frame': return t.frame;
      case 'framecount': return t.frames;
      case 'parent': return t.parent ? t.parent.obj : Nothing;
      case 'removed': return t.removed;
      case 'moving': return t.target !== null;
      case 'solid': return t.solid;
      case 'onground': return t.onGround;
    }
    if (t.extra.has(l)) return t.extra.get(l)!;
    throw new VBRuntimeError(438, `Object3D has no property ${name} (set it first, e.g. o.${name} = 0)`);
  }

  setMember(name: string, args: VBValue[], value: VBValue): void | Promise<void> {
    if (args.length) throw new VBRuntimeError(450);
    const t = this.t, n = (): number => num(value);
    switch (lc(name)) {
      case 'name': t.name = toStr(value); return;
      case 'tag': t.tag = toStr(value); return;
      case 'value': t.value = value; return;
      case 'x': t.x = n(); return;
      case 'y': t.y = n(); return;
      case 'z': t.z = n(); return;
      case 'vx': t.vx = n(); return;
      case 'vy': t.vy = n(); return;
      case 'vz': t.vz = n(); return;
      case 'ax': t.ax = n(); return;
      case 'ay': t.ay = n(); return;
      case 'az': t.az = n(); return;
      case 'speed': { const v = n(); t.vx = Math.sin(t.yaw * DEG) * v; t.vz = Math.cos(t.yaw * DEG) * v; return; }
      case 'yaw': t.yaw = norm(n()); return;
      case 'pitch': t.pitch = norm(n()); return;
      case 'roll': t.roll = norm(n()); return;
      case 'spin': t.spin = n(); return;
      case 'scale': t.scale = Math.max(0, n()); return;
      case 'alpha': t.alpha = Math.max(0, Math.min(1, n())); return;
      case 'visible': t.visible = toBool(value); return;
      case 'glow': t.glow = toBool(value); return;
      case 'blend': {
        // a number 0-4, or the mode's name ("add")
        const name = typeof value === 'string' ? BLEND_NAMES.indexOf(value.trim().toLowerCase() as typeof BLEND_NAMES[number]) : -1;
        const b = name >= 0 ? name : Math.round(n());
        t.blend = b >= 0 && b < BLEND_NAMES.length ? b : 0;
        return;
      }
      case 'flipx': t.flipX = toBool(value); return;
      case 'width': t.w = Math.max(0, n()) / (t.scale || 1); return;
      case 'height': t.h = Math.max(0, n()) / (t.scale || 1); return;
      case 'depth': t.d = Math.max(0, n()) / (t.scale || 1); return;
      case 'bottom': t.y = n() + (t.kind === SHAPE.plane || t.ground ? 0 : t.dh / 2); return;
      case 'top': t.y = n() - (t.kind === SHAPE.plane ? 0 : t.ground ? t.dh : t.dh / 2); return;
      case 'color': {
        const old = t.color;
        t.color = rgbArg(value, t.color);
        // a model: its parts in the main colour take the new one
        if (t.group) for (const q of t.game.partsOf(t)) if (q.role === 'main' && q.color === old) q.color = t.color;
        return;
      }
      case 'solid': t.solid = toBool(value); return;
      case 'texture': return t.game.setTexture(t, toStr(value));
      case 'texturesize': t.tile = Math.max(0, n()); return;
      case 'frame': t.frame = Math.max(0, Math.floor(n())); t.anim = null; return;
      case 'parent': {
        if (value === Nothing || value === Empty) { t.parent = null; return; }
        const p = t.game.thingArg(value);
        if (!p) throw new VBRuntimeError(91);
        for (let q: Thing | null = p; q; q = q.parent) if (q === t) throw new VBRuntimeError(5, 'Invalid procedure call or argument: an object cannot be its own parent');
        t.parent = p;
        return;
      }
      case 'shape': case 'framecount': case 'removed': case 'moving': case 'onground': throw new VBRuntimeError(383);
    }
    t.extra.set(lc(name), value);   // a property of the program's own (Health, Ammo ...)
  }

  callMethod(name: string, args: VBValue[]): VBValue | Promise<VBValue> {
    const t = this.t, g = t.game;
    switch (lc(name)) {
      case 'remove': g.removeThing(t); return Empty;
      case 'moveto': {
        const [x, y, z, next] = g.pointArg(args, 0);
        const speed = opt(args, next) !== undefined ? num(args[next]) : 5;
        t.target = { x, y, z, speed: Math.max(0.01, speed) };
        return Empty;
      }
      case 'stop': t.vx = 0; t.vy = 0; t.vz = 0; t.target = null; return Empty;
      case 'pointto': {
        const [x, , z] = g.pointArg(args, 0);
        if (x !== t.x || z !== t.z) t.yaw = norm(Math.atan2(x - t.x, z - t.z) / DEG);
        return Empty;
      }
      case 'turn': t.yaw = norm(t.yaw + num(args[0] ?? 0)); return Empty;
      case 'move': {   // forward along its heading (Yaw)
        const d = num(args[0] ?? 0);
        t.x += Math.sin(t.yaw * DEG) * d; t.z += Math.cos(t.yaw * DEG) * d;
        return Empty;
      }
      case 'strafe': {   // sideways: right is positive
        const d = num(args[0] ?? 0);
        t.x += Math.cos(t.yaw * DEG) * d; t.z -= Math.sin(t.yaw * DEG) * d;
        return Empty;
      }
      case 'distanceto': { const [x, y, z] = g.pointArg(args, 0); const p = placed(t); return Math.hypot(x - p.x, y - p.y, z - p.z); }
      case 'overlaps': {
        const o = g.thingArg(args[0]);
        return o !== null && o !== t && overlap(bounds(t), bounds(o));
      }
      case 'touching': {
        const hit = g.touching(t, toStr(args[0] ?? ''));
        return hit ? hit.obj : Nothing;
      }
      case 'animate': {
        const text = toStr(args[0] ?? '').trim();
        const named = /^[a-z]/i.test(text) ? t.anims?.[lc(text)] : undefined;
        if (/^[a-z]/i.test(text) && !named) {
          const have = Object.keys(t.anims ?? {});
          throw new VBRuntimeError(5, have.length
            ? `Invalid procedure call or argument: this object has no animation "${text}"; it has ${have.map(a => `"${a}"`).join(', ')}`
            : `Invalid procedure call or argument: "${text}" is not an animation of this object; Animate needs frames such as "0-3"`);
        }
        const list = named ? named.frames.slice() : frameList(text, t.frames);
        if (!list.length) throw new VBRuntimeError(5, 'Animate needs frames such as "0-3" or "0,1,2,1"');
        const fps = opt(args, 1) !== undefined ? num(args[1]) : named?.fps ?? 8;
        const loop = opt(args, 2) !== undefined ? toBool(args[2]) : named?.loop ?? true;
        const same = t.anim && t.anim.list.join() === list.join() && t.anim.fps === fps && t.anim.loop === loop;
        if (!same) { t.anim = { list, fps, loop, t: 0 }; t.frame = list[0]; }
        else t.anim!.remove = false;
        return Empty;
      }
    }
    throw new VBRuntimeError(438);
  }
}

interface KeyEdges { pressed: Set<number>; released: Set<number> }

export class Game3DControl implements RichControl {
  private things: Thing[] = [];
  private ids = 0;
  private images: string[] = [];
  /** Pictures by what made them (a texture word, a sprite recipe's data URL, a picture's URL): their number and size. */
  private imageIds = new Map<string, Promise<{ i: number; w: number; h: number }>>();
  /** Generated sprite sheets already in GameImages, by data URL. */
  private spriteImages = new Map<string, number>();
  private draw: DrawOp[] = [];
  private keys = new Set<number>();
  private keyEdges: KeyEdges = { pressed: new Set(), released: new Set() };
  private tickEdges: KeyEdges | null = null;
  private mouse = { x: 0, y: 0, buttons: 0 };
  private touchingPairs = new Set<string>();
  private cancelTick: (() => void) | null = null;
  private running = false;
  private busy = false;
  private last = 0;
  private started = 0;
  private frames = 0;
  private idle: ReturnType<typeof setInterval> | null = null;
  private lastSent = '';
  private fps = 0;
  private fpsWindow: number[] = [];
  private cam = { x: 0, y: 3, z: -10, yaw: 0, pitch: -10 };
  private follow: { t: Thing; distance: number; height: number; snap: boolean } | null = null;
  /** FirstPerson: the camera at the object's eyes, turning with its Yaw and Pitch; the object itself is not drawn. */
  private fp: { t: Thing; eye: number | null } | null = null;
  /** How far the mouse moved (screen px of the window), since the last Tick and as the running Tick sees it. */
  private look = { dx: 0, dy: 0 };
  private tickLook: { dx: number; dy: number } | null = null;
  /** Pairs pushed apart by a Solid object this tick (they touch, but no longer overlap): Collision still sees them. */
  private blocked: [Thing, Thing][] = [];
  private light = { x: 0.4, y: 1, z: -0.6, color: 0xffffff };
  private disposed = false;
  /** The program's own models (DefineModel), by name in lower case: "model:name" adds one. */
  private models = new Map<string, Def>();

  constructor(private h: GameHost) {}

  private now(): number { return this.h.now?.() ?? performance.now(); }
  private get p(): Record<string, PropValue> { return this.h.props; }

  /** The rendering resolution (the program's screen coordinates): ScreenWidth x ScreenHeight, at most 1280 x 960. */
  screen(): [number, number] {
    const { w, h } = this.h.sizePx();
    const [sw, sh] = gameScreen(Number(this.p.ScreenWidth), Number(this.p.ScreenHeight), w, h);
    const k = Math.min(1, 1280 / sw, 960 / sh);
    return [Math.max(1, Math.round(sw * k)), Math.max(1, Math.round(sh * k))];
  }

  // --- the loop ---------------------------------------------------------------------------------------------------------

  async formLoaded(): Promise<void> {
    if (this.disposed) return;
    if (this.p.Running !== false) this.start();
    else { this.stop(); this.emitIfChanged(); }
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

  /** Stopped: sends the scene when the program changed it. Exported for tests. */
  emitIfChanged(): void {
    this.camera(0);
    const f = this.frame(this.frames + 1);
    const scene = frameSceneKey(f) ?? f;
    if (scene !== this.lastSent) this.emit(f, scene);
  }

  private interval(): number { return 1000 / Math.max(1, Math.min(240, Number(this.p.FrameRate) || 60)); }

  private plan(): void {
    if (!this.running) return;
    const schedule = this.h.schedule ?? ((fn, t) => { const id = setTimeout(fn, t); return () => clearTimeout(id); });
    const wait = Math.max(0, this.last + this.interval() - this.now());
    this.cancelTick?.();   // one tick chain: Stop and Start inside Tick would otherwise leave two
    this.cancelTick = schedule(() => { void this.tick(); }, wait);
  }

  /** One tick: Tick(DeltaTime), then movement, animation, collisions, the camera and the frame. Exported for tests. */
  async tick(): Promise<void> {
    if (!this.running || this.disposed) return;
    const now = this.now();
    if (this.busy) { this.plan(); return; }
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.busy = true;
    try {
      this.fpsWindow.push(now);
      while (this.fpsWindow.length && this.fpsWindow[0] < now - 1000) this.fpsWindow.shift();
      this.fps = this.fpsWindow.length;
      this.draw = [];
      this.tickEdges = this.keyEdges;
      this.keyEdges = { pressed: new Set(), released: new Set() };
      this.tickLook = this.look;
      this.look = { dx: 0, dy: 0 };
      await this.h.raise('Tick', [new VBRef(dt)]);
      this.tickEdges = null;
      this.tickLook = null;
      const arrived = this.step(dt);
      for (const t of arrived) if (!t.removed) await this.h.raise('Arrived', [new VBRef(t.obj)]);
      await this.collide();
      this.camera(dt);
      this.emit();
      this.h.flush?.();   // the window is waiting for this frame: not at the next timed flush, which a busy tick holds up
    } finally {
      this.tickEdges = null;
      this.tickLook = null;
      this.busy = false;
      this.plan();
    }
  }

  /** Moves every object by dt seconds; returns those that reached their MoveTo target. */
  step(dt: number): Thing[] {
    const candidates: Thing[] = [], done: Thing[] = [];
    for (const t of this.things) {
      if (t.target) {
        const dx = t.target.x - t.x, dy = t.target.y - t.y, dz = t.target.z - t.z, d = Math.hypot(dx, dy, dz), go = t.target.speed * dt;
        if (d <= go || d === 0) { t.x = t.target.x; t.y = t.target.y; t.z = t.target.z; t.vx = 0; t.vy = 0; t.vz = 0; candidates.push(t); }
        else {
          t.vx = dx / d * t.target.speed; t.vy = dy / d * t.target.speed; t.vz = dz / d * t.target.speed;
          t.x += t.vx * dt; t.y += t.vy * dt; t.z += t.vz * dt;
        }
      } else {
        t.vx += t.ax * dt; t.vy += t.ay * dt; t.vz += t.az * dt;
        t.x += t.vx * dt; t.y += t.vy * dt; t.z += t.vz * dt;
      }
      if (t.spin) t.yaw = norm(t.yaw + t.spin * dt);
      if (t.anim) {
        const a = t.anim;
        a.t += dt;
        const i = Math.floor(a.t * a.fps);
        t.frame = a.loop ? a.list[i % a.list.length] : a.list[Math.min(i, a.list.length - 1)];
        if (a.remove && !a.loop && i >= a.list.length) done.push(t);
      }
    }
    for (const t of done) this.removeThing(t);
    this.blocked = this.solids();
    return candidates.filter(t => {
      if (t.removed || t.x !== t.target!.x || t.y !== t.target!.y || t.z !== t.target!.z) return false;
      t.target = null;
      return true;
    });
  }

  /** Pushes every moving object out of the Solid objects it went into, along the shortest way, and stops its speed that way. An
   *  object pushed up rests on the solid one (OnGround). Returns the pairs (the older object first, as Collision raises them). */
  private solids(): [Thing, Thing][] {
    const walls = this.things.filter(t => t.solid && t.visible && !t.parent && !t.ground);
    for (const t of this.things) t.onGround = false;
    if (this.things.some(t => t.ground)) {   // terrain: what is in it rises onto it
      for (const t of this.things) {
        if (t.ground || t.solid || t.parent || !t.visible || t.kind === SHAPE.plane) continue;
        const b = bounds(t), g = this.groundAt(b.x, b.z);
        if (g === null) continue;
        const above = b.y - b.hy - g;
        if (above < 0) { t.y -= above; if (t.vy < 0) t.vy = 0; }
        if (above < 0.02) t.onGround = true;
      }
    }
    if (!walls.length) return [];
    const boxes = walls.map(bounds);
    const near = wallGrid(boxes);
    const pairs: [Thing, Thing][] = [];
    for (const t of this.things) {
      if (t.solid || t.parent || !t.visible || t.kind === SHAPE.plane || t.ground) continue;
      // the walls in order, as before, but only those near it (a push moves it: then those near its new place join)
      let b = bounds(t);
      let todo = near(b);
      for (let k = 0; k < todo.length; k++) {
        const i = todo[k], s = walls[i], w = boxes[i];
        const px = b.hx + w.hx - Math.abs(b.x - w.x), py = b.hy + w.hy - Math.abs(b.y - w.y), pz = b.hz + w.hz - Math.abs(b.z - w.z);
        if (px > 0 && pz > 0 && py <= 0 && py > -0.02 && b.y > w.y) t.onGround = true;   // standing on it
        if (px <= 0 || py <= 0 || pz <= 0) continue;
        // landing on top wins when it is a small step (stairs, a floor), else the side that needs the least push
        const up = b.y >= w.y && py <= Math.max(0.35, Math.min(px, pz));
        if (up || (py <= px && py <= pz)) {
          const dir = b.y >= w.y ? 1 : -1;
          t.y += dir * py;
          if (dir * t.vy < 0) t.vy = 0;
          if (dir > 0) t.onGround = true;
        } else if (px <= pz) {
          const dir = b.x > w.x || (b.x === w.x && t.vx < 0) ? 1 : -1;
          t.x += dir * px;
          if (dir * t.vx < 0) t.vx = 0;
        } else {
          const dir = b.z > w.z || (b.z === w.z && t.vz < 0) ? 1 : -1;
          t.z += dir * pz;
          if (dir * t.vz < 0) t.vz = 0;
        }
        pairs.push(s.id < t.id ? [s, t] : [t, s]);
        b = bounds(t);
        const rest = todo.slice(k + 1);
        for (const j of near(b)) if (j > i) rest.push(j);
        todo = [i, ...[...new Set(rest)].sort((p, q) => p - q)];
        k = 0;
      }
    }
    return pairs;
  }

  /** Raises Collision(A, B) once for every pair that started to overlap (A the older object). Parts (objects with a Parent) do not
   *  collide: their root does, with its own size. */
  private async collide(): Promise<void> {
    const live = this.things.filter(t => t.visible && !t.parent && !t.ground);   // the terrain is under everything: no Collision
    const box = live.map(bounds);
    const intervals = box.map(({ x, y, z, hx, hy, hz }, i) => ({
      i, xMin: x - hx, xMax: x + hx, yMin: y - hy, yMax: y + hy, zMin: z - hz, zMax: z + hz,
    }));
    const x = collisionProjection(intervals, 'xMin', 'xMax');
    const z = x.pairs ? collisionProjection(intervals, 'zMin', 'zMax') : x;
    const horizontal = z.pairs < x.pairs ? z : x;
    const y = horizontal.pairs ? collisionProjection(intervals, 'yMin', 'yMax') : horizontal;
    const { list, start, end } = y.pairs < horizontal.pairs ? y : horizontal;
    const now = new Set<string>();
    const fresh: [number, number][] = [];
    for (let i = 0; i < list.length; i++) {
      const a = list[i], ai = a.i;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j], bi = b.i;
        if (b[start] > a[end]) break;
        if (!overlap(box[ai], box[bi])) continue;
        const [lo, hi] = ai < bi ? [ai, bi] : [bi, ai];
        const key = `${live[lo].id}:${live[hi].id}`;
        now.add(key);
        if (!this.touchingPairs.has(key)) fresh.push([lo, hi]);
      }
    }
    for (const [a, b] of this.blocked) {   // pushed apart by a Solid object: they touch
      const ai = live.indexOf(a), bi = live.indexOf(b);
      if (ai < 0 || bi < 0) continue;
      const [lo, hi] = ai < bi ? [ai, bi] : [bi, ai];
      const key = `${live[lo].id}:${live[hi].id}`;   // keyed as the sweep above keys it (list order), so a pair is raised once
      if (now.has(key)) continue;
      now.add(key);
      if (!this.touchingPairs.has(key)) fresh.push([lo, hi]);
    }
    this.blocked = [];
    this.touchingPairs = now;
    fresh.sort(([ai, aj], [bi, bj]) => ai - bi || aj - bj);
    for (const [i, j] of fresh) {
      const a = live[i], b = live[j];
      if (!a.removed && !b.removed) await this.h.raise('Collision', [new VBRef(a.obj), new VBRef(b.obj)]);
    }
  }

  /** Follow: the camera behind the object, looking at it; it glides there (dt 0: at once). */
  private camera(dt: number): void {
    const e = this.fp;
    if (e) {
      if (e.t.removed) { this.fp = null; return; }
      const p = placed(e.t), c = this.cam;
      c.x = p.x; c.z = p.z;
      c.y = p.y - e.t.dh / 2 + (e.eye ?? e.t.dh * 0.9);
      c.yaw = norm(p.yaw);
      c.pitch = Math.max(-89, Math.min(89, p.pitch));
      return;
    }
    const f = this.follow;
    if (!f) return;
    if (f.t.removed) { this.follow = null; return; }
    const p = placed(f.t);
    const fy = p.yaw * DEG;
    const tx = p.x - Math.sin(fy) * f.distance, ty = p.y + f.height, tz = p.z - Math.cos(fy) * f.distance;
    const pitch = -Math.atan2(f.height - f.t.dh * 0.3, Math.max(0.01, f.distance)) / DEG;
    const k = f.snap || dt <= 0 ? 1 : 1 - Math.exp(-dt * 6);
    f.snap = false;
    const c = this.cam;
    c.x += (tx - c.x) * k; c.y += (ty - c.y) * k; c.z += (tz - c.z) * k;
    c.yaw = norm(c.yaw + norm(p.yaw - c.yaw) * k);
    c.pitch += (pitch - c.pitch) * k;
  }

  private lookAt(x: number, y: number, z: number): void {
    const c = this.cam, dx = x - c.x, dy = y - c.y, dz = z - c.z;
    if (dx === 0 && dz === 0 && dy === 0) return;
    c.yaw = norm(Math.atan2(dx, dz) / DEG);
    c.pitch = Math.atan2(dy, Math.hypot(dx, dz)) / DEG;
  }

  /** The frame as the window gets it. */
  frame(sequence = this.frames, time = Math.round(this.now())): string {
    const me = this.fp?.t;
    const list = this.things.filter(t => t.visible && t.alpha > 0 && !t.group && this.shown(t) && (!me || t.root() !== me));
    const o: FrameObject[] = list.map(t => {
      const p = placed(t);
      const flags = (t.flipX ? FLAG3D.flipX : 0) | (t.glow ? FLAG3D.glow : 0) | (t.blend << FLAG3D.blendShift);
      const sheet: FrameObject[13] = t.image >= 0 && t.frameW > 0 ? [t.frame % Math.max(1, t.frames), t.frameW, t.frameH] : 0;
      if (t.ground) return [t.id, t.kind, r3(p.x), r3(p.y), r3(p.z), 0, 0, 0, r3(t.dw * p.s), r3(t.dh * p.s), r3(t.dd * p.s), t.color, t.image, 0, t.tile, flags, t.alpha, t.ground.key];
      return [t.id, t.kind, r3(p.x), r3(p.y), r3(p.z), r3(p.yaw), r3(p.pitch), r3(p.roll), r3(t.dw * p.s), r3(t.dh * p.s), r3(t.dd * p.s), t.color, t.image, sheet, t.tile, flags, t.alpha];
    });
    const c = this.cam;
    const ambient = Math.max(0, Math.min(100, Number(this.p.Ambient ?? 40))) / 100;
    const far = Math.max(1, Number(this.p.ViewDistance) || 100);
    const fogStart = Number(this.p.FogStart ?? 40);
    const sky = rgbOf(cssColor(Number(this.p.BackColor ?? 0), '#000000'), 0);
    const envFlags = (this.p.Dither !== false ? ENV.dither : 0) | (this.p.Wobble !== false ? ENV.wobble : 0);
    return encodeFrame3d({
      t: time, n: sequence,
      cam: [r3(c.x), r3(c.y), r3(c.z), r3(c.yaw), r3(c.pitch), Number(this.p.FieldOfView) || 60],
      scr: this.screen(),
      env: [ambient, this.light.x, this.light.y, this.light.z, this.light.color, fogStart, far, sky, envFlags],
      o, d: this.draw,
    });
  }

  /** Is it shown: it and every parent visible. */
  private shown(t: Thing): boolean {
    for (let q = t.parent, i = 0; q && i < 32; q = q.parent, i++) if (!q.visible || q.removed) return false;
    return true;
  }

  private emit(f = this.frame(this.frames + 1), scene = frameSceneKey(f) ?? f): void {
    this.frames++;
    this.lastSent = scene;
    this.p.GameFrame = f;
    this.h.send({ GameFrame: f });
  }

  // --- objects ----------------------------------------------------------------------------------------------------------

  /** An object argument: an Object3D, or a name / tag (the first such object). */
  thingArg(v: VBValue | undefined): Thing | null {
    if (v === undefined || v === Empty) return null;
    if (v instanceof Object3D) return v.t.removed ? null : v.t;
    if (isObject(v)) return null;
    const name = toStr(v);
    return this.things.find(t => !t.inner && t.is(name)) ?? null;
  }

  /** The parts of a model (its own, not those of objects a program put on it). */
  partsOf(t: Thing): Thing[] { return this.things.filter(q => q.inner && q.parent === t); }

  /** A point given as (X, Y, Z) or as an object (its centre); and the index of the next argument. */
  pointArg(args: VBValue[], i: number): [number, number, number, number] {
    const a = args[i];
    if (a instanceof Object3D || (typeof a === 'string' && opt(args, i + 1) === undefined)) {
      const t = this.thingArg(a);
      if (!t) throw new VBRuntimeError(91);
      const p = placed(t);
      return [p.x, p.y, p.z, i + 1];
    }
    return [num(a ?? 0), num(args[i + 1] ?? 0), num(args[i + 2] ?? 0), i + 3];
  }

  private matching(nameOrTag: VBValue | undefined): Thing[] {
    if (nameOrTag === undefined || nameOrTag === Empty || toStr(nameOrTag) === '') return this.things.filter(t => !t.inner);
    const n = toStr(nameOrTag);
    return this.things.filter(t => !t.inner && t.is(n));
  }

  touching(t: Thing, nameOrTag: string): Thing | null {
    const me = bounds(t.root());
    for (const o of this.things) {
      if (o === t || o.parent || o.root() === t.root() || !o.visible || o.ground) continue;
      if ((nameOrTag === '' || o.is(nameOrTag)) && overlap(me, bounds(o))) return o;
    }
    return null;
  }

  /** The height of the terrain at (x, z) (the highest, where terrains overlap), or null where there is none. */
  groundAt(x: number, z: number): number | null {
    let best: number | null = null;
    for (const t of this.things) {
      if (!t.ground || !t.visible || t.parent) continue;
      const u = (x - t.x) / t.dw + 0.5, v = (z - t.z) / t.dd + 0.5;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      const y = t.y + heightAt(heightmap(t.ground.key), u, v) * t.dh;
      if (best === null || y > best) best = y;
    }
    return best;
  }

  removeThing(t: Thing): void {
    if (t.removed) return;
    t.removed = true;
    this.things = this.things.filter(x => x !== t);
    if (this.follow?.t === t) this.follow = null;
    if (this.fp?.t === t) this.fp = null;
    for (const c of this.things.filter(x => x.parent === t)) this.removeThing(c);   // its parts go with it
  }

  private async addObject(args: VBValue[]): Promise<VBValue> {
    let name = toStr(args[0] ?? '');
    if (name === '') name = `Object${this.ids + 1}`;
    const t = new Thing(++this.ids, name, this);
    const spec = opt(args, 1) === undefined ? 'cube:1:white' : this.named(toStr(args[1]));
    if (isModelLook(spec)) return this.addModel(t, spec, args);
    if (isTerrainLook(spec)) {   // a heightmap ground: Y is its lowest level (0 without one)
      const g = parseTerrain(spec);
      if (typeof g === 'string') throw new VBRuntimeError(5, `Invalid procedure call or argument: ${g}`);
      t.ground = g; t.kind = SHAPE.terrain; t.w = g.w; t.h = g.height; t.d = g.d;
      t.x = opt(args, 2) !== undefined ? num(args[2]) : 0;
      t.y = opt(args, 3) !== undefined ? num(args[3]) : 0;
      t.z = opt(args, 4) !== undefined ? num(args[4]) : 0;
      this.things.push(t);
      return t.obj;
    }
    const shape = parseShape(spec);
    if (!shape) throw new VBRuntimeError(5, `Invalid procedure call or argument: ${shapeProblem(spec)}`);
    t.kind = shape.kind; t.w = shape.w; t.h = shape.h; t.d = shape.d; t.color = shape.color;
    if (shape.kind === SHAPE.billboard) {
      if (shape.recipe) this.useSprite(t, shape.recipe, true);
      else if (shape.file) {
        const { i, w, h } = await this.picture(shape.file);
        t.image = i; t.frameW = 0; t.frameH = 0; t.frames = 1;
        const k = 2 / Math.max(1, h);   // a picture stands 2 units tall
        t.w = w * k; t.h = 2; t.d = 0;
      }
    }
    t.x = opt(args, 2) !== undefined ? num(args[2]) : 0;
    t.y = opt(args, 3) !== undefined ? num(args[3]) : (shape.kind === SHAPE.plane ? 0 : t.h / 2);
    t.z = opt(args, 4) !== undefined ? num(args[4]) : 0;
    this.things.push(t);
    return t.obj;
  }

  /** A ready-made model ("model:soldier"): an invisible root the size of the whole, with its parts on it. */
  private async addModel(t: Thing, spec: string, args: VBValue[]): Promise<VBValue> {
    const m = parseModel(spec, this.models);
    if (typeof m === 'string') throw new VBRuntimeError(5, `Invalid procedure call or argument: ${m}`);
    t.group = true; t.kind = SHAPE.box; t.w = m.w; t.h = m.h; t.d = m.d; t.color = m.main; t.scale = m.scale;
    t.x = opt(args, 2) !== undefined ? num(args[2]) : 0;
    t.y = opt(args, 3) !== undefined ? num(args[3]) : t.dh / 2;
    t.z = opt(args, 4) !== undefined ? num(args[4]) : 0;
    this.things.push(t);
    let i = 0;
    for (const part of m.parts) {
      const q = new Thing(++this.ids, `${t.name}.part${++i}`, this);
      q.inner = true; q.parent = t; q.role = part.role;
      q.kind = part.kind; q.w = part.w; q.h = part.h; q.d = part.d; q.color = part.color;
      q.x = part.x; q.y = part.y; q.z = part.z; q.yaw = part.yaw; q.pitch = part.pitch; q.roll = part.roll; q.glow = !!part.glow;
      if (part.texture) { await this.setTexture(q, part.texture); q.tile = part.tile ?? 0; }
      this.things.push(q);
    }
    return t.obj;
  }

  /** A look that names a project sprite ("@player") as the look it has. */
  private named(look: string): string {
    const name = lookName(look);
    if (name === null) return look;
    const found = this.h.spriteLook?.(name);
    if (found === undefined) throw new VBRuntimeError(5, `Invalid procedure call or argument: ${unknownSpriteText(name)}`);
    return found;
  }

  private addImage(url: string): number {
    const i = this.images.push(url) - 1;
    this.p.GameImages = this.images.slice();
    this.h.send({ GameImages: this.images.slice() });
    return i;
  }

  /** A sprite recipe as an object's picture: as a billboard (its size and animations too), or as a texture (frame 0). */
  private useSprite(t: Thing, recipe: string, billboard: boolean): void {
    const { sheet, url } = spriteOf(recipe);
    let i = this.spriteImages.get(url);
    if (i === undefined) { i = this.addImage(url); this.spriteImages.set(url, i); }
    t.image = i; t.frameW = sheet.w; t.frameH = sheet.h; t.frames = sheet.frames;
    if (!billboard) { t.frame = 0; t.anim = null; t.anims = null; return; }
    t.w = sheet.w * sheet.size / PX_PER_UNIT; t.h = sheet.h * sheet.size / PX_PER_UNIT; t.d = 0;
    t.anims = sheet.anims;
    const idle = sheet.idle ? sheet.anims[sheet.idle] : null;
    t.anim = idle ? { list: idle.frames.slice(), fps: idle.fps, loop: idle.loop, t: 0, remove: !idle.loop } : null;
    t.frame = idle ? idle.frames[0] : 0;
  }

  /** A picture file of the program: its number in GameImages and its size. */
  private picture(file: string): Promise<{ i: number; w: number; h: number }> {
    return this.h.loadPicture(file).then(pic => {
      const ref = (pic as { pictureRef?: PictureRef | null }).pictureRef;
      const url = ref ? this.h.resolveAsset(ref) : null;
      if (!url) throw new VBRuntimeError(481);
      let made = this.imageIds.get(url);
      if (!made) {
        made = this.h.imageSize(url).then(size => ({ i: this.addImage(url), w: size?.[0] ?? 32, h: size?.[1] ?? 32 }), e => {
          this.imageIds.delete(url);
          throw e;
        });
        this.imageIds.set(url, made);
      }
      return made;
    });
  }

  /** The Texture property: a texture word, a sprite, a project sprite ("@name") or a picture file; "" takes it off. */
  async setTexture(t: Thing, spec: string): Promise<void> {
    const s = spec.trim();
    if (s === '') { t.texture = ''; t.image = -1; t.frameW = 0; t.frameH = 0; t.frames = 1; return; }
    const look = this.named(s);
    if (isTextureName(look)) {
      const key = `texture:${lc(look)}`;
      let made = this.imageIds.get(key);
      if (!made) {
        const tex = makeTexture(look)!;
        made = Promise.resolve({ i: this.addImage(pngDataUrl(tex.rgba, tex.w, tex.h)), w: tex.w, h: tex.h });
        this.imageIds.set(key, made);
      }
      const { i } = await made;
      t.image = i; t.frameW = 0; t.frameH = 0; t.frames = 1;
    } else if (isSpriteLook(look)) this.useSprite(t, look, t.kind === SHAPE.billboard);
    else if (PICTURE_RE.test(look)) {
      const { i } = await this.picture(look);
      t.image = i; t.frameW = 0; t.frameH = 0; t.frames = 1;
    } else {
      throw new VBRuntimeError(5, `Invalid procedure call or argument: "${s}" is not a texture. Use ${TEXTURE_NAMES.map(n => `"${n}"`).join(', ')}`
        + ' (a colour after a colon tints it, such as "bricks:gray"), a sprite such as "sprite:tile", or a picture file');
    }
    t.texture = s;
  }

  // --- the control's members --------------------------------------------------------------------------------------------

  get(name: string): VBValue | undefined {
    switch (name) {
      case 'MouseX': return this.mouse.x;
      case 'MouseY': return this.mouse.y;
      case 'MouseButton': return this.mouse.buttons;
      case 'MouseDX': return (this.tickLook ?? this.look).dx;
      case 'MouseDY': return (this.tickLook ?? this.look).dy;
      case 'CameraX': return this.cam.x;
      case 'CameraY': return this.cam.y;
      case 'CameraZ': return this.cam.z;
      case 'CameraYaw': return this.cam.yaw;
      case 'CameraPitch': return this.cam.pitch;
      case 'FPS': return this.fps;
      case 'Time': return this.started ? (this.now() - this.started) / 1000 : 0;
      case 'ObjectCount': return this.things.length;
      case 'Running': return this.running;
      case 'ScreenWidth': return this.screen()[0];
      case 'ScreenHeight': return this.screen()[1];
    }
    return undefined;
  }

  set(name: string, v: VBValue): boolean {
    switch (name) {
      case 'CameraX': this.cam.x = num(v); this.follow = null; this.fp = null; return true;
      case 'CameraY': this.cam.y = num(v); this.follow = null; this.fp = null; return true;
      case 'CameraZ': this.cam.z = num(v); this.follow = null; this.fp = null; return true;
      case 'CameraYaw': this.cam.yaw = norm(num(v)); this.follow = null; this.fp = null; return true;
      case 'CameraPitch': this.cam.pitch = Math.max(-89, Math.min(89, num(v))); this.follow = null; this.fp = null; return true;
      case 'Running': if (toBool(v)) this.start(); else this.stop(); return true;
    }
    return false;
  }

  call(name: string, args: VBValue[]): VBValue | Promise<VBValue> | undefined {
    switch (name) {
      case 'addobject': return this.addObject(args);
      case 'definemodel': {   // DefineModel "shop", "box 6 3 5 0 0 0 main", "pyramid 6.6 1.6 5.6 0 3 0 second", ...
        const name = toStr(args[0] ?? '').trim();
        if (!isModelName(name)) throw new VBRuntimeError(5, `Invalid procedure call or argument: "${name}" is not a model name (a letter, then letters, digits and _).`);
        const def = parseModelParts(args.slice(1).filter(a => a !== undefined).map(a => toStr(a)));
        if (typeof def === 'string') throw new VBRuntimeError(5, `Invalid procedure call or argument: DefineModel "${name}": ${def}`);
        this.models.set(name.toLowerCase(), def);
        return Empty;
      }
      case 'object': { const t = this.thingArg(args[0]); return t ? t.obj : Nothing; }
      case 'objects': {
        const list = this.matching(opt(args, 0));
        const a = new VBArray('Variant', [[0, list.length - 1]]);
        list.forEach((t, i) => a.set([i], t.obj));
        return a;
      }
      case 'count': return this.matching(opt(args, 0)).length;
      case 'remove': {
        const v = args[0];
        if (v instanceof Object3D) this.removeThing(v.t);
        else for (const t of this.matching(v)) this.removeThing(t);
        return Empty;
      }
      case 'clear': for (const t of this.things.slice()) this.removeThing(t); this.draw = []; return Empty;
      case 'touching': {
        const a = this.thingArg(args[0]);
        const hit = a ? this.touching(a, toStr(opt(args, 1) ?? '')) : null;
        return hit ? hit.obj : Nothing;
      }
      case 'groundat': return this.groundAt(num(args[0] ?? 0), num(args[1] ?? 0)) ?? 0;   // the terrain's height there (0 off it)
      case 'objectat': {   // the nearest object under a point of the screen
        const hit = this.objectAt(num(args[0] ?? 0), num(args[1] ?? 0), opt(args, 2));
        return hit ? hit.obj : Nothing;
      }
      case 'nearest': {
        const [x, y, z, next] = this.pointArg(args, 1);
        const max = opt(args, next) !== undefined ? num(args[next]) : Infinity;
        let best: Thing | null = null, bd = max;
        for (const t of this.matching(opt(args, 0))) {
          const p = placed(t), d = Math.hypot(p.x - x, p.y - y, p.z - z);
          if (d <= bd && !(args[1] instanceof Object3D && (args[1] as Object3D).t === t)) { bd = d; best = t; }
        }
        return best ? best.obj : Nothing;
      }
      case 'keydown': return this.keys.has(coerce(args[0] ?? 0, 'Long') as number);
      case 'keypressed': return (this.tickEdges ?? this.keyEdges).pressed.has(coerce(args[0] ?? 0, 'Long') as number);
      case 'keyreleased': return (this.tickEdges ?? this.keyEdges).released.has(coerce(args[0] ?? 0, 'Long') as number);
      case 'follow': {
        const v = opt(args, 0);
        const t = v === undefined || v === Nothing ? null : this.thingArg(v);
        this.follow = t ? { t, distance: opt(args, 1) !== undefined ? num(args[1]) : 6, height: opt(args, 2) !== undefined ? num(args[2]) : 3, snap: true } : null;
        this.fp = null;
        this.camera(0);
        return Empty;
      }
      case 'firstperson': {   // the camera at the object's eyes (EyeHeight above its bottom; 0.9 of its height without one)
        const v = opt(args, 0);
        const t = v === undefined || v === Nothing ? null : this.thingArg(v);
        this.fp = t ? { t, eye: opt(args, 1) !== undefined ? num(args[1]) : null } : null;
        this.follow = null;
        this.camera(0);
        return Empty;
      }
      case 'lookat': { const [x, y, z] = this.pointArg(args, 0); this.follow = null; this.fp = null; this.lookAt(x, y, z); return Empty; }
      case 'setlight': {
        const [x, y, z] = [num(args[0] ?? 0), num(args[1] ?? 1), num(args[2] ?? 0)];
        if (x || y || z) Object.assign(this.light, { x, y, z });
        this.light.color = rgbArg(opt(args, 3), this.light.color);
        if (opt(args, 4) !== undefined) this.p.Ambient = Math.max(0, Math.min(100, num(args[4])));
        return Empty;
      }
      case 'drawtext': {
        const sz = opt(args, 4) !== undefined ? num(args[4]) : 12;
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
      case 'distance':
        return Math.hypot(num(args[3] ?? 0) - num(args[0] ?? 0), num(args[4] ?? 0) - num(args[1] ?? 0), num(args[5] ?? 0) - num(args[2] ?? 0));
      case 'start': this.start(); return Empty;
      case 'stop': this.stop(); return Empty;
    }
    return undefined;
  }

  /** The nearest object whose box a ray through the screen point (px) passes through. */
  objectAt(sx: number, sy: number, nameOrTag?: VBValue): Thing | null {
    const [w, h] = this.screen();
    const f = focal(h, Number(this.p.FieldOfView) || 60);
    const dv = [(sx - w / 2) / f, -(sy - h / 2) / f, 1];
    const toWorld = transpose3(viewRotation(this.cam.yaw, this.cam.pitch));
    const d = apply3(toWorld, dv[0], dv[1], dv[2]);
    const l = Math.hypot(d[0], d[1], d[2]);
    const dir = d.map(x => x / l), o = [this.cam.x, this.cam.y, this.cam.z];
    let best: Thing | null = null, bd = Infinity;
    const me = this.fp?.t;
    for (const t of this.matching(nameOrTag)) {
      if (!t.visible || !this.shown(t) || (me && t.root() === me) || t.ground) continue;
      const at = rayHit(o, dir, bounds(t));
      if (at !== null && at < bd) { bd = at; best = t; }
    }
    return best;
  }

  /** Keys and the mouse, reported by the window (px of the game's screen). */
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
    } else if (a.verb === 'look') {   // the mouse moved by this much (MouseLook, or any move over the game)
      this.look.dx += Number(a.dx) || 0; this.look.dy += Number(a.dy) || 0;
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
      void this.h.raise(ev, [new VBRef(a.kind === 'move' ? this.mouse.buttons : button), new VBRef(shift), new VBRef(this.mouse.x), new VBRef(this.mouse.y)]);
      const click: unknown = a.click;
      if (a.kind === 'up' && click !== false) void this.h.raise('Click', []);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.stopIdle();
    this.things = [];
  }
}
