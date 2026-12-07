// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { VBRuntimeError } from '../../src/lang/errors';
import { Empty, Nothing, type VBValue } from '../../src/lang/values';
import { newControl, newForm, newProject } from '../../src/model/controls';
import { SHAPE, decodeFrame3d, parseShape, shapeProblem, type Game3DFrame } from '../../src/model/game3d';
import { makeTexture } from '../../src/model/textures3d';
import type { Project, PropValue } from '../../src/model/types';
import { Game3DControl, Object3D } from '../../src/run/objects/game3dControl';
import type { GameHost } from '../../src/run/objects/gameControl';
import { InlineFormHost } from '../../src/run/inlineFormHost';
import { RunSession } from '../../src/run/session';
import { GAME3D_EXAMPLE, GAME3D_NOTES } from '../../src/ai/context';

function engine(props: Record<string, PropValue> = {}, host: Partial<GameHost> = {}) {
  let clock = 1000;
  const raised: [string, VBValue[]][] = [];
  const sent: Record<string, PropValue>[] = [];
  const handlers: Record<string, (args: VBValue[]) => void | Promise<void>> = {};
  const p: Record<string, PropValue> = { Running: true, FrameRate: 60, ScreenWidth: 320, ScreenHeight: 240, FieldOfView: 60, ViewDistance: 100,
    FogStart: 40, Ambient: 40, Dither: true, Wobble: true, BackColor: 0x704828, ...props };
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
    ...host,
  });
  const call = (name: string, ...args: VBValue[]) => g.call(name.toLowerCase(), args) as VBValue | Promise<VBValue>;
  const add = async (...args: VBValue[]) => (await call('AddObject', ...args)) as Object3D;
  const step = async (ms = 1000 / 60) => { clock += ms; await g.tick(); };
  const lastFrame = (): Game3DFrame => decodeFrame3d([...sent].reverse().find(x => 'GameFrame' in x)?.GameFrame)!;
  if (p.Running !== false) g.start();
  return { g, call, add, step, raised, sent, handlers, lastFrame, props: p };
}
const get = (o: Object3D, name: string) => o.getMember(name, []);
const set = (o: Object3D, name: string, v: VBValue) => o.setMember(name, [], v);

describe('Game3DView shapes', () => {
  test('boxes, spheres, cylinders, cones, pyramids and planes, with sizes and colours', () => {
    expect(parseShape('cube:2:red')).toMatchObject({ kind: SHAPE.box, w: 2, h: 2, d: 2, color: 0xff0000 });
    expect(parseShape('box:4x1x2:#00ff00')).toMatchObject({ kind: SHAPE.box, w: 4, h: 1, d: 2, color: 0x00ff00 });
    expect(parseShape('sphere:1:yellow')).toMatchObject({ kind: SHAPE.sphere, w: 2, h: 2, d: 2, color: 0xffff00 });
    expect(parseShape('ball:0.5')).toMatchObject({ kind: SHAPE.sphere, w: 1, color: 0xffffff });
    expect(parseShape('cylinder:0.5x2:blue')).toMatchObject({ kind: SHAPE.cylinder, w: 1, h: 2, d: 1 });
    expect(parseShape('cone:1x3:green')).toMatchObject({ kind: SHAPE.cone, w: 2, h: 3 });
    expect(parseShape('pyramid:2')).toMatchObject({ kind: SHAPE.pyramid, w: 2, h: 2, d: 2 });
    expect(parseShape('plane:40x20:green')).toMatchObject({ kind: SHAPE.plane, w: 40, h: 0, d: 20 });
    expect(parseShape('ground:30')).toMatchObject({ kind: SHAPE.plane, w: 30, d: 30 });
    expect(parseShape('sphere:red:1')).toMatchObject({ kind: SHAPE.sphere, w: 2, color: 0xff0000 });
    expect(parseShape('cube:1:255')).toMatchObject({ color: 0xff0000 });   // "cube:1:" & RGB(255, 0, 0)
    expect(parseShape('sprite:tree')).toMatchObject({ kind: SHAPE.billboard, recipe: 'sprite:tree' });
    expect(parseShape('tree.png')).toMatchObject({ kind: SHAPE.billboard, file: 'tree.png' });
  });

  test('a wrong shape names the problem', () => {
    expect(parseShape('triangle:2:red')).toBeNull();
    expect(shapeProblem('triangle:2:red')).toMatch(/no shape "triangle".*cube:2:red/);
    expect(shapeProblem('cube:big:red')).toMatch(/size as numbers/);
    expect(shapeProblem('cube:2:notacolour')).toMatch(/size as numbers/);
    expect(shapeProblem('cube:2:red')).toBeNull();
  });

  test('texture words make 32 x 32 pictures; a colour tints them', () => {
    const a = makeTexture('bricks')!, b = makeTexture('bricks:blue')!;
    expect(a.w).toBe(32);
    expect(a.rgba.length).toBe(32 * 32 * 4);
    expect(b.rgba).not.toEqual(a.rgba);
    expect(makeTexture('bricks')!.rgba).toEqual(a.rgba);   // the same every time
    expect(makeTexture('marble')).toBeNull();
  });
});

