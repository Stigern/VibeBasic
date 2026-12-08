// The Game3DView's renderer: a small software rasterizer with the look of 1990s console 3D (PlayStation 1 style).
//
// It draws into a 32-bit pixel buffer of the game's own low resolution (640 x 480 by default), which the window scales up with sharp
// pixels. What gives the look:
//   - textures are mapped without perspective correction (affine), so they swim a little on large polygons;
//   - with Wobble, vertices snap to whole pixels, so models jitter slightly as they move;
//   - with Dither, colours are cut to 15 bits (5 per channel) through a 4 x 4 ordered dither;
//   - lighting is per vertex (Gouraud), with one directional light and an ambient level;
//   - distance fog fades everything into the sky colour, and nothing past the view distance is drawn.
//   - textures are cut to 5 bits a channel (with Dither), and an object's Blend picks one of the four PlayStation
//     semi-transparency modes (half, add, subtract, quarter).
// Unlike the real hardware it keeps a depth buffer, so objects never show through each other.
// Pure: no DOM. The window (game3dView.ts) gives it the textures as pixels and puts the buffer on a canvas.

import { heightmap, groundColor, WATER_RGB } from '../model/terrain3d';
import { rng } from '../model/generate3d';
import { BLEND, ENV, FLAG3D, SHAPE, apply3, blendOf, focal, mul3, rotation, viewRotation, type FrameObject } from '../model/game3d';

/** A texture: pixels as in an ImageData's 32-bit view (little endian: 0xAABBGGRR). */
export interface Texture { w: number; h: number; px: Uint32Array }

/** A view of the scene to draw (a frame, maybe between two frames). */
export interface View3D {
  cam: readonly number[];
  env: readonly number[];
  objects: readonly FrameObject[];
}

interface Mesh {
  pos: Float32Array;
  nrm: Float32Array;
  uv: Float32Array;
  tri: Uint16Array;
  /** Per triangle: the size its u and v run across (0 x, 1 y, 2 z, 3 around: pi * x), for texture tiling. */
  axes: Uint8Array;
  /** Per vertex: its own colour (0-1 RGB), times the object's (terrain). */
  col?: Float32Array;
}

// --- meshes of the unit shapes (a 1 x 1 x 1 box around the origin; a sphere of radius 0.5 ...) -------------------------------

class MeshBuilder {
  p: number[] = []; n: number[] = []; uv: number[] = []; t: number[] = []; ax: number[] = [];
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v);
    return this.p.length / 3 - 1;
  }
  /** A triangle, turned so that it faces the way its vertex normals point (front: counter-clockwise seen from outside). */
  tri(a: number, b: number, c: number, ua: number, va: number): void {
    const P = this.p, N = this.n;
    const ex = P[b * 3] - P[a * 3], ey = P[b * 3 + 1] - P[a * 3 + 1], ez = P[b * 3 + 2] - P[a * 3 + 2];
    const fx = P[c * 3] - P[a * 3], fy = P[c * 3 + 1] - P[a * 3 + 1], fz = P[c * 3 + 2] - P[a * 3 + 2];
    const gx = ey * fz - ez * fy, gy = ez * fx - ex * fz, gz = ex * fy - ey * fx;
    if (Math.abs(gx) + Math.abs(gy) + Math.abs(gz) < 1e-9) return;   // a pole's sliver
    const nx = N[a * 3] + N[b * 3] + N[c * 3], ny = N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1], nz = N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2];
    if (gx * nx + gy * ny + gz * nz < 0) this.t.push(a, c, b); else this.t.push(a, b, c);
    this.ax.push(ua, va);
  }
  quad(a: number, b: number, c: number, d: number, ua: number, va: number): void { this.tri(a, b, c, ua, va); this.tri(a, c, d, ua, va); }
  done(): Mesh {
    return { pos: new Float32Array(this.p), nrm: new Float32Array(this.n), uv: new Float32Array(this.uv), tri: new Uint16Array(this.t), axes: new Uint8Array(this.ax) };
  }
}

/** A face of a box: its normal, the directions u and v run (v runs down the texture), the axes they cross. */
const BOX_FACES: [number[], number[], number[], number, number][] = [
  [[1, 0, 0], [0, 0, 1], [0, -1, 0], 2, 1],
  [[-1, 0, 0], [0, 0, -1], [0, -1, 0], 2, 1],
  [[0, 0, 1], [-1, 0, 0], [0, -1, 0], 0, 1],
  [[0, 0, -1], [1, 0, 0], [0, -1, 0], 0, 1],
  [[0, 1, 0], [1, 0, 0], [0, 0, -1], 0, 2],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1], 0, 2],
];

function gridFace(m: MeshBuilder, c: number[], n: number[], du: number[], dv: number[], su: number, sv: number, ua: number, va: number): void {
  const first = m.p.length / 3;
  for (let j = 0; j <= sv; j++) for (let i = 0; i <= su; i++) {
    const a = i / su - 0.5, b = j / sv - 0.5;
    m.v(c[0] + du[0] * a + dv[0] * b, c[1] + du[1] * a + dv[1] * b, c[2] + du[2] * a + dv[2] * b, n[0], n[1], n[2], i / su, j / sv);
  }
  for (let j = 0; j < sv; j++) for (let i = 0; i < su; i++) {
    const k = first + j * (su + 1) + i;
    m.quad(k, k + 1, k + su + 2, k + su + 1, ua, va);
  }
}

