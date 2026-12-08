// Game3DView (VibeBasic's own 3D game control, PlayStation-1 style): what the run session and the form window share.
//
// The run session owns the game (run/objects/game3dControl.ts): objects, the camera, the light, input and the per-tick screen
// drawing. After every tick it sends one frame, the whole visible state, as the prop `GameFrame` (a JSON string, replaced, never
// appended). Textures are sent once, as the list `GameImages` (PNG data URLs), and a frame names them by index. The window
// (controls/game3dView.ts) draws the frame with a small software renderer (controls/raster3d.ts): a low resolution, textures without
// perspective correction, vertices snapped to whole pixels, dithering and fog, the look of 1990s console games.
//
// Space: X to the right, Y up, Z forward (away from a camera with Yaw 0). Angles are degrees: Yaw turns right (seen from above),
// Pitch looks up, Roll banks. Positions are the centre of an object, in world units (think metres).
//
// An object's shape is a string a program can write without any model file:
//   "cube:2:red"  "box:4x1x2:#808080"       a box (one side, or W x H x D)
//   "sphere:1:yellow"  "ball:0.5:white"      a sphere of radius 1
//   "cylinder:0.5x2:blue"                    a cylinder (radius x height)
//   "cone:0.5x2:green"                       a cone (radius x height)
//   "pyramid:2:orange"  "pyramid:2x3"        a pyramid (base side, or side x height)
//   "wedge:2x1x3:gray"  "bevel:2x1x2"         a wedge (full height at the back, sloping to the front); a box with cut edges
//   "dome:1:white"  "capsule:0.3x1.6:tan"    a half sphere (radius, x height); a cylinder with round ends (radius x height)
//   "plane:40x40:green"  "ground:40"         a flat square, lying down (W x D): the ground, a floor, water
//   "terrain:100x100:kind=hills,height=12"   a heightmap ground (model/terrain3d.ts); its Y is its lowest level
//   "sprite:tree"  "@name"  "tree.png"       a flat picture that always faces the camera (a billboard): pixel art or a picture file
// Colours are a CSS name, #rgb / #rrggbb or a VB colour number. Textures ("checker", "bricks", "grass" ..., a sprite or a picture
// file) are set with the object's Texture property.

import { isSpriteLook } from '../sprite/recipe';
import { parseColor } from '../sprite/colors';

export const SHAPE = { box: 0, sphere: 1, cylinder: 2, cone: 3, pyramid: 4, plane: 5, billboard: 6, wedge: 7, dome: 8, capsule: 9, bevel: 10, terrain: 11 } as const;
export const SHAPE_NAMES = ['box', 'sphere', 'cylinder', 'cone', 'pyramid', 'plane', 'billboard', 'wedge', 'dome', 'capsule', 'bevel', 'terrain'] as const;
/** flipX: a billboard drawn mirrored. glow: not lit (full colour in the dark). The blend mode (BLEND) is in the bits from blendShift. */
export const FLAG3D = { flipX: 1, glow: 2, blendShift: 2 } as const;
/**
 * An object's Blend: how it mixes with what is behind it, the PlayStation's four semi-transparency modes (B: behind, F: the object).
 * normal: Alpha as set (opaque at 1); half: B/2 + F/2; add: B + F (light, fire, glow); subtract: B - F (shadows); quarter: B + F/4.
 */
export const BLEND = { normal: 0, half: 1, add: 2, subtract: 3, quarter: 4 } as const;
export const BLEND_NAMES = ['normal', 'half', 'add', 'subtract', 'quarter'] as const;
/** The blend mode of a frame object's flags. */
export const blendOf = (flags: number): number => (flags >> FLAG3D.blendShift) & 7;

/** One object in a frame: [id, shape, x, y, z, yaw, pitch, roll, w, h, d, colour 0xRRGGBB, texture (-1: none),
 *  [frame, frameW, frameH] of a sprite sheet (or 0), tile (world units per texture repeat, 0: once per face), flags, alpha (0-1),
 *  and for a terrain its key (model/terrain3d.ts: the window builds the same heights from it)]. */
export type FrameObject = [number, number, number, number, number, number, number, number, number, number, number, number, number,
  number[] | 0, number, number, number, string?];

/** Screen drawing of one tick (screen px): the same as GameView's. */
export type { DrawOp } from './game';
import type { DrawOp } from './game';