describe('Game3DView engine', () => {
  test('AddObject: a shape at a place; without Y it stands on the ground; the frame carries it', async () => {
    const e = engine();
    const o = await e.add('box', 'cube:2:red', 3, Empty, -1);
    expect([get(o, 'X'), get(o, 'Y'), get(o, 'Z')]).toEqual([3, 1, -1]);
    expect(get(o, 'Bottom')).toBe(0);
    expect(get(o, 'Shape')).toBe('box');
    expect(get(o, 'Color')).toBe('#ff0000');
    await e.step();
    const f = e.lastFrame();
    expect(f.scr).toEqual([320, 240]);
    expect(f.o).toHaveLength(1);
    expect(f.o[0].slice(1, 5)).toEqual([SHAPE.box, 3, 1, -1]);
    expect(f.o[0][11]).toBe(0xff0000);
    expect(f.env[7]).toBe(0x284870);   // the sky is BackColor
  });

  test('a wrong shape is error 5 with the reason', async () => {
    const e = engine();
    await expect(e.add('x', 'triangle:1:red')).rejects.toMatchObject({ number: 5, description: expect.stringMatching(/no shape "triangle"/) });
  });

  test('velocity, acceleration, Spin, Speed along the heading, Move, Strafe and Turn', async () => {
    const e = engine();
    const o = await e.add('p', 'cube:1', 0, 0, 0);
    set(o, 'VX', 6); set(o, 'AY', -10);
    await e.step(500);
    expect(get(o, 'X')).toBeCloseTo(0.6, 5);   // dt is at most 0.1 s a tick
    expect(get(o, 'VY')).toBeCloseTo(-1, 5);
    set(o, 'VX', 0); set(o, 'AY', 0); set(o, 'VY', 0); set(o, 'X', 0); set(o, 'Y', 0);
    set(o, 'Yaw', 90); set(o, 'Speed', 10);
    expect(get(o, 'VX')).toBeCloseTo(10); expect(get(o, 'VZ')).toBeCloseTo(0);
    expect(get(o, 'Speed')).toBeCloseTo(10);
    set(o, 'Speed', 0);
    await o.callMethod('Turn', [-90]);
    expect(get(o, 'Yaw')).toBe(0);
    await o.callMethod('Move', [2]);
    expect(get(o, 'Z')).toBeCloseTo(2);
    await o.callMethod('Strafe', [1]);
    expect(get(o, 'X')).toBeCloseTo(1);
    set(o, 'Spin', 90);
    await e.step(100);
    expect(get(o, 'Yaw')).toBeCloseTo(9);
    set(o, 'Yaw', 270);
    expect(get(o, 'Yaw')).toBe(-90);   // headings are -180 to 180
  });

  test('MoveTo goes there and raises Arrived; PointTo turns toward a point', async () => {
    const e = engine();
    const o = await e.add('p', 'cube:1', 0, 0, 0);
    await o.callMethod('PointTo', [10, 0, 0]);
    expect(get(o, 'Yaw')).toBeCloseTo(90);
    await o.callMethod('MoveTo', [0, 0, 1, 10]);
    expect(get(o, 'Moving')).toBe(true);
    for (let i = 0; i < 3; i++) await e.step(50);
    expect(get(o, 'Z')).toBe(1);
    expect(e.raised.filter(r => r[0] === 'Arrived')).toHaveLength(1);
  });

  test('MoveTo waits to raise Arrived until a Solid wall no longer blocks its target', async () => {
    const e = engine();
    const wall = await e.add('wall', 'box:1x20x20', 0, 1, 0);
    set(wall, 'Solid', true);
    const p = await e.add('p', 'cube:1', -1, 1, 0);
    await p.callMethod('MoveTo', [-0.9, 1, 0, 10]);
    await e.step();
    expect(get(p, 'X')).toBe(-1);
    expect(e.raised.some(([event]) => event === 'Arrived')).toBe(false);
    expect(get(p, 'Moving')).toBe(true);
    await wall.callMethod('Remove', []);
    await e.step();
    await e.step();
    expect(get(p, 'X')).toBe(-0.9);
    expect(get(p, 'Moving')).toBe(false);
    expect(e.raised.filter(([event]) => event === 'Arrived')).toEqual([['Arrived', [p]]]);
  });

  test('Collision once when two objects start to overlap (balls as balls); Touching and Overlaps', async () => {
    const e = engine();
    const a = await e.add('player', 'sphere:0.5', 0, 1, 0);
    const b = await e.add('coin', 'cube:1', 3, 1, 0);
    await e.step();
    expect(e.raised.filter(r => r[0] === 'Collision')).toHaveLength(0);
    set(b, 'X', 0.9);
    await e.step(); await e.step();
    const hits = e.raised.filter(r => r[0] === 'Collision');
    expect(hits).toHaveLength(1);
    expect(hits[0][1]).toEqual([a, b]);
    expect(await a.callMethod('Touching', ['coin'])).toBe(b);
    expect(await a.callMethod('Overlaps', [b])).toBe(true);
    // the ball's corner: the boxes overlap but the ball does not reach the cube
    set(b, 'X', 0.9); set(b, 'Z', 0.9);
    expect(await a.callMethod('Overlaps', [b])).toBe(false);
  });

  test('Parent: a part moves and turns with its parent, does not collide by itself, and goes when it is removed', async () => {
    const e = engine();
    const car = await e.add('car', 'box:2x1x4', 0, 0.5, 0);
    const wheel = await e.add('wheel', 'cylinder:0.4x0.3', 1, 0, 1.5);
    set(wheel, 'Parent', car);
    set(car, 'Yaw', 90);
    set(car, 'X', 10);
    await e.step();
    const w = e.lastFrame().o.find(o => o[0] === 2)!;
    expect(w[2]).toBeCloseTo(11.5);   // the wheel's place on the car, turned with it
    expect(w[4]).toBeCloseTo(-1);
    expect(w[5]).toBeCloseTo(90);
    expect(e.raised.filter(r => r[0] === 'Collision')).toHaveLength(0);
    expect(() => set(car, 'Parent', wheel)).toThrow(/own parent/);
    await car.callMethod('Remove', []);
    expect(get(wheel, 'Removed')).toBe(true);
    expect(await e.call('Count')).toBe(0);
  });

  test('turning a sphere does not enlarge its collision radius', async () => {
    const e = engine();
    const a = await e.add('a', 'sphere:1', 0, 1, 0);
    const b = await e.add('b', 'sphere:1', 2.3, 1, 0);
    await e.step();
    set(a, 'Yaw', 45);
    expect(await a.callMethod('Overlaps', [b])).toBe(false);
    expect(await a.callMethod('Touching', ['b'])).toBe(Nothing);
    await e.step();
    expect(e.raised.filter(([name]) => name === 'Collision')).toEqual([]);
    set(b, 'X', 1.9);
    await e.step();
    expect(e.raised.filter(([name]) => name === 'Collision')).toEqual([['Collision', [a, b]]]);
  });

  test('Collision skips objects separated chiefly in depth, even in widely spaced lanes', async () => {
    const e = engine();
    for (let i = 0; i < 100; i++) await e.add('orb', 'sphere:1', (i % 2) * 1000000, 0, i * 4);
    const hypot = vi.spyOn(Math, 'hypot');
    try {
      await e.step();
      expect(e.raised.map(([event]) => event)).toEqual(['Tick']);
      expect(hypot.mock.calls.length).toBeLessThan(500);
    } finally { hypot.mockRestore(); }
  });

  test('Collision keeps creation order after sweeping by depth', async () => {
    const e = engine();
    const a = await e.add('a', 'sphere:2', 0, 0, 3);
    const b = await e.add('b', 'sphere:2', 0, 0, 0);
    const c = await e.add('c', 'sphere:2', 0, 0, 1);
    for (let i = 0; i < 10; i++) await e.add('apart', 'sphere:1', 0, 0, 20 + i * 4);
    await e.step();
    await e.step();
    expect(e.raised.filter(([event]) => event === 'Collision')).toEqual([
      ['Collision', [a, b]], ['Collision', [a, c]], ['Collision', [b, c]],
    ]);
  });

  test('Objects, Object, Count, Nearest, Remove and Clear by name or tag', async () => {
    const e = engine();
    const a = await e.add('coin', 'sprite:coin', 1, 1, 0);
    await e.add('coin', 'sprite:coin', 5, 1, 0);
    const r = await e.add('rock', 'sphere:1', 0, 1, 0);
    set(r, 'Tag', 'enemy');
    expect(await e.call('Count', 'coin')).toBe(2);
    expect(await e.call('Object', 'enemy')).toBe(r);
    expect(await e.call('Nearest', 'coin', 0, 0, 0)).toBe(a);
    expect(await e.call('Nearest', 'coin', 0, 0, 0, 0.5)).toBe(Nothing);
    await e.call('Remove', 'coin');
    expect(await e.call('Count')).toBe(1);
    await e.call('Clear');
    expect(await e.call('ObjectCount' as never)).toBeUndefined();   // a property, not a method
    expect(e.g.get('ObjectCount')).toBe(0);
  });

  test('a sprite billboard takes its size and frames from the pixel art; Texture words, sprites and errors', async () => {
    const e = engine();
    const coin = await e.add('coin', 'sprite:coin');
    expect(get(coin, 'Shape')).toBe('billboard');
    expect(get(coin, 'Width')).toBeGreaterThan(0);
    expect(get(coin, 'FrameCount')).toBeGreaterThan(1);
    const box = await e.add('crate', 'cube:1');
    await set(box, 'Texture', 'crate');
    await set(box, 'TextureSize', 2);
    const ground = await e.add('ground', 'plane:20x20');
    await set(ground, 'Texture', 'grass');
    await set(box, 'Texture', 'crate');   // the same texture word: one picture
    await e.step();
    const images = e.props.GameImages as string[];
    expect(images).toHaveLength(3);   // the coin sheet, crate, grass
    expect(images.every(u => u.startsWith('data:image/png;base64,'))).toBe(true);
    const f = e.lastFrame();
    expect(f.o.find(o => o[0] === box.t.id)![12]).toBe(1);
    expect(f.o.find(o => o[0] === box.t.id)![14]).toBe(2);
    expect(f.o.find(o => o[0] === coin.t.id)![13]).toEqual([expect.any(Number), expect.any(Number), expect.any(Number)]);
    await expect(Promise.resolve().then(() => set(box, 'Texture', 'marble'))).rejects.toMatchObject({ number: 5, description: expect.stringMatching(/"marble" is not a texture/) });
    await set(box, 'Texture', '');
    expect(box.t.image).toBe(-1);
  });

  test('the camera: Follow places it behind the object and glides; LookAt; setting a position stops following', async () => {
    const e = engine();
    const p = await e.add('p', 'cube:1', 0, 0.5, 0);
    await e.call('Follow', p, 6, 3);
    expect(e.g.get('CameraZ')).toBeCloseTo(-6);
    expect(e.g.get('CameraY')).toBeCloseTo(3.5);
    expect(e.g.get('CameraPitch')).toBeLessThan(0);
    set(p, 'Yaw', 90);
    for (let i = 0; i < 120; i++) await e.step();
    expect(e.g.get('CameraX')).toBeCloseTo(-6, 1);
    expect(e.g.get('CameraYaw')).toBeCloseTo(90, 0);
    e.g.set('CameraX', 0); e.g.set('CameraY', 2); e.g.set('CameraZ', -10);
    await e.call('LookAt', 10, 2, 0);
    expect(e.g.get('CameraYaw')).toBeCloseTo(45);
    await e.step();
    expect(e.g.get('CameraX')).toBe(0);   // no longer following
  });

  test('ObjectAt: the nearest object under a screen point', async () => {
    const e = engine();
    e.g.set('CameraX', 0); e.g.set('CameraY', 0); e.g.set('CameraZ', -10); e.g.set('CameraPitch', 0);
    const near = await e.add('near', 'cube:1', 0, 0, 0);
    await e.add('far', 'cube:4', 0, 0, 10);
    expect(await e.call('ObjectAt', 160, 120)).toBe(near);
    expect(await e.call('ObjectAt', 160, 120, 'far')).not.toBe(Nothing);
    expect(await e.call('ObjectAt', 5, 5)).toBe(Nothing);
  });

  test('keys and the mouse, as GameView: KeyPressed during the next Tick, MouseX in screen px', async () => {
    const e = engine();
    const seen: boolean[] = [];
    e.handlers.Tick = () => { seen.push(e.g.call('keypressed', [32]) as boolean); };
    e.g.applyState({ UserAction: JSON.stringify({ verb: 'key', code: 32, down: 1, shift: 0 }) });
    await e.step(); await e.step();
    expect(seen).toEqual([true, false]);
    expect(e.g.call('keydown', [32])).toBe(true);
    e.g.applyState({ UserAction: JSON.stringify({ verb: 'mouse', kind: 'down', button: 1, shift: 0, x: 100, y: 50 }) });
    expect([e.g.get('MouseX'), e.g.get('MouseY'), e.g.get('MouseButton')]).toEqual([100, 50, 1]);
    expect(e.raised.find(r => r[0] === 'MouseDown')![1]).toEqual([1, 0, 100, 50]);
  });

  test('the screen drawing of a tick, and properties that change the frame', async () => {
    const e = engine({ Dither: false, Wobble: false, ScreenWidth: 640, ScreenHeight: 480 });
    e.handlers.Tick = () => { e.g.call('drawtext', [8, 8, 'Score: 3', 'yellow']); };
    await e.step();
    const f = e.lastFrame();
    expect(f.d).toEqual([['t', 8, 8, 'Score: 3', 'yellow', 12]]);
    expect(f.env[8]).toBe(0);
    expect(f.scr).toEqual([640, 480]);
  });

  test('a stopped game still shows what the program changes', async () => {
    const e = engine({ Running: false });
    await e.g.formLoaded();
    const before = e.sent.length;
    await e.add('x', 'cube:1');
    e.g.emitIfChanged();
    expect(e.sent.length).toBe(before + 1);
    e.g.emitIfChanged();
    expect(e.sent.length).toBe(before + 1);   // nothing new: nothing sent
    e.g.dispose();
  });
});