function boxMesh(seg: number[]): Mesh {
  const m = new MeshBuilder();
  for (const [n, du, dv, ua, va] of BOX_FACES) gridFace(m, n.map(x => x / 2), n, du, dv, seg[ua], seg[va], ua, va);
  return m.done();
}

function planeMesh(sx: number, sz: number): Mesh {
  const m = new MeshBuilder();
  gridFace(m, [0, 0, 0], [0, 1, 0], [1, 0, 0], [0, 0, -1], sx, sz, 0, 2);
  return m.done();
}

const SEG = 12;

function sphereMesh(): Mesh {
  const m = new MeshBuilder(), R = 8;
  for (let j = 0; j <= R; j++) for (let i = 0; i <= SEG; i++) {
    const th = i / SEG * Math.PI * 2, ph = j / R * Math.PI;
    const x = Math.sin(ph) * Math.sin(th), y = Math.cos(ph), z = Math.sin(ph) * Math.cos(th);
    m.v(x / 2, y / 2, z / 2, x, y, z, i / SEG, j / R);
  }
  for (let j = 0; j < R; j++) for (let i = 0; i < SEG; i++) {
    const k = j * (SEG + 1) + i;
    m.quad(k, k + 1, k + SEG + 2, k + SEG + 1, 3, 1);
  }
  return m.done();
}

function cap(m: MeshBuilder, y: number, ny: number): void {
  const c = m.v(0, y, 0, 0, ny, 0, 0.5, 0.5);
  const first = m.p.length / 3;
  for (let i = 0; i <= SEG; i++) {
    const th = i / SEG * Math.PI * 2, x = Math.sin(th) / 2, z = Math.cos(th) / 2;
    m.v(x, y, z, 0, ny, 0, x + 0.5, 0.5 - z);
  }
  for (let i = 0; i < SEG; i++) m.tri(c, first + i, first + i + 1, 0, 2);
}

function cylinderMesh(cone: boolean): Mesh {
  const m = new MeshBuilder();
  const first = m.p.length / 3;
  for (let i = 0; i <= SEG; i++) {
    const th = i / SEG * Math.PI * 2, s = Math.sin(th), c = Math.cos(th);
    const k = cone ? 1 / Math.hypot(1, 0.5) : 1;
    const nx = s * k, ny = cone ? 0.5 * k : 0, nz = c * k;
    if (cone) { const tm = (i + 0.5) / SEG * Math.PI * 2; m.v(0, 0.5, 0, Math.sin(tm) * k, ny, Math.cos(tm) * k, (i + 0.5) / SEG, 0); }
    else m.v(s / 2, 0.5, c / 2, nx, ny, nz, i / SEG, 0);
    m.v(s / 2, -0.5, c / 2, nx, ny, nz, i / SEG, 1);
  }
  for (let i = 0; i < SEG; i++) {
    const k = first + i * 2;
    if (cone) m.tri(k, k + 1, k + 3, 3, 1);
    else m.quad(k, k + 1, k + 3, k + 2, 3, 1);
  }
  if (!cone) cap(m, 0.5, 1);
  cap(m, -0.5, -1);
  return m.done();
}

function pyramidMesh(): Mesh {
  const m = new MeshBuilder();
  const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];   // x, z
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % 4];
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, l = Math.hypot(mx * 2, 0.5, mz * 2);   // the face's normal: out, and half as much up
    const nx = mx * 2 / l, ny = 0.5 / l, nz = mz * 2 / l;
    const a = m.v(ax, -0.5, az, nx, ny, nz, 0, 1), b = m.v(bx, -0.5, bz, nx, ny, nz, 1, 1), t = m.v(0, 0.5, 0, nx, ny, nz, 0.5, 0);
    m.tri(a, b, t, mx !== 0 ? 2 : 0, 1);
  }
  const b = corners.map(([x, z]) => m.v(x, -0.5, z, 0, -1, 0, x + 0.5, z + 0.5));
  m.quad(b[0], b[1], b[2], b[3], 0, 2);
  return m.done();
}

/** A flat face of corners (in order around it) with one normal: a triangle fan, its texture laid across axes ua and va. */
function flatFace(m: MeshBuilder, pts: number[][], ua: number, va: number): void {
  const [a, b, c] = pts;
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  // outward: away from the middle of the unit box
  const mx = pts.reduce((t, q) => t + q[0], 0), my = pts.reduce((t, q) => t + q[1], 0), mz = pts.reduce((t, q) => t + q[2], 0);
  if (nx * mx + ny * my + nz * mz < 0) { nx = -nx; ny = -ny; nz = -nz; }
  const l = Math.hypot(nx, ny, nz) || 1;
  const uv = (q: number[]) => [[q[0], q[1], q[2]][ua] + 0.5, 0.5 - [q[0], q[1], q[2]][va]];
  const ids = pts.map(q => { const [u, v] = uv(q); return m.v(q[0], q[1], q[2], nx / l, ny / l, nz / l, u, v); });
  for (let i = 1; i + 1 < ids.length; i++) m.tri(ids[0], ids[i], ids[i + 1], ua, va);
}

/** A wedge: full height at the back (-Z), sloping down to nothing at the front (+Z). 5 faces. */
function wedgeMesh(): Mesh {
  const m = new MeshBuilder();
  const h = 0.5;
  flatFace(m, [[-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]], 0, 2);   // bottom
  flatFace(m, [[-h, -h, -h], [-h, h, -h], [h, h, -h], [h, -h, -h]], 0, 1);   // back
  flatFace(m, [[-h, h, -h], [-h, -h, h], [h, -h, h], [h, h, -h]], 0, 2);     // slope
  flatFace(m, [[-h, -h, -h], [-h, -h, h], [-h, h, -h]], 2, 1);               // sides
  flatFace(m, [[h, -h, -h], [h, h, -h], [h, -h, h]], 2, 1);
  return m.done();
}

