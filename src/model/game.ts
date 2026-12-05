// GameView (VibeBasic's own 2D game control): what the run session and the form window share.
//
// The run session owns the game (gameControl.ts): sprites, the camera, input and the per-tick draw list. After every tick it sends one
// frame, the whole visible state, as the prop `GameFrame` (a JSON string, replaced, never appended: a frame that the window did not get
// before the next one is simply skipped). Pictures are sent once, as the list `GameImages` (data URLs), and a frame names them by index.
//
// A sprite's look is a string a program can write without any picture file:
//   "rect:40x20:red"  "box:40:#ff8800"     a rectangle (W x H, or one side), any CSS colour name, #rgb / #rrggbb or a VB colour number
//   "circle:16:yellow"                       a circle of radius 16
//   "ellipse:40x20:blue"                     an ellipse
//   "text:Hello:24:white"                    text (size in px, colour)
//   "🚀" or any other short text             an emoji or text, 32 px
//   "ship.png"                               a picture file (relative to App.Path), or a Picture object
// Colours and sizes in a look are only its starting values: Color, Width, Height, Text and Size can be changed later.

import { vbColorToCss } from './colors';

/** One sprite in a frame: [id, kind, x, y, w, h, angle (deg), alpha (0-1), flags, color (CSS), extra].
 *  x, y: the centre, in world px (in screen px when FIXED). extra: the text (TEXT), or [image, frame, frameW, frameH] (IMAGE). */
export type FrameSprite = [number, number, number, number, number, number, number, number, number, string, string | number[] | 0];

export const KIND = { rect: 0, ellipse: 1, text: 2, image: 3 } as const;
export const FLAG = { flipX: 1, flipY: 2, fixed: 4, outline: 8 } as const;

/** Screen drawing of one tick (screen px): text, line, rect, circle. */
export type DrawOp =
  | ['t', number, number, string, string, number]
  | ['l', number, number, number, number, string, number]
  | ['r', number, number, number, number, string, number]
  | ['c', number, number, number, string, number];

export interface GameFrame {
  /** The session's clock (ms) when the tick ended: the window spaces its frames by it. */
  t: number;
  /** The tick number; a jump of more than one tells the window it missed frames. */
  n: number;
  /** Camera: the world point at the top left of the view, and the zoom. */
  cam: [number, number, number];
  /** The logical screen size (the program's coordinates; the window scales it to the control). */
  scr: [number, number];
  /** Sprites, back to front. */
  s: FrameSprite[];
  d: DrawOp[];
}

export function encodeFrame({ t, n, cam, scr, s, d }: GameFrame): string {
  return JSON.stringify({ t, n, cam, scr, s, d });
}

/** A canonical frame's serialized scene, with its leading timing and sequence fields removed. */
export function frameSceneKey(frame: unknown): string | null {
  if (typeof frame !== 'string' || !frame.startsWith('{"t":')) return null;
  const timeEnd = frame.indexOf(',');
  const sequenceEnd = frame.indexOf(',', timeEnd + 1);
  if (!frame.startsWith(',"n":', timeEnd) || !frame.startsWith(',"cam":', sequenceEnd)) return null;
  return '{' + frame.slice(sequenceEnd + 1);
}

export function decodeFrame(s: unknown): GameFrame | null {
  if (typeof s !== 'string' || s === '') return null;
  try { return JSON.parse(s) as GameFrame; } catch { return null; }
}

/** A parsed look. */
export interface Look { kind: number; w: number; h: number; color: string; text: string; size: number; file: string | null }

const COLOR_RE = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]+)$/i;
const SIZE_RE = /^(\d+(?:\.\d+)?)(?:x(\d+(?:\.\d+)?))?$/i;
const PICTURE_RE = /\.(png|gif|jpe?g|bmp|webp|svg)$/i;

/** A colour in a look: a CSS name or #rgb / #rrggbb, or a VB colour number (`"circle:8:" & RGB(255, 0, 0)` gives "circle:8:255"). */
function color(s: string | undefined, def: string): string {
  const t = (s ?? '').trim();
  if (/^-?\d+$/.test(t)) return vbColorToCss(Number(t));
  if (/^&H[0-9a-f]+&?$/i.test(t)) return vbColorToCss(parseInt(t.replace(/^&H|&$/gi, ''), 16));
  return COLOR_RE.test(t) ? t : def;
}

/** Parses a look string; a picture file name gives kind IMAGE with `file` set (its size comes from the picture). */
export function parseLook(spec: string): Look {
  const s = spec.trim();
  const parts = s.split(':');
  const head = parts[0].toLowerCase();
  const size = (i: number, dw: number, dh = dw): [number, number] => {
    const m = SIZE_RE.exec((parts[i] ?? '').trim());
    if (!m) return [dw, dh];
    const w = Number(m[1]);
    return [w, m[2] !== undefined ? Number(m[2]) : w];
  };
  if (parts.length > 1 && (head === 'rect' || head === 'box' || head === 'square')) {
    const [w, h] = size(1, 32);
    return { kind: KIND.rect, w, h, color: color(parts[2], 'white'), text: '', size: 0, file: null };
  }
  if (parts.length > 1 && head === 'circle') {
    const [r] = size(1, 16);
    return { kind: KIND.ellipse, w: r * 2, h: r * 2, color: color(parts[2], 'white'), text: '', size: 0, file: null };
  }
  if (parts.length > 1 && head === 'ellipse') {
    const [w, h] = size(1, 32, 16);
    return { kind: KIND.ellipse, w, h, color: color(parts[2], 'white'), text: '', size: 0, file: null };
  }
  if (parts.length > 1 && head === 'text') {
    const n = Number(parts[2]);
    return { kind: KIND.text, w: 0, h: 0, color: color(parts[3], 'white'), text: parts[1], size: n > 0 ? n : 24, file: null };
  }
  if (PICTURE_RE.test(s) && !/\s/.test(s.slice(-6))) return { kind: KIND.image, w: 0, h: 0, color: '', text: '', size: 0, file: s };
  return { kind: KIND.text, w: 0, h: 0, color: 'white', text: s, size: 32, file: null };
}

/** The size text takes (a measure that works without a canvas: the window draws it centred on the same box). */
export function textBox(text: string, size: number): [number, number] {
  let units = 0;
  for (const ch of text) units += (ch.codePointAt(0) ?? 0) > 0x2000 ? 1.2 : 0.6;   // emoji and symbols are about square
  return [Math.max(1, units * size), size * 1.2];
}