export interface Game3DFrame {
  /** The session's clock (ms) when the tick ended. */
  t: number;
  /** The tick number. */
  n: number;
  /** The camera: position, yaw, pitch (degrees) and the field of view (vertical, degrees). */
  cam: [number, number, number, number, number, number];
  /** The rendering resolution (the program's screen coordinates; the window scales it to the control). */
  scr: [number, number];
  /** Light and fog: ambient (0-1), the direction the light comes from (x, y, z), its colour (0xRRGGBB), the distance where fog
   *  starts, the view distance (nothing farther is drawn; fully fogged there), the fog / sky colour (0xRRGGBB), and flags (DITHER, WOBBLE). */
  env: [number, number, number, number, number, number, number, number, number];
  /** Objects. */
  o: FrameObject[];
  d: DrawOp[];
}
export const ENV = { dither: 1, wobble: 2 } as const;

export function encodeFrame3d({ t, n, cam, scr, env, o, d }: Game3DFrame): string {
  return JSON.stringify({ t, n, cam, scr, env, o, d });
}

export function decodeFrame3d(s: unknown): Game3DFrame | null {
  if (typeof s !== 'string' || s === '') return null;
  try {
    const f = JSON.parse(s) as Game3DFrame;
    return Array.isArray(f.o) && Array.isArray(f.cam) ? f : null;
  } catch { return null; }
}

/** A colour as 0xRRGGBB; `def` when the text is not a colour. */
export function rgbOf(text: string | undefined, def: number): number {
  const c = text === undefined || text.trim() === '' ? null : parseColor(text.trim());
  return c ? (c[0] << 16) | (c[1] << 8) | c[2] : def;
}

/** A parsed shape. Sizes are the whole object (a sphere of radius 1 is 2 x 2 x 2). `recipe` / `file`: a billboard's picture. */
export interface Shape { kind: number; w: number; h: number; d: number; color: number; recipe?: string; file?: string }

const SHAPE_WORDS: Record<string, keyof typeof SHAPE> = {
  box: 'box', cube: 'box', block: 'box', wall: 'box', crate: 'box',
  sphere: 'sphere', ball: 'sphere',
  cylinder: 'cylinder', tube: 'cylinder', pillar: 'cylinder', column: 'cylinder',
  cone: 'cone',
  pyramid: 'pyramid',
  wedge: 'wedge', ramp: 'wedge', dome: 'dome', capsule: 'capsule', pill: 'capsule', bevel: 'bevel',
  plane: 'plane', ground: 'plane', floor: 'plane', flat: 'plane',
};
const NUM = '(\\d+(?:\\.\\d+)?|\\.\\d+)';
const SIZE_RE = new RegExp(`^${NUM}(?:\\s*x\\s*${NUM})?(?:\\s*x\\s*${NUM})?$`, 'i');
const PICTURE_RE = /\.(png|gif|jpe?g|bmp|webp|svg)$/i;
export const SHAPE_FORMS = '"cube:2:red", "box:4x1x2:gray", "sphere:1:yellow" (radius), "cylinder:0.5x2:blue" (radius x height), '
  + '"cone:0.5x2:green", "pyramid:2:orange", "wedge:2x1x3:gray" (sloping down to the front), "dome:1:white" (a half sphere of radius 1), '
  + '"capsule:0.3x1.6:tan" (radius x height, round ends), "bevel:2x1x2:gray" (a box with cut edges), "plane:40x40:green" (the ground), "terrain:100x100:kind=hills" (hills, mountains ...), a picture that faces the camera: "sprite:tree", "@name" or a picture file, or a ready-made model such as "model:soldier"';

const sizes = (t: string | undefined): number[] | null => {
  const m = SIZE_RE.exec((t ?? '').trim());
  return m ? [m[1], m[2], m[3]].filter(x => x !== undefined).map(Number) : null;
};