/** Rows of a round shape around Y, from the top down: [y, radius, normal y, normal out]; `SEG` or `n` around. */
function lathe(rows: number[][], n: number, bottomCap: boolean): Mesh {
  const m = new MeshBuilder();
  for (let j = 0; j < rows.length; j++) for (let i = 0; i <= n; i++) {
    const th = i / n * Math.PI * 2, [y, r, ny, no] = rows[j];
    m.v(Math.sin(th) * r, y, Math.cos(th) * r, Math.sin(th) * no, ny, Math.cos(th) * no, i / n, j / (rows.length - 1));
  }
  for (let j = 0; j + 1 < rows.length; j++) for (let i = 0; i < n; i++) {
    const k = j * (n + 1) + i;
    m.quad(k, k + 1, k + n + 2, k + n + 1, 3, 1);
  }
  if (bottomCap) {
    const c = m.v(0, -0.5, 0, 0, -1, 0, 0.5, 0.5), first = m.p.length / 3;
    for (let i = 0; i <= n; i++) { const th = i / n * Math.PI * 2; m.v(Math.sin(th) / 2, -0.5, Math.cos(th) / 2, 0, -1, 0, Math.sin(th) / 2 + 0.5, 0.5 - Math.cos(th) / 2); }
    for (let i = 0; i < n; i++) m.tri(c, first + i, first + i + 1, 0, 2);
  }
  return m.done();
}

/** A dome: the top half of a sphere on its flat side (base at -0.5, top at +0.5), 12 around and 3 rings. */
function domeMesh(): Mesh {
  const rows = [0, 1, 2, 3].map(j => { const ph = j / 3 * Math.PI / 2; return [Math.cos(ph) - 0.5, Math.sin(ph) / 2, Math.cos(ph), Math.sin(ph)]; });
  return lathe(rows, SEG, true);
}

/** A capsule: a cylinder with half spheres at its ends, 8 around. `ry`: the ends' height in unit space (their radius over the height). */
function capsuleMesh(ry: number): Mesh {
  const end = [0, 1, 2].map(j => { const ph = j / 2 * Math.PI / 2; return [Math.cos(ph), Math.sin(ph)]; });   // pole, middle, equator
  const rows = [
    ...end.map(([c, si]) => [0.5 - ry + ry * c, si / 2, c, si]),
    ...[...end].reverse().map(([c, si]) => [-0.5 + ry - ry * c, si / 2, -c, si]),
  ];
  return lathe(rows, 8, false);
}

/** A box with its edges cut once (`a`: the cut on each axis, in unit space): 6 faces, 12 edge faces, 8 corner triangles. */
function bevelMesh(a: number[]): Mesh {
  const m = new MeshBuilder();
  const at = (s: number[], axis: number): number[] => s.map((v, i) => (i === axis ? v * 0.5 : v * (0.5 - a[i])));
  const signs = [-1, 1];
  for (let axis = 0; axis < 3; axis++) for (const sa of signs) {
    const [u, v] = [0, 1, 2].filter(i => i !== axis);
    const corner = (su: number, sv: number) => { const s = [0, 0, 0]; s[axis] = sa; s[u] = su; s[v] = sv; return at(s, axis); };
    flatFace(m, [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], u, v);
  }
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
    const k = 3 - i - j;   // the axis the edge runs along
    for (const si of signs) for (const sj of signs) {
      const pt = (sk: number, axis: number) => { const s = [0, 0, 0]; s[i] = si; s[j] = sj; s[k] = sk; return at(s, axis); };
      flatFace(m, [pt(-1, i), pt(1, i), pt(1, j), pt(-1, j)], k, i === 1 || j === 1 ? 1 : (k === 0 ? 2 : 0));
    }
  }
  for (const sx of signs) for (const sy of signs) for (const sz of signs) flatFace(m, [at([sx, sy, sz], 0), at([sx, sy, sz], 1), at([sx, sy, sz], 2)], 0, 1);
  return m.done();
}

/** How much a bevel cuts: a tenth of the smallest side, at least a little. */
const BEVEL = 0.15;
const q = (v: number, steps: number) => Math.round(v * steps) / steps;

/** The meshes made so far: a shape's by a number made of the shape and its pieces (looked up for every object of every frame),
 *  a terrain's by its key. */
const meshes = new Map<number | string, Mesh>();
/** Pieces of about 2 units (as console games cut big polygons): textures swim less and near-plane clipping stays small. */
const segs = (size: number): number => Math.max(1, Math.min(40, Math.ceil(size / 2)));
const SEGS = 41;

