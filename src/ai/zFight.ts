// The flicker check of Ask AI ("Check for flickering surfaces"): z-fighting in a Game3DView. Two surfaces in the same plane
// that overlap have the same depth at every pixel, so which one shows changes from frame to frame and with the camera: the
// texture flickers or shows stripes (live 2026-12-07: roads on the land plane at the same Y, cars on the road). VibeBasic runs
// a copy of the game, reads every object's place and size, and finds the faces that lie on each other: flat tops and bottoms
// (the tops of planes, boxes and cylinders, level ones only) and the sides of boxes turned a multiple of 90 degrees. Faces that face each
// other (a box standing on another) cannot be seen, so only faces that face the same way count.
import type { Backend } from '../backend/backend';
import type { Project } from '../model/types';
import { openTry, settle } from './tryRun';

/** An object as the check reads it: the place of its centre (X, Z), its bottom and top, its size and its turn (degrees). */
export interface Obj3 { name: string; shape: string; x: number; z: number; bottom: number; top: number; w: number; d: number;
  yaw: number; pitch: number; roll: number }

/** Faces closer than this (world units) count as the same plane. */
export const SAME_PLANE = 0.01;
/** How far apart the AI is told to keep surfaces that lie on each other. */
export const GAP = 0.02;
/** The most pairs a report names. */
const MAX_PAIRS = 6;

export interface ZPair { a: string; b: string; text: string }

const level = (o: Obj3): boolean => Math.abs(o.pitch % 180) < 1 && Math.abs(o.roll % 180) < 1;
const right = (yaw: number): boolean => { const r = ((yaw % 90) + 90) % 90; return r < 1 || r > 89; };
const r2 = (n: number): number => Math.round(n * 100) / 100;

/** The corners of an object's footprint (x, z), turned by its yaw. */
function corners(o: Obj3): [number, number][] {
  const a = o.yaw * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), hw = o.w / 2, hd = o.d / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [o.x + u * c + v * s, o.z - u * s + v * c] as [number, number]);
}
/** Whether two footprints overlap by more than a sliver (separating axes of the two rectangles). */
function overlaps(a: Obj3, b: Obj3): boolean {
  const pa = corners(a), pb = corners(b);
  for (const p of [pa, pb]) for (let i = 0; i < 2; i++) {
    const [x1, z1] = p[i], [x2, z2] = p[i + 1];
    const len = Math.hypot(x2 - x1, z2 - z1) || 1, nx = -(z2 - z1) / len, nz = (x2 - x1) / len;
    const proj = (q: [number, number][]) => q.map(([x, z]) => x * nx + z * nz);
    const qa = proj(pa), qb = proj(pb);
    if (Math.min(Math.max(...qa), Math.max(...qb)) - Math.max(Math.min(...qa), Math.min(...qb)) <= SAME_PLANE) return false;
  }
  return true;
}
/** An overlap of two intervals by more than a sliver. */
const span = (a0: number, a1: number, b0: number, b1: number): boolean => Math.min(a1, b1) - Math.max(a0, b0) > SAME_PLANE;

const FLAT = new Set(['plane', 'box', 'bevel', 'cylinder']);
const SIDED = new Set(['box', 'bevel']);

/** The pairs of objects whose faces lie on each other, facing the same way. */
export function zFightPairs(objs: readonly Obj3[]): ZPair[] {
  const out: ZPair[] = [];
  const list = objs.filter(o => FLAT.has(o.shape) && o.w > 0 && o.d > 0);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    // level faces: the tops (a plane's only face is its top); bottoms face the ground, which the camera is above
    if (level(a) && level(b) && overlaps(a, b)) {
      if (Math.abs(a.top - b.top) < SAME_PLANE) {
        const y = a.top, which = 'top';
        const upper = a.w * a.d <= b.w * b.d ? a : b;   // the smaller one usually lies on the bigger one (a road on the ground)
        out.push({ a: a.name, b: b.name, text: `"${a.name}" (${a.shape}) and "${b.name}" (${b.shape}) have their ${which} at the same height (Y ${r2(y)})`
          + ` where they overlap. Raise the one that should show${upper.shape === 'plane' ? ` (${upper.name}.Y = ${r2(upper.top + GAP)})` : ''} or move them apart.` });
        continue;
      }
    }
    // sides of boxes that are not turned (or turned a multiple of 90 degrees)
    if (SIDED.has(a.shape) && SIDED.has(b.shape) && level(a) && level(b) && right(a.yaw) && right(b.yaw) && span(a.bottom, a.top, b.bottom, b.top)) {
      const box = (o: Obj3) => { const q = Math.round(o.yaw / 90) % 2 !== 0; const hx = (q ? o.d : o.w) / 2, hz = (q ? o.w : o.d) / 2;
        return { x0: o.x - hx, x1: o.x + hx, z0: o.z - hz, z1: o.z + hz }; };
      const p = box(a), q = box(b);
      const sideX = [p.x0, p.x1].find((x, k) => Math.abs(x - [q.x0, q.x1][k]) < SAME_PLANE);
      const sideZ = [p.z0, p.z1].find((z, k) => Math.abs(z - [q.z0, q.z1][k]) < SAME_PLANE);
      if ((sideX !== undefined && span(p.z0, p.z1, q.z0, q.z1)) || (sideZ !== undefined && span(p.x0, p.x1, q.x0, q.x1))) {
        const where = sideX !== undefined ? `X ${r2(sideX)}` : `Z ${r2(sideZ!)}`;
        out.push({ a: a.name, b: b.name, text: `"${a.name}" and "${b.name}" (boxes) have a side in the same place (${where}) where they overlap.`
          + ` Move one ${GAP} in or out, or make them one box.` });
      }
    }
  }
  return out;
}