/** Parses a shape string; null when it is not one (the caller names the problem: shapeProblem). */
export function parseShape(spec: string): Shape | null {
  const s = spec.trim();
  if (s === '') return { kind: SHAPE.box, w: 1, h: 1, d: 1, color: 0xffffff };
  if (isSpriteLook(s)) return { kind: SHAPE.billboard, w: 0, h: 0, d: 0, color: 0xffffff, recipe: s };
  if (PICTURE_RE.test(s)) return { kind: SHAPE.billboard, w: 0, h: 0, d: 0, color: 0xffffff, file: s };
  const parts = s.split(':');
  const word = Object.hasOwn(SHAPE_WORDS, parts[0].trim().toLowerCase()) ? SHAPE_WORDS[parts[0].trim().toLowerCase()] : undefined;
  if (!word) return null;
  let size = sizes(parts[1]);
  let colorText = parts[2];
  if (!size && parts[1] !== undefined && parts[1].trim() !== '') {   // "sphere:red:1" or "cube:red"
    if (parseColor(parts[1].trim()) && (parts[2] === undefined || sizes(parts[2]))) { colorText = parts[1]; size = sizes(parts[2]) ?? []; }
    else return null;
  }
  if (colorText !== undefined && colorText.trim() !== '' && !parseColor(colorText.trim())) return null;
  const n = size ?? [];
  const color = rgbOf(colorText, 0xffffff);
  switch (word) {
    case 'box': {
      const w = n[0] ?? 1;
      return { kind: SHAPE.box, w, h: n[1] ?? w, d: n[2] ?? w, color };
    }
    case 'sphere': {
      const r = n[0] ?? 0.5;
      return { kind: SHAPE.sphere, w: r * 2, h: n.length > 1 ? n[1] * 2 : r * 2, d: r * 2, color };
    }
    case 'cylinder': case 'cone': {
      const r = n[0] ?? 0.5;
      return { kind: SHAPE[word], w: r * 2, h: n[1] ?? r * 2, d: r * 2, color };
    }
    case 'wedge': case 'bevel': {
      const w = n[0] ?? 1;
      return { kind: SHAPE[word], w, h: n[1] ?? w, d: n[2] ?? w, color };
    }
    case 'dome': {   // radius (x height): a half sphere as tall as its radius
      const r = n[0] ?? 0.5;
      return { kind: SHAPE.dome, w: r * 2, h: n[1] ?? r, d: r * 2, color };
    }
    case 'capsule': {   // radius x height (the whole, ends included)
      const r = n[0] ?? 0.25;
      return { kind: SHAPE.capsule, w: r * 2, h: Math.max(r * 2, n[1] ?? r * 4), d: r * 2, color };
    }
    case 'pyramid': {
      const b = n[0] ?? 1;
      return { kind: SHAPE.pyramid, w: b, h: n[1] ?? b, d: b, color };
    }
    case 'plane': {
      const w = n[0] ?? 10;
      return { kind: SHAPE.plane, w, h: 0, d: n[1] ?? w, color };
    }
  }
  return null;
}

/** What is wrong with a shape string (null: nothing). */
export function shapeProblem(spec: string): string | null {
  if (parseShape(spec)) return null;
  const s = spec.trim();
  const head = s.split(':')[0].trim();
  if (!Object.hasOwn(SHAPE_WORDS, head.toLowerCase())) return `"${s}" is not a shape: there is no shape "${head}". Use ${SHAPE_FORMS}.`;
  return `"${s}": write the size as numbers and the colour as a name, such as ${SHAPE_FORMS}.`;
}

// --- rotations (shared, so that the run session's picking and the window's drawing agree) -------------------------------------

export const DEG = Math.PI / 180;

/** A 3x3 rotation, row by row: R = Yaw * Pitch * Roll (roll applied first). */
export function rotation(yaw: number, pitch: number, roll: number): number[] {
  const cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG);
  const cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG);
  const cr = Math.cos(roll * DEG), sr = Math.sin(roll * DEG);
  // Yaw: x' = x cy + z sy, z' = -x sy + z cy.  Pitch: y' = y cp + z sp, z' = -y sp + z cp.  Roll: x' = x cr - y sr, y' = x sr + y cr.
  const Y = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const P = [1, 0, 0, 0, cp, sp, 0, -sp, cp];
  const R = [cr, -sr, 0, sr, cr, 0, 0, 0, 1];
  return mul3(mul3(Y, P), R);
}

export function mul3(a: readonly number[], b: readonly number[]): number[] {
  const o = new Array<number>(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}

export function apply3(m: readonly number[], x: number, y: number, z: number): [number, number, number] {
  return [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
}

/** The transpose (the inverse of a rotation). */
export function transpose3(m: readonly number[]): number[] {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

/** The camera's view rotation: world (minus the camera's position) to view space, where the camera looks along +Z. */
export function viewRotation(yaw: number, pitch: number): number[] {
  return transpose3(rotation(yaw, pitch, 0));
}

/** The focal length in px for a screen `h` px tall and a vertical field of view in degrees. */
export function focal(h: number, fov: number): number {
  return (h / 2) / Math.tan(Math.max(10, Math.min(170, fov)) * DEG / 2);
}