/** The mesh of an object's shape; boxes and planes are cut into pieces (segs). */
export function meshOf(kind: number, w: number, h: number, d: number): Mesh | null {
  let key: number;
  let make: () => Mesh;
  switch (kind) {
    case SHAPE.box: { const s = [segs(w), segs(h), segs(d)]; key = s[0] + SEGS * (s[1] + SEGS * s[2]); make = () => boxMesh(s); break; }
    case SHAPE.plane: { const sx = segs(w), sz = segs(d); key = -(sx + SEGS * sz); make = () => planeMesh(sx, sz); break; }
    case SHAPE.sphere: key = -1e6; make = sphereMesh; break;
    case SHAPE.cylinder: key = -1e6 - 1; make = () => cylinderMesh(false); break;
    case SHAPE.cone: key = -1e6 - 2; make = () => cylinderMesh(true); break;
    case SHAPE.pyramid: key = -1e6 - 3; make = pyramidMesh; break;
    case SHAPE.wedge: key = -1e6 - 4; make = wedgeMesh; break;
    case SHAPE.dome: key = -1e6 - 5; make = domeMesh; break;
    case SHAPE.capsule: {   // the ends stay round: their height follows the width (quantised, so a few meshes serve all sizes)
      const ry = q(Math.min(0.5, w / 2 / Math.max(1e-6, h)), 16);
      key = -2e6 - Math.round(ry * 16); make = () => capsuleMesh(ry); break;
    }
    case SHAPE.bevel: {   // the cut is the same distance on every axis
      const c = BEVEL * Math.min(w, h, d);
      const a = [w, h, d].map(x => q(Math.min(0.25, c / Math.max(1e-6, x)), 40));
      const [i0, i1, i2] = a.map(x => Math.round(x * 40));   // 0 to 10 each
      key = -3e6 - (i0 + 11 * (i1 + 11 * i2)); make = () => bevelMesh(a); break;
    }
    default: return null;
  }
  let m = meshes.get(key);
  if (!m) { m = make(); meshes.set(key, m); }
  return m;
}

/** A terrain's mesh (model/terrain3d.ts): its grid in a unit square, heights 0 (Y) to 1, coloured by height and steepness, and
 *  its water. `aspect` is its height over its width (the steepness of its slopes). */
export function terrainMesh(key: string, aspect: number): Mesh {
  const id = `t${key}|${q(aspect, 64)}`;
  let mesh = terrains.get(id);
  if (mesh) { terrains.delete(id); terrains.set(id, mesh); return mesh; }   // most recently used last
  const hm = heightmap(key), c = hm.cells, row = c + 1, kind = key.split(',')[0], water = Number(key.split(',')[2]) || 0;
  const m = new MeshBuilder(), col: number[] = [];
  const at = (i: number, j: number): number => hm.h[Math.max(0, Math.min(c, j)) * row + Math.max(0, Math.min(c, i))];
  const jit = rng(c * 7 + Math.round(water * 1000));
  for (let j = 0; j <= c; j++) for (let i = 0; i <= c; i++) {
    const gx = (at(i + 1, j) - at(i - 1, j)) * c / 2, gz = (at(i, j + 1) - at(i, j - 1)) * c / 2;   // slope per unit of the square
    m.v(i / c - 0.5, at(i, j), j / c - 0.5, -gx, 1, -gz, i / c, j / c);
    const steep = Math.min(1, Math.hypot(gx, gz) * q(aspect, 64) / 1.2);
    col.push(...groundColor(kind, at(i, j), steep, water, jit() * 2 - 1));
  }
  for (let j = 0; j < c; j++) for (let i = 0; i < c; i++) {
    const a = j * row + i, b = a + 1, cc = a + row, d = cc + 1;
    m.tri(a, b, d, 0, 2); m.tri(a, d, cc, 0, 2);   // split as heightAt reads it
  }
  if (water > 0) {
    const k = m.p.length / 3;
    for (const [x, z] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) { m.v(x, water, z, 0, 1, 0, x + 0.5, z + 0.5); col.push(...WATER_RGB); }
    m.quad(k, k + 1, k + 2, k + 3, 0, 2);
  }
  mesh = { ...m.done(), col: new Float32Array(col) };
  terrains.set(id, mesh);
  // a terrain whose height or key changes as it runs makes a mesh per step: keep the latest few, not all of them
  if (terrains.size > MAX_TERRAINS) terrains.delete(terrains.keys().next().value!);
  return mesh;
}
/** Terrain meshes (big: a grid each), least recently used first. */
const terrains = new Map<string, Mesh>();
const MAX_TERRAINS = 32;

// --- drawing -------------------------------------------------------------------------------------------------------------------
//
// Speed matters here: a town of a few thousand objects is drawn up to 60 times a second on the CPU. So objects outside the view are
// skipped whole (a sphere around each against the view's four sides), every vertex is lit and projected once (not once for each of
// its triangles), the vertices live in one reused array of numbers (no objects to allocate and collect), and a triangle is filled
// row by row across the span its edges allow, its colours, texture position, depth and fog stepped from pixel to pixel.

/** A vertex ready to clip: view position, texture position, lit colour (0-1, may be over 1), fog (0-1). Only clipping makes these. */
interface Vtx { x: number; y: number; z: number; u: number; v: number; r: number; g: number; b: number; f: number }

/** The texture of a triangle: its pixels, and the part used (a sprite sheet's frame). */
interface TexRef { px: Uint32Array; tw: number; x0: number; y0: number; rw: number; rh: number }

const NEAR = 0.05;
/** The offset of the sampled point from the pixel centre (see triangle). */
const NUDGE_X = 1 / 1031, NUDGE_Y = 1 / 2053;
/** The 4 x 4 ordered dither, as offsets of -4 to 3 (the steps of a 5-bit channel are 8). */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(b => (b >> 1) - 4);

/** A vertex in the scratch arrays: view x, y, z (0-2), u, v (3-4), r, g, b (5-7), fog (8), then on the screen x, y and 1/z (9-11). */
const ST = 12;
const SX = 9, SY = 10, SZ = 11;