/** What the model hears about the pairs (the first few, and how many more). */
export function zFightText(pairs: readonly ZPair[]): string {
  const more = pairs.length - MAX_PAIRS;
  return 'Flickering surfaces (z-fighting): VibeBasic ran the game and found faces that lie exactly on each other, so the renderer cannot'
    + ' tell which is in front and the texture flickers:\n' + pairs.slice(0, MAX_PAIRS).map(p => `- ${p.text}`).join('\n')
    + (more > 0 ? `\n- ... and ${more} more ${more === 1 ? 'pair' : 'pairs'} like these.` : '')
    + `\nKeep surfaces that lie on each other at least ${GAP} apart (the ground at Y 0, roads one way at ${GAP}, the roads that cross them at ${2 * GAP}, markings at ${3 * GAP}),`
    + ' and do not let boxes share a face.';
}

/** Flat things on the ground thinner than this (world units) break up into blinking dots a little way off at 640 x 480. */
export const THIN = 0.5;

/** The instruction Ask AI adds when the flicker check is ticked. */
export const ZFIGHT_INSTRUCTION = `Avoid flickering surfaces (z-fighting) in the 3D view: never put two surfaces in the same plane where they overlap. Layer flat things that lie on each other at least ${GAP} apart in Y (ground 0, roads one way ${GAP}, the roads that cross them ${2 * GAP}, markings ${3 * GAP}: crossing roads at the same Y flicker where they cross), and do not let boxes share a side, top or bottom face.`
  + ' Keep Wobble and Dither on: the slight jitter of corners snapped to whole pixels and the dot pattern of the colours are the'
  + ` PlayStation look this renderer is made for (turn them off only when the request asks for a steady, smooth picture). Flat markings thinner than ${THIN}`
  + ' break up and shimmer in the distance, and a FogStart close to the ViewDistance makes things pop in at the horizon (FogStart about half the ViewDistance).';

/** The 3D view's settings that matter for flicker, as the game has them while it runs. */
export interface View3 { wobble: boolean; dither: boolean; viewDistance: number; fogStart: number }

/** The other causes of flicker the check finds (not faces on each other): settings and thin markings. */
export function flickerHints(objs: readonly Obj3[], view: View3 | null, viewName = 'Game3D1'): string[] {
  const out: string[] = [];
  if (view?.wobble) out.push(`${viewName}.Wobble is True: corners snap to whole pixels, so the ground and the models jitter as the camera moves. Set ${viewName}.Wobble = False for a steady picture.`);
  if (view?.dither) out.push(`${viewName}.Dither is True: the dot pattern of the colours crawls as the camera moves. Set ${viewName}.Dither = False for smooth colours.`);
  if (view && view.viewDistance > 0 && view.fogStart > view.viewDistance * 0.8) {
    out.push(`${viewName}.FogStart (${r2(view.fogStart)}) is close to ${viewName}.ViewDistance (${r2(view.viewDistance)}): far objects pop in at the horizon instead of fading in. Set FogStart to about ${Math.round(view.viewDistance / 2)}.`);
  }
  const thin = objs.filter(o => (o.shape === 'plane' || (o.shape === 'box' && o.top - o.bottom < THIN)) && level(o) && Math.min(o.w, o.d) < THIN && Math.min(o.w, o.d) > 0);
  if (thin.length) {
    out.push(`${thin.length} flat ${thin.length === 1 ? 'thing is' : 'things are'} thinner than ${THIN} (${thin.slice(0, 4).map(o => `"${o.name}" ${r2(o.w)} x ${r2(o.d)}`).join(', ')}${thin.length > 4 ? ', ...' : ''}):`
      + ` seen from low down they break up into blinking dots a little way off. Make them at least ${THIN} wide, or fewer and bigger.`);
  }
  return out;
}
/** What the model hears about the other causes. */
export const flickerHintsText = (hints: readonly string[]): string =>
  'No surfaces lie on each other, but VibeBasic found other things that make the 3D view flicker or shimmer:\n' + hints.map(x => `- ${x}`).join('\n');
