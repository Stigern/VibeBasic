// @vitest-environment jsdom
// Game3DView: ready-made models, Solid objects, FirstPerson, mouse look, and the first-person example in the AI notes.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GAME3D_FPS_EXAMPLE, GAME3D_NOTES } from '../../src/ai/context';
import { VBRuntimeError } from '../../src/lang/errors';
import { Nothing, type VBValue } from '../../src/lang/values';
import { newControl, newForm, newProject } from '../../src/model/controls';
import { BLEND, blendOf, decodeFrame3d, type Game3DFrame } from '../../src/model/game3d';
import { MODEL_NAMES, parseModel, parseModelParts } from '../../src/model/models3d';
import type { Project, PropValue } from '../../src/model/types';
import { Game3DControl, Object3D } from '../../src/run/objects/game3dControl';
import { InlineFormHost } from '../../src/run/inlineFormHost';
import { RunSession } from '../../src/run/session';

function engine() {
  let clock = 1000;
  const raised: [string, VBValue[]][] = [];
  const sent: Record<string, PropValue>[] = [];
  const handlers: Record<string, (args: VBValue[]) => void | Promise<void>> = {};
  const p: Record<string, PropValue> = { Running: true, FrameRate: 60, ScreenWidth: 320, ScreenHeight: 240, FieldOfView: 60, ViewDistance: 100,
    FogStart: 40, Ambient: 40, Dither: true, Wobble: true, BackColor: 0 };
  const g = new Game3DControl({
    props: p, name: 'Game3D1',
    raise: async (event, args) => { const v = args.map(a => a.value); raised.push([event, v]); await handlers[event]?.(v); },
    send: x => { sent.push(x); },
    openMedia: () => Promise.reject(new VBRuntimeError(53)),
    loadPicture: async () => { throw new VBRuntimeError(53); },
    resolveAsset: () => null,
    imageSize: async () => [64, 32],
    sizePx: () => ({ w: 480, h: 360 }),
    now: () => clock,
    schedule: () => () => {},
  });
  const call = (name: string, ...args: VBValue[]) => g.call(name.toLowerCase(), args) as VBValue | Promise<VBValue>;
  const add = async (...args: (VBValue | undefined)[]) => (await call('AddObject', ...(args as VBValue[]))) as Object3D;
  const step = async (ms = 1000 / 60) => { clock += ms; await g.tick(); };
  const lastFrame = (): Game3DFrame => decodeFrame3d([...sent].reverse().find(x => 'GameFrame' in x)?.GameFrame)!;
  g.start();
  return { g, call, add, step, raised, handlers, lastFrame };
}
const get = (o: Object3D, name: string) => o.getMember(name, []);
const set = (o: Object3D, name: string, v: VBValue) => o.setMember(name, [], v);

test('every model parses, stands on the ground and takes colours and a size', () => {
  expect(MODEL_NAMES).toEqual(expect.arrayContaining(['soldier', 'barracks', 'barrel', 'tower', 'tank', 'tree']));
  for (const n of MODEL_NAMES) {
    const m = parseModel(`model:${n}`);
    if (typeof m === 'string') throw new Error(m);
    expect(m.parts.length, n).toBeGreaterThan(0);
    expect(m.w * m.h * m.d, n).toBeGreaterThan(0);
  }
  const s = parseModel('model:soldier:color=gray,size=2');
  expect(typeof s === 'object' && s.scale).toBe(2);
  expect(typeof s === 'object' && s.main).toBe(0x808080);
  expect(parseModel('model:car:blue')).toMatchObject({ main: 0x0000ff });
  expect(parseModel('model:unicorn')).toMatch(/not a model.*"model:soldier"/);
  expect(parseModel('model:turret')).toMatchObject({ parts: expect.any(Array) });   // the library (library3d.ts) fills in
  expect(parseModel('gen:dragon:seed=3')).toEqual(parseModel('gen:dragon:seed=3'));
  expect(parseModel('gen:turret:legs=4')).toMatch(/takes seed=/);
  expect(parseModel('model:barrel:color=nope')).toMatch(/not a colour/);
});

test('a model is one object: its parts are drawn, the root is not, and Color recolours the main parts', async () => {
  const e = engine();
  const s = await e.add('guard', 'model:soldier', 0, undefined, 5);
  expect(e.call('Count')).toBe(1);
  expect(get(s, 'Shape')).toBe('model');
  expect(get(s, 'Bottom')).toBeCloseTo(0, 5);
  expect(e.call('Object', 'guard.part1')).toBe(Nothing);
  await e.step();
  const f = e.lastFrame();
  expect(f.o.length).toBeGreaterThan(5);
  expect(f.o.some(o => o[0] === s.t.id)).toBe(false);
  set(s, 'Color', 'red');
  await e.step();
  expect(e.lastFrame().o.some(o => o[11] === 0xff0000)).toBe(true);
  // a scaled model draws its parts bigger
  const big = await e.add('big', 'model:barrel:size=2', 10, undefined, 0);
  expect(get(big, 'Height')).toBeCloseTo(2 * (get(await e.add('small', 'model:barrel', 20, undefined, 0), 'Height') as number), 5);
  await expect(e.add('x', 'model:unicorn')).rejects.toThrow(/not a model/);
});