const lerpV = (a: Vtx, b: Vtx, k: number): Vtx => ({
  x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, u: a.u + (b.u - a.u) * k, v: a.v + (b.v - a.v) * k,
  r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k, f: a.f + (b.f - a.f) * k,
});

/** The part of a polygon in front of the near plane (Sutherland-Hodgman). */
function clipNear(poly: Vtx[]): Vtx[] {
  const out: Vtx[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ain = a.z >= NEAR, bin = b.z >= NEAR;
    if (ain) out.push(a);
    if (ain !== bin) out.push(lerpV(a, b, (NEAR - a.z) / (b.z - a.z)));
  }
  return out;
}

const clamp255 = (c: number): number => (c <= 0 ? 0 : c >= 255 ? 255 : c);

export class Raster3D {
  readonly color: Uint32Array;
  readonly depth: Float32Array;
  /** Triangles drawn in the last render (for tests). */
  drawn = 0;
  private f = 1;
  private dither = true;
  private wobble = true;
  private fog: [number, number, number] = [0, 0, 0];
  private alpha = 1;
  /** The blend mode of the object being drawn (BLEND). */
  private blend = 0;
  /** Scratch: the vertices of the object being drawn (ST numbers each), and of one clipped polygon. */
  private verts = new Float64Array(256 * ST);
  private poly = new Float64Array(8 * ST);

  /** `buffer`: where to draw (an ImageData's 32-bit view); a new one when absent. */
  constructor(readonly w: number, readonly h: number, buffer?: Uint32Array) {
    this.color = buffer ?? new Uint32Array(w * h);
    this.depth = new Float32Array(w * h);
  }