/** Whether a request is about flicker (then the other causes count as problems to fix, not only notes). */
export const asksAboutFlicker = (prompt: string): boolean => /flicker|flimr|shimmer|jitter|z-?fight|stripe|blink|glitter|glitch/i.test(prompt);

const MARK = '\u0001';
const num = (s: string | undefined): number => { const n = Number(String(s ?? '').trim().replace(',', '.')); return Number.isFinite(n) ? n : 0; };

/** Runs a copy of the game a moment and reads its objects; null when the form has no Game3DView or the run failed. */
export async function readObjects3d(project: Project, base: Backend, doc: Document, formName: string, o: { signal?: AbortSignal; warmupMs?: number } = {}): Promise<Obj3[] | null> {
  return (await readScene3d(project, base, doc, formName, o))?.objects ?? null;
}

/** As readObjects3d, with the view's settings (null when they could not be read) and its name. */
export async function readScene3d(project: Project, base: Backend, doc: Document, formName: string, o: { signal?: AbortSignal; warmupMs?: number } = {}): Promise<{ objects: Obj3[]; view: View3 | null; viewName: string } | null> {
  const p: Project = structuredClone(project);
  const form = p.forms.find(f => f.name.toLowerCase() === formName.toLowerCase());
  const viewOf = form?.controls.find(c => c.type === 'Game3DView');
  if (!form || !viewOf) return null;
  p.startupForm = form.name;
  let lines: string[] | null = null;
  const t = openTry(p, base, doc, { noPaint: true, onPrint: text => { if (text.startsWith(MARK)) lines?.push(text.slice(1)); } });
  try {
    try { await t.session.start(); } catch { /* an error comes through onBreak */ }
    await settle(o.warmupMs ?? 800);
    if (o.signal?.aborted || t.found()) return null;
    lines = [];
    const g = `${form.name}.${viewOf.name}`;
    // a one-line If would take the Next into it: every object is printed, with whether it is shown and on its own (no parent)
    await t.session.immediate(`For Each vbZf In ${g}.Objects(): Debug.Print Chr(1); vbZf.Name; Chr(9); vbZf.Shape;`
      + ' Chr(9); vbZf.X; Chr(9); vbZf.Z; Chr(9); vbZf.Bottom; Chr(9); vbZf.Top; Chr(9); vbZf.Width; Chr(9); vbZf.Depth; Chr(9); vbZf.Yaw; Chr(9); vbZf.Pitch; Chr(9); vbZf.Roll;'
      + ' Chr(9); vbZf.Visible; Chr(9); (vbZf.Parent Is Nothing): Next').catch(() => '');
    const objLines = lines;
    lines = [];
    await t.session.immediate(`Debug.Print Chr(1); ${g}.Wobble; Chr(9); ${g}.Dither; Chr(9); ${g}.ViewDistance; Chr(9); ${g}.FogStart`).catch(() => '');
    const v = (lines[0] ?? '').replace(/\r?\n$/, '').split('\t').map(x => x.trim());
    const view: View3 | null = v.length >= 4 ? { wobble: /true/i.test(v[0]), dither: /true/i.test(v[1]), viewDistance: num(v[2]), fogStart: num(v[3]) } : null;
    const objects = objLines.map(l => l.replace(/\r?\n$/, '').split('\t').map(s => s.trim())).filter(f => /true/i.test(f[11] ?? '') && /true/i.test(f[12] ?? '')).map(f => {
      return { name: f[0], shape: f[1].toLowerCase(), x: num(f[2]), z: num(f[3]), bottom: num(f[4]), top: num(f[5]), w: num(f[6]), d: num(f[7]), yaw: num(f[8]), pitch: num(f[9]), roll: num(f[10]) };
    });
    return { objects, view, viewName: viewOf.name };
  } finally { t.dispose(); }
}