test('parseModelParts: parts of text, the two colours, settings, and what is wrong named by part', () => {
  const d = parseModelParts(['main=#c08040; second=#704020', 'box 6 3 5 0 0 0 main\npyramid 6.6 1.6 5.6 0 3 0 second', 'cylinder 0.2 2 0.2 2 0 3 red yaw=30 glow texture=wood tile=2']);
  if (typeof d === 'string') throw new Error(d);
  expect(d.main).toBe('#c08040');
  expect(d.parts).toHaveLength(3);
  expect(d.parts[1]).toMatchObject({ color: 'second', y: 3.8, w: 6.6 });
  expect(d.parts[2]).toMatchObject({ color: 'red', yaw: 30, glow: true, texture: 'wood', tile: 2 });
  expect(parseModelParts([''])).toMatch(/at least one part/);
  expect(parseModelParts(['box 1 1'])).toMatch(/^part 1 \("box 1 1"\) needs six numbers/);
  expect(parseModelParts(['box 1 1 1 0 0 0', 'box 1 1 1 0 0 0 shiny'])).toMatch(/^part 2 .*"shiny" is not a colour or a setting/);
  expect(parseModelParts(['box 1 1 1 0 0 0 size=3'])).toMatch(/size= is not a setting of a part/);
  expect(parseModelParts(['box 1 1 1 0 0 0 texture=marble'])).toMatch(/"marble" is not a texture/);
  expect(parseModelParts(['box 900 1 1 0 0 0'])).toMatch(/at most 200/);
  expect(parseModelParts(Array(61).fill('box 1 1 1 0 0 0'))).toMatch(/at most 60 parts/);
});