  /** Draws the scene; `texture(i)` gives texture i, or null while it is not loaded (the object is drawn without it). */
  render(view: View3D, texture: (i: number) => Texture | null): void {
    const { w, h } = this;
    const [cx, cy, cz, cyaw, cpitch, fov] = view.cam;
    const [ambient, lx, ly, lz, lightRgb, fogStart, far, sky, flags] = view.env;
    const f = this.f = focal(h, fov);
    const wobble = this.wobble = (flags & ENV.wobble) !== 0;
    this.dither = (flags & ENV.dither) !== 0;
    this.fog = [(sky >> 16) & 255, (sky >> 8) & 255, sky & 255];
    this.drawn = 0;
    const back = 0xff000000 | (this.fog[2] << 16) | (this.fog[1] << 8) | this.fog[0];
    this.color.fill(back);
    this.depth.fill(0);
    const V = viewRotation(cyaw, cpitch);
    const ll = Math.hypot(lx, ly, lz) || 1;
    const L0 = lx / ll, L1 = ly / ll, L2 = lz / ll;
    const lc0 = ((lightRgb >> 16) & 255) / 255, lc1 = ((lightRgb >> 8) & 255) / 255, lc2 = (lightRgb & 255) / 255;
    const fogSpan = far - fogStart;
    const fogAt = (z: number): number => (fogSpan <= 0 || z <= fogStart ? 0 : Math.min(1, (z - fogStart) / fogSpan));
    // the view's four sides: planes through the eye; a point is inside when x <= tx * z (and the same for -x, y, -y)
    const tx = w / 2 / f, ty = h / 2 / f;
    const kx = 1 / Math.hypot(1, tx), ky = 1 / Math.hypot(1, ty);
    const hw = w / 2, hh = h / 2;

    // solid objects the nearest first (what they hide then fails the depth test before it is coloured); see-through objects last,
    // the farthest first
    const solid: { o: FrameObject; z: number }[] = [], clear: { o: FrameObject; z: number }[] = [];
    for (const o of view.objects) {
      if (!(o[16] > 0)) continue;
      const z = V[6] * (o[2] - cx) + V[7] * (o[3] - cy) + V[8] * (o[4] - cz);
      (o[16] >= 1 && blendOf(o[15]) === BLEND.normal ? solid : clear).push({ o, z });
    }
    solid.sort((a, b) => a.z - b.z);
    clear.sort((a, b) => b.z - a.z);
    const n = solid.length + clear.length;
    for (let oi = 0; oi < n; oi++) {
      const o = oi < solid.length ? solid[oi].o : clear[oi - solid.length].o;
      const [, kind, ox, oy, oz, yaw, pitch, roll, ow, oh, od, rgb, texI, sheet, tile, oflags] = o;
      const ux = ox - cx, uy = oy - cy, uz = oz - cz;
      const vx = V[0] * ux + V[1] * uy + V[2] * uz, vy = V[3] * ux + V[4] * uy + V[5] * uz, vz = V[6] * ux + V[7] * uy + V[8] * uz;
      const reach = Math.hypot(ow, oh, od) / (kind === SHAPE.terrain ? 1 : 2);   // a terrain's Y is its bottom
      if (vz + reach < NEAR || vz - reach > far) continue;   // behind the camera, or too far
      if ((vx - tx * vz) * kx > reach || (-vx - tx * vz) * kx > reach || (vy - ty * vz) * ky > reach || (-vy - ty * vz) * ky > reach) continue;   // beside the view
      this.alpha = Math.min(1, o[16]);
      this.blend = blendOf(o[15]);
      const base0 = ((rgb >> 16) & 255) / 255, base1 = ((rgb >> 8) & 255) / 255, base2 = (rgb & 255) / 255;
      const tex = texI >= 0 ? texture(texI) : null;
      const ref: TexRef | null = tex ? texRef(tex, sheet) : null;
      if (kind === SHAPE.billboard) {
        this.billboard(V, cyaw, vx, vy, vz, ow, oh, base0, base1, base2, ref, (oflags & FLAG3D.flipX) !== 0, fogAt(vz), far);
        continue;
      }
      const terrain = kind === SHAPE.terrain;
      const mesh = terrain ? (o[17] ? terrainMesh(o[17], oh / Math.max(1e-6, Math.max(ow, od))) : null) : meshOf(kind, ow, oh, od);
      if (!mesh) continue;
      const col = mesh.col;
      const R = rotation(yaw, pitch, roll);
      const M = mul3(mul3(V, R), [ow, 0, 0, 0, kind === SHAPE.plane ? 1 : oh, 0, 0, 0, od]);
      // normals: R * S^-1 (a flattened box keeps its sides' normals)
      const sx = ow || 1, sy = kind === SHAPE.plane ? 1 : oh || 1, sz = od || 1;
      const NR = mul3(R, [1 / sx, 0, 0, 0, 1 / sy, 0, 0, 0, 1 / sz]);
      const glow = (oflags & FLAG3D.glow) !== 0;
      const twoSided = kind === SHAPE.plane;
      const pos = mesh.pos, nrm = mesh.nrm, uv = mesh.uv;
      const nv = pos.length / 3;
      if (this.verts.length < nv * ST) this.verts = new Float64Array(nv * ST * 2);
      const vs = this.verts;
      const cr = glow ? base0 : base0 * lc0, cg = glow ? base1 : base1 * lc1, cb = glow ? base2 : base2 * lc2;
      for (let i = 0, p = 0, q = 0; i < nv; i++, p += 3, q += ST) {
        const px = pos[p], py = pos[p + 1], pz = pos[p + 2];
        const x = M[0] * px + M[1] * py + M[2] * pz + vx, y = M[3] * px + M[4] * py + M[5] * pz + vy, z = M[6] * px + M[7] * py + M[8] * pz + vz;
        let light = 1;
        if (!glow) {
          const mx = nrm[p], my = nrm[p + 1], mz = nrm[p + 2];
          const nx = NR[0] * mx + NR[1] * my + NR[2] * mz, ny = NR[3] * mx + NR[4] * my + NR[5] * mz, nz = NR[6] * mx + NR[7] * my + NR[8] * mz;
          const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
          const dot = (nx * L0 + ny * L1 + nz * L2) / nl;
          light = ambient + (1 - ambient) * Math.max(0, twoSided ? Math.abs(dot) : dot);
        }
        vs[q] = x; vs[q + 1] = y; vs[q + 2] = z;
        vs[q + 3] = uv[i * 2]; vs[q + 4] = uv[i * 2 + 1];
        if (col) { vs[q + 5] = cr * light * col[i * 3]; vs[q + 6] = cg * light * col[i * 3 + 1]; vs[q + 7] = cb * light * col[i * 3 + 2]; }
        else { vs[q + 5] = cr * light; vs[q + 6] = cg * light; vs[q + 7] = cb * light; }
        vs[q + 8] = fogAt(z);
        if (z >= NEAR) {   // on the screen (a vertex behind the near plane is clipped with its triangles)
          const iz = 1 / z;
          let X = hw + x * f * iz, Y = hh - y * f * iz;
          if (wobble) { X = Math.round(X); Y = Math.round(Y); }
          vs[q + SX] = X; vs[q + SY] = Y; vs[q + SZ] = iz;
        }
      }
      const tri = mesh.tri, axes = mesh.axes;
      const nt = tri.length / 3;
      for (let t = 0; t < nt; t++) {
        const a = tri[t * 3] * ST, b = tri[t * 3 + 1] * ST, c = tri[t * 3 + 2] * ST;
        const az = vs[a + 2], bz = vs[b + 2], cz2 = vs[c + 2];
        if (az > far && bz > far && cz2 > far) continue;
        if (!twoSided) {   // back faces: the face's normal points away from the camera
          const ax = vs[a], ay = vs[a + 1];
          const ex = vs[b] - ax, ey = vs[b + 1] - ay, ez = bz - az, fx = vs[c] - ax, fy = vs[c + 1] - ay, fz = cz2 - az;
          if ((ey * fz - ez * fy) * ax + (ez * fx - ex * fz) * ay + (ex * fy - ey * fx) * az >= 0) continue;
        }
        let ru = 1, rv = 1;
        if (tile > 0) {
          ru = Math.max(1, Math.round(around(axes[t * 2], ow, oh, od) / tile));
          rv = Math.max(1, Math.round(around(axes[t * 2 + 1], ow, oh, od) / tile));
        }
        if (az >= NEAR && bz >= NEAR && cz2 >= NEAR) this.triangle(vs, a, b, c, ru, rv, ref);
        else this.polygon([vtx(vs, a, ru, rv), vtx(vs, b, ru, rv), vtx(vs, c, ru, rv)], ref);
      }
    }
  }

  /** A picture that stands upright and turns to face the camera. */
  private billboard(V: number[], camYaw: number, c0: number, c1: number, c2: number, w: number, h: number, r: number, g: number, b: number,
    ref: TexRef | null, flip: boolean, fog: number, far: number): void {
    if (c2 - Math.max(w, h) > far) return;
    // its right: the camera's right on the ground; its up: the world's up, both in view space
    const ry = camYaw * Math.PI / 180;
    const right = apply3(V, Math.cos(ry), 0, -Math.sin(ry)), up = apply3(V, 0, 1, 0);
    const corner = (sx: number, sy: number, u: number, v: number): Vtx => ({
      x: c0 + right[0] * sx * w / 2 + up[0] * sy * h / 2, y: c1 + right[1] * sx * w / 2 + up[1] * sy * h / 2,
      z: c2 + right[2] * sx * w / 2 + up[2] * sy * h / 2, u: flip ? 1 - u : u, v, r, g, b, f: fog,
    });
    this.polygon([corner(-1, -1, 0, 1), corner(1, -1, 1, 1), corner(1, 1, 1, 0), corner(-1, 1, 0, 0)], ref);
  }