// --- in a running program --------------------------------------------------------------------------------------------

let container: HTMLElement;
let session: RunSession | undefined;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
afterEach(() => { if (session && session.state !== 'ended') session.end(); session = undefined; document.body.innerHTML = ''; });
const wait = (ms = 0) => new Promise(r => setTimeout(r, ms));

async function run(code: string, ms: number) {
  const p: Project = newProject();
  p.forms = [newForm('Form1', code)];
  p.startupForm = 'Form1';
  const c = newControl(p.forms[0], 'Game3DView', { left: 0, top: 0, width: 4800, height: 3600 }, null);
  c.name = 'Game3D1';
  p.forms[0].controls.push(c);
  const out: string[] = [];
  session = new RunSession(p, new InlineFormHost(container), {
    debugPrint: t => { out.push(t); }, onBreak: async () => 'end', onEnded: () => {},
    readFile: async () => { throw new VBRuntimeError(53); }, appPath: '/app',
  }, 'ide');
  await session.start();
  for (let i = 0; i < 20; i++) await wait();
  await wait(ms);
  return { out, el: container.querySelector<HTMLElement>(`[data-control-id="${c.id}"]`)! };
}

describe('Game3DView in a program', () => {
  test('a new control is named Game3D1 and is in the VBGAME3D.OCX component', () => {
    const p = newProject();
    const c = newControl(p.forms[0], 'Game3DView', { left: 0, top: 0, width: 4800, height: 3600 }, null);
    expect(c.name).toBe('Game3D1');
    expect(c.props.ScreenWidth).toBe(320);
  });

  test('VB code: Dim As Object3D, AddObject, Tick moves it, Collision names both, For Each over Objects', async () => {
    const r = await run([
      'Dim Ticks As Long, P As Object3D',
      'Private Sub Form_Load()',
      '  Set P = Game3D1.AddObject("player", "sphere:0.5:yellow", 0, 1, 0)',
      '  P.VX = 20',
      '  Game3D1.AddObject "wall", "box:1x2x4:gray", 3, 1, 0',
      '  P.Health = 3',
      'End Sub',
      'Private Sub Game3D1_Tick(ByVal DeltaTime As Single)',
      '  Ticks = Ticks + 1',
      'End Sub',
      'Private Sub Game3D1_Collision(ByVal A As Object, ByVal B As Object)',
      '  Dim o As Object3D, s As String',
      '  Debug.Print "hit " & A.Name & " " & B & " " & A.Health',
      '  For Each o In Game3D1.Objects()',
      '    s = s & o.Name',
      '  Next',
      '  Debug.Print s',
      '  Game3D1.Stop',
      'End Sub'].join('\n'), 400);
    expect(r.out.slice(0, 2)).toEqual(['hit player wall 3', 'playerwall']);
    expect(r.el.querySelector('canvas')).not.toBeNull();
  });

  test('the example in the AI notes runs without a run-time error', async () => {
    const errors: string[] = [];
    const box = vi.spyOn(InlineFormHost.prototype, 'runtimeErrorBox').mockImplementation(async e => { errors.push(`${e.number} ${e.description}`); return 'end'; });
    try {
      await run(GAME3D_EXAMPLE, 300);
      expect(errors).toEqual([]);
      const r = await session!.immediate('? Form1.Game3D1.Object("player").OnGround; Form1.Game3D1.Object("player").Bottom');
      // the player falls (AY = -15) onto the Solid ground plane and stands on it, so Space can jump
      const [onGround, bottom] = r.trim().split(/\s+/);
      expect(onGround).toBe('True');
      expect(Math.abs(Number(bottom))).toBeLessThan(0.1);
    } finally { box.mockRestore(); }
    expect(GAME3D_NOTES).toContain('Game3D1.AddObject');
    expect(GAME3D_EXAMPLE).toContain('player.OnGround Then player.VY = 6');
  });
});