test('DefineModel: a model of the program\'s own is added like a ready-made one, and a wrong one stops with its problem', async () => {
  const e = engine();
  await e.call('DefineModel', 'Shop', 'main=#c08040', 'box 6 3 5 0 0 0 main', 'pyramid 6.6 1.6 5.6 0 3 0 second');
  const s = await e.add('shop1', 'model:shop:color=blue,size=2', 0, undefined, 10);
  expect(get(s, 'Shape')).toBe('model');
  expect(get(s, 'Width')).toBeCloseTo(13.2, 5);
  expect(get(s, 'Height')).toBeCloseTo(9.2, 5);
  expect(get(s, 'Bottom')).toBeCloseTo(0, 5);
  await e.step();
  const parts = e.lastFrame().o;
  expect(parts).toHaveLength(2);
  expect(parts.some(o => o[11] === 0x0000ff)).toBe(true);
  // its own model goes before a ready-made one of the same name
  await e.call('DefineModel', 'tree', 'sphere 1 1 1 0 0 0 green');
  expect(get(await e.add('t', 'model:tree'), 'Height')).toBeCloseTo(1, 5);
  expect(() => e.call('DefineModel', 'my shop', 'box 1 1 1 0 0 0')).toThrow(/not a model name/);
  expect(() => e.call('DefineModel', 'hut', 'box 1 1')).toThrow(/DefineModel "hut": part 1 .*needs six numbers/);
  await expect(e.add('x', 'model:unicorn')).rejects.toThrow(/The program's own models are "model:shop", "model:tree"/);
});

test('a Solid object stops others and holds them up; Collision is raised once', async () => {
  const e = engine();
  const wall = await e.add('wall', 'box:1x2x4:gray', 0, 1, 0);
  set(wall, 'Solid', true);
  const p = await e.add('p', 'cube:1:red', -3, 0.5, 0);
  set(p, 'VX', 5);
  for (let i = 0; i < 60; i++) await e.step();
  expect(get(p, 'X')).toBeCloseTo(-1, 3);
  expect(get(p, 'VX')).toBe(0);
  expect(e.raised.filter(r => r[0] === 'Collision')).toHaveLength(1);
  // gravity onto a Solid floor
  const floor = await e.add('floor', 'box:20x1x20:gray', 0, -0.5, 10);
  set(floor, 'Solid', true);
  const b = await e.add('b', 'cube:1:blue', 0, 5, 10);
  set(b, 'AY', -15);
  for (let i = 0; i < 90; i++) await e.step();
  expect(get(b, 'Bottom')).toBeCloseTo(0, 1);
  expect(get(b, 'OnGround')).toBe(true);
});

test('FirstPerson puts the camera at the eyes, hides the player and lets ObjectAt hit what is ahead', async () => {
  const e = engine();
  const player = await e.add('player', 'box:0.6x1.8x0.6:blue', 0, undefined, 0);
  const enemy = await e.add('enemy', 'model:soldier', 0, undefined, 10);
  set(enemy, 'Tag', 'enemy');
  e.call('FirstPerson', player);
  await e.step();
  const f = e.lastFrame();
  expect(f.cam[1]).toBeCloseTo(1.62, 2);
  expect(f.o.some(o => o[0] === player.t.id)).toBe(false);
  const hit = e.call('ObjectAt', 160, 120) as Object3D;
  expect(hit).toBe(enemy);
  set(player, 'Yaw', 90);
  await e.step();
  expect(e.lastFrame().cam[3]).toBe(90);
  expect(e.call('ObjectAt', 160, 120)).toBe(Nothing);
});

test('MouseDX and MouseDY are the mouse movement since the last Tick', async () => {
  const e = engine();
  const seen: number[] = [];
  e.handlers.Tick = () => { seen.push(e.g.get('MouseDX') as number, e.g.get('MouseDY') as number); };
  e.g.applyState({ UserAction: JSON.stringify({ verb: 'look', dx: 12, dy: -3 }) });
  e.g.applyState({ UserAction: JSON.stringify({ verb: 'look', dx: 3, dy: 0 }) });
  await e.step();
  await e.step();
  expect(seen).toEqual([15, -3, 0, 0]);
});

let container: HTMLElement;
let session: RunSession | undefined;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
afterEach(() => { if (session && session.state !== 'ended') session.end(); session = undefined; document.body.innerHTML = ''; });
const wait = (ms = 0) => new Promise(r => setTimeout(r, ms));

test('the first-person example in the AI notes runs without a run-time error', async () => {
  expect(GAME3D_NOTES).toContain(GAME3D_FPS_EXAMPLE);
  const p: Project = newProject();
  p.forms = [newForm('Form1', GAME3D_FPS_EXAMPLE)];
  p.startupForm = 'Form1';
  const c = newControl(p.forms[0], 'Game3DView', { left: 0, top: 0, width: 4800, height: 3600 }, null);
  c.name = 'Game3D1';
  p.forms[0].controls.push(c);
  const errors: string[] = [];
  const box = vi.spyOn(InlineFormHost.prototype, 'runtimeErrorBox').mockImplementation(async err => { errors.push(`${err.number} ${err.description}`); return 'end'; });
  try {
    session = new RunSession(p, new InlineFormHost(container), {
      debugPrint: () => {}, onBreak: async () => 'end', onEnded: () => {},
      readFile: async () => { throw new VBRuntimeError(53); }, appPath: '/app',
    }, 'ide');
    await session.start();
    for (let i = 0; i < 20; i++) await wait();
    await wait(300);
    expect(errors).toEqual([]);
    expect(session.state).not.toBe('ended');
  } finally { box.mockRestore(); }
});

test('gen: looks add a generated model, different each time unless seed= is given', async () => {
  const e = engine();
  const sizes = [];
  for (let i = 0; i < 4; i++) sizes.push(get(await e.add(`t${i}`, 'gen:tree:kind=oak'), 'Height'));
  expect(new Set(sizes).size).toBeGreaterThan(1);
  const a = await e.add('a', 'gen:rock:seed=9'), b = await e.add('b', 'gen:rock:seed=9');
  expect(get(a, 'Width')).toBeCloseTo(get(b, 'Width') as number, 9);
  expect(get(a, 'Bottom')).toBeCloseTo(0, 5);
  await e.step();
  expect(e.lastFrame().o.length).toBeGreaterThan(8);
  await expect(e.add('x', 'gen:unicorn')).rejects.toThrow(/is not a generator/);
});

test('Blend takes a PlayStation mode by name or number and goes into the frame', async () => {
  const e = engine();
  const o = await e.add('fire', 'cube:1:orange', 0, 0, 5);
  set(o, 'Blend', 'Add');
  expect(get(o, 'Blend')).toBe(BLEND.add);
  await e.step();
  expect(e.lastFrame().o.some(x => blendOf(x[15]) === BLEND.add)).toBe(true);
  set(o, 'Blend', 3);
  expect(get(o, 'Blend')).toBe(BLEND.subtract);
  expect(() => set(o, 'Blend', 'nonsense')).toThrow(/Type mismatch/);   // an unknown name, as VB would
  set(o, 'Blend', 9);
  expect(get(o, 'Blend')).toBe(BLEND.normal);
});