  /** Clips a polygon (view space) to the near plane, projects it and fills it as a fan of triangles. */
  private polygon(poly: Vtx[], ref: TexRef | null): void {
    const pts = poly.some(p => p.z < NEAR) ? clipNear(poly) : poly;
    if (pts.length < 3) return;
    const { w, h, f } = this;
    if (this.poly.length < pts.length * ST) this.poly = new Float64Array(pts.length * ST);
    const s = this.poly;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = i * ST;
      const iz = 1 / p.z;
      let x = w / 2 + p.x * f * iz, y = h / 2 - p.y * f * iz;
      if (this.wobble) { x = Math.round(x); y = Math.round(y); }
      s[q] = p.x; s[q + 1] = p.y; s[q + 2] = p.z; s[q + 3] = p.u; s[q + 4] = p.v;
      s[q + 5] = p.r; s[q + 6] = p.g; s[q + 7] = p.b; s[q + 8] = p.f;
      s[q + SX] = x; s[q + SY] = y; s[q + SZ] = iz;
    }
    for (let i = 1; i + 1 < pts.length; i++) this.triangle(s, 0, i * ST, (i + 1) * ST, 1, 1, ref);
  }

  /**
   * Fills a screen triangle: the vertices at a, b and c in `s` (ST numbers each), u and v times ru and rv (texture tiling). The
   * attributes run straight across the screen, without perspective. Row by row, only across the span where the three edges allow
   * (a pixel more each side: the test per pixel decides, as it always has).
   */
  private triangle(s: Float64Array, a: number, b: number, c: number, ru: number, rv: number, ref: TexRef | null): void {
    let area = (s[b + SX] - s[a + SX]) * (s[c + SY] - s[a + SY]) - (s[b + SY] - s[a + SY]) * (s[c + SX] - s[a + SX]);
    if (area === 0 || !Number.isFinite(area)) return;
    if (area < 0) { const t = b; b = c; c = t; area = -area; }
    const ax = s[a + SX], ay = s[a + SY], bx = s[b + SX], by = s[b + SY], cx = s[c + SX], cy = s[c + SY];
    const { w, h, color, depth, alpha, blend } = this;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
    if (minX > maxX || minY > maxY) return;
    this.drawn++;
    const inv = 1 / area;
    // edge functions: w0 is the weight of a (edge b-c), w1 of b (edge c-a), w2 of c (edge a-b)
    const e0y = cx - bx, e1y = ax - cx, e2y = bx - ax;
    // pixel centres, nudged a hair off the half pixel: an edge two triangles share (a quad's diagonal, through whole and half
    // pixels) then never passes exactly through a centre, so exactly one of them draws it (twice shows as a line on a see-through quad)
    const px0 = minX + 0.5 + NUDGE_X, py0 = minY + 0.5 + NUDGE_Y;
    let r0 = (cx - bx) * (py0 - by) - (cy - by) * (px0 - bx);
    let r1 = (ax - cx) * (py0 - cy) - (ay - cy) * (px0 - cx);
    let r2 = (bx - ax) * (py0 - ay) - (by - ay) * (px0 - ax);
    // edge(p, q, x) grows by -(q.y - p.y) for each step right, by (q.x - p.x) for each step down
    const d0x = -(cy - by), d1x = -(ay - cy), d2x = -(by - ay);
    // the attributes at the three corners, and how much they change for each pixel to the right
    const za = s[a + SZ], zb = s[b + SZ], zc = s[c + SZ];
    const ua = s[a + 3] * ru, ub = s[b + 3] * ru, uc = s[c + 3] * ru;
    const va = s[a + 4] * rv, vb = s[b + 4] * rv, vc = s[c + 4] * rv;
    const Ra = s[a + 5], Rb = s[b + 5], Rc = s[c + 5];
    const Ga = s[a + 6], Gb = s[b + 6], Gc = s[c + 6];
    const Ba = s[a + 7], Bb = s[b + 7], Bc = s[c + 7];
    const Fa = s[a + 8], Fb = s[b + 8], Fc = s[c + 8];
    const dz = (d0x * za + d1x * zb + d2x * zc) * inv;
    const du = (d0x * ua + d1x * ub + d2x * uc) * inv, dv = (d0x * va + d1x * vb + d2x * vc) * inv;
    const dR = (d0x * Ra + d1x * Rb + d2x * Rc) * inv, dG = (d0x * Ga + d1x * Gb + d2x * Gc) * inv, dB = (d0x * Ba + d1x * Bb + d2x * Bc) * inv;
    const dF = (d0x * Fa + d1x * Fb + d2x * Fc) * inv;
    const dither = this.dither, opaque = alpha >= 1 && blend === BLEND.normal, ialpha = 1 - alpha;
    const [fr, fg, fb] = this.fog;
    const tpx = ref?.px, tw = ref?.tw ?? 0, tx0 = ref?.x0 ?? 0, ty0 = ref?.y0 ?? 0, rw = ref?.rw ?? 1, rh = ref?.rh ?? 1;
    for (let y = minY; y <= maxY; y++, r0 += e0y, r1 += e1y, r2 += e2y) {
      // the span where every weight is >= 0
      let lo = minX, hi = maxX;
      if (d0x > 0) lo = Math.max(lo, Math.ceil(minX - r0 / d0x) - 1); else if (d0x < 0) hi = Math.min(hi, Math.floor(minX + r0 / -d0x) + 1); else if (r0 < 0) continue;
      if (d1x > 0) lo = Math.max(lo, Math.ceil(minX - r1 / d1x) - 1); else if (d1x < 0) hi = Math.min(hi, Math.floor(minX + r1 / -d1x) + 1); else if (r1 < 0) continue;
      if (d2x > 0) lo = Math.max(lo, Math.ceil(minX - r2 / d2x) - 1); else if (d2x < 0) hi = Math.min(hi, Math.floor(minX + r2 / -d2x) + 1); else if (r2 < 0) continue;
      if (lo > hi) continue;
      const k = lo - minX;
      let w0 = r0 + d0x * k, w1 = r1 + d1x * k, w2 = r2 + d2x * k;
      let iz = (w0 * za + w1 * zb + w2 * zc) * inv;
      let u = (w0 * ua + w1 * ub + w2 * uc) * inv, v = (w0 * va + w1 * vb + w2 * vc) * inv;
      let lr = (w0 * Ra + w1 * Rb + w2 * Rc) * inv, lg = (w0 * Ga + w1 * Gb + w2 * Gc) * inv, lb = (w0 * Ba + w1 * Bb + w2 * Bc) * inv;
      let fo = (w0 * Fa + w1 * Fb + w2 * Fc) * inv;
      const row = (y & 3) << 2;
      for (let x = lo, i = y * w + lo; x <= hi; x++, i++, w0 += d0x, w1 += d1x, w2 += d2x, iz += dz, u += du, v += dv, lr += dR, lg += dG, lb += dB, fo += dF) {
        if (w0 < 0 || w1 < 0 || w2 < 0 || iz <= depth[i]) continue;
        let tr = 255, tg = 255, tb = 255;
        if (tpx) {
          let tu = Math.floor(u * rw) % rw, tv = Math.floor(v * rh) % rh;
          if (tu < 0) tu += rw;
          if (tv < 0) tv += rh;
          const t = tpx[(ty0 + tv) * tw + tx0 + tu];
          if ((t >>> 24) < 128) continue;   // see-through pixel of a sprite
          tr = t & 255; tg = (t >>> 8) & 255; tb = (t >>> 16) & 255;
          // PlayStation textures hold 5 bits a channel
          if (dither) { tr &= 0xf8; tg &= 0xf8; tb &= 0xf8; }
        }
        let R = tr * lr, G = tg * lg, B = tb * lb;
        R += (fr - R) * fo; G += (fg - G) * fo; B += (fb - B) * fo;
        if (!opaque) {
          const d = color[i], dr = d & 255, dg = (d >>> 8) & 255, db = (d >>> 16) & 255;
          if (blend === BLEND.half) { R = (dr + R) / 2; G = (dg + G) / 2; B = (db + B) / 2; }
          else if (blend === BLEND.add) { R += dr; G += dg; B += db; }
          else if (blend === BLEND.subtract) { R = dr - R; G = dg - G; B = db - B; }
          else if (blend === BLEND.quarter) { R = dr + R / 4; G = dg + G / 4; B = db + B / 4; }
          else { R = R * alpha + dr * ialpha; G = G * alpha + dg * ialpha; B = B * alpha + db * ialpha; }
        }
        if (dither) {
          const o = BAYER[row | (x & 3)];
          R = (clamp255(R + o + 0.5) | 0) & 0xf8; G = (clamp255(G + o + 0.5) | 0) & 0xf8; B = (clamp255(B + o + 0.5) | 0) & 0xf8;
        } else {
          R = clamp255(R + 0.5) | 0; G = clamp255(G + 0.5) | 0; B = clamp255(B + 0.5) | 0;
        }
        color[i] = 0xff000000 | (B << 16) | (G << 8) | R;
        if (opaque) depth[i] = iz;
      }
    }
  }
}

/** The size a triangle's u or v runs across (mesh axes: 0 x, 1 y, 2 z, 3 around: pi * x). */
function around(axis: number, w: number, h: number, d: number): number {
  return axis === 0 ? w : axis === 1 ? h : axis === 2 ? d : Math.PI * w;
}

/** Vertex `a` of the scratch array as a vertex to clip, its texture position times ru, rv. */
function vtx(s: Float64Array, a: number, ru: number, rv: number): Vtx {
  return { x: s[a], y: s[a + 1], z: s[a + 2], u: s[a + 3] * ru, v: s[a + 4] * rv, r: s[a + 5], g: s[a + 6], b: s[a + 7], f: s[a + 8] };
}

function texRef(t: Texture, sheet: number[] | 0): TexRef {
  if (sheet && sheet[1] > 0 && sheet[2] > 0) {
    const [frame, fw, fh] = sheet;
    const cols = Math.max(1, Math.floor(t.w / fw));
    const x0 = (frame % cols) * fw, y0 = Math.floor(frame / cols) * fh;
    if (x0 + fw <= t.w && y0 + fh <= t.h) return { px: t.px, tw: t.w, x0, y0, rw: fw, rh: fh };
  }
  return { px: t.px, tw: t.w, x0: 0, y0: 0, rw: t.w, rh: t.h };
}
