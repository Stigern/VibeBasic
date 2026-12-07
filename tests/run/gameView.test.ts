// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { VBRuntimeError } from '../../src/lang/errors';
import { Empty, VBRef, type VBValue } from '../../src/lang/values';
import { newControl, newForm, newProject } from '../../src/model/controls';
import { KIND, decodeFrame, encodeFrame, frameSceneKey, lookProblem, parseLook, textBox, type GameFrame } from '../../src/model/game';
import type { Project, PropValue } from '../../src/model/types';
import { PictureObject } from '../../src/run/objects/appObjects';
import { GameControl, SpriteObject, collisionSweep, frameList, type GameHost } from '../../src/run/objects/gameControl';
import { InlineFormHost } from '../../src/run/inlineFormHost';
import { RunSession } from '../../src/run/session';
import { GAME_EXAMPLE } from '../../src/ai/context';
import { FLAG } from '../../src/model/game';
import { generateSprite } from '../../src/sprite/generate';

// --- the engine on its own: a fake host, the clock and the ticks driven by hand ----------------------------------------

function engine(props: Record<string, PropValue> = {}, host: Partial<GameHost> = {}) {
  let clock = 1000;
  const raised: [string, VBValue[]][] = [];
  const sent: Record<string, PropValue>[] = [];
  const handlers: Record<string, (args: VBValue[]) => void | Promise<void>> = {};
  const p: Record<string, PropValue> = { Running: true, FrameRate: 60, ScreenWidth: 0, ScreenHeight: 0, WorldWidth: 0, WorldHeight: 0, ...props };
  const g = new GameControl({
    props: p, name: 'Game1',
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
  const add = async (...args: VBValue[]) => (await call('AddSprite', ...args)) as SpriteObject;
  const step = async (ms = 1000 / 60) => { clock += ms; await g.tick(); };
  const lastFrame = () => decodeFrame([...sent].reverse().find(x => 'GameFrame' in x)?.GameFrame)!;
  if (p.Running !== false) g.start();
  return { g, call, add, step, raised, sent, handlers, lastFrame, props: p };
}

describe('GameView looks', () => {
  test('shapes, text, emoji and picture files', () => {
    expect(parseLook('rect:40x20:red')).toMatchObject({ kind: KIND.rect, w: 40, h: 20, color: 'red' });
    expect(parseLook('box:10')).toMatchObject({ kind: KIND.rect, w: 10, h: 10, color: 'white' });
    expect(parseLook('circle:16:#ff0')).toMatchObject({ kind: KIND.ellipse, w: 32, h: 32, color: '#ff0' });
    expect(parseLook('ellipse:40x10:blue')).toMatchObject({ kind: KIND.ellipse, w: 40, h: 10 });
    expect(parseLook('text:Score:20:yellow')).toMatchObject({ kind: KIND.text, text: 'Score', size: 20, color: 'yellow' });
    expect(parseLook('🚀')).toMatchObject({ kind: KIND.text, text: '🚀', size: 32 });
    expect(parseLook('img\\ship.png')).toMatchObject({ kind: KIND.image, file: 'img\\ship.png' });
    expect(parseLook('rect:40x20:notacolour!')).toMatchObject({ color: 'white' });
    expect(parseLook('circle:8:255')).toMatchObject({ color: '#ff0000' });   // "circle:8:" & RGB(255, 0, 0)
    expect(parseLook('box:8:&HFF0000&')).toMatchObject({ color: '#0000ff' });
    expect(textBox('AB', 10)).toEqual([12, 12]);
  });

  test('the other words and orders a model writes for a shape', () => {
    expect(parseLook('rectangle:40x20:red')).toMatchObject({ kind: KIND.rect, w: 40, h: 20, color: 'red' });
    expect(parseLook('rect:40:20:red')).toMatchObject({ kind: KIND.rect, w: 40, h: 20, color: 'red' });
    expect(parseLook('oval:40x20:blue')).toMatchObject({ kind: KIND.ellipse, w: 40, h: 20, color: 'blue' });
    expect(parseLook('ball:8:green')).toMatchObject({ kind: KIND.ellipse, w: 16, h: 16, color: 'green' });
    expect(parseLook('circle:red:16')).toMatchObject({ kind: KIND.ellipse, w: 32, color: 'red' });
    expect(parseLook('circle:8:255')).toMatchObject({ w: 16, color: '#ff0000' });   // still size, then an RGB() colour
    expect(parseLook('label:Hi:20:yellow')).toMatchObject({ kind: KIND.text, text: 'Hi', size: 20, color: 'yellow' });
    expect(parseLook('Game over: press Space')).toMatchObject({ kind: KIND.text, text: 'Game over: press Space' });
  });

  test('look problems', () => {
    expect(lookProblem('triangle:20:red')).toMatch(/no shape "triangle"/);
    expect(lookProblem('circle:big:red')).toMatch(/"big" is not a size/);
    expect(lookProblem('text:Hi:big')).toMatch(/size in px/);
    for (const ok of ['rect:40x20:red', 'box:32', 'circle:8:255', 'circle:red:16', 'text:Hi', '🚀', 'Hi', 'Game over: press Space', 'ship.png', 'box:8:&HFF0000&']) expect(lookProblem(ok)).toBeNull();
  });

  test('sprite recipes are looks: parsed as pictures, checked with the fix', () => {
    expect(parseLook('sprite:alien:color=green')).toMatchObject({ kind: KIND.image, file: null, recipe: 'sprite:alien:color=green' });
    expect(parseLook('pixels:.r.|rrr')).toMatchObject({ kind: KIND.image, recipe: 'pixels:.r.|rrr' });
    expect(lookProblem('sprite:alien:seed=3')).toBeNull();
    expect(lookProblem('sprite:allien')).toMatch(/Did you mean "alien"/);
    expect(lookProblem('pixels:rr|r')).toBeNull();   // padded, with a warning
    expect(lookProblem('pixels:rr:r=redd')).toMatch(/Did you mean "red"/);
    expect(lookProblem('triangle:20:red')).toMatch(/"sprite:alien" \(pixel art\)/);
  });

  test('frame lists', () => {
    expect(frameList('0-3', 0)).toEqual([0, 1, 2, 3]);
    expect(frameList('3-1', 0)).toEqual([3, 2, 1]);
    expect(frameList('0,1,2,1', 0)).toEqual([0, 1, 2, 1]);
    expect(frameList('5', 4)).toEqual([1]);
    expect(frameList('x', 0)).toEqual([]);
  });
});

describe('GameView engine', () => {
  test('canonical scene keys ignore metadata and preserve all visual content', () => {
    const frame: GameFrame = { n: 3, t: 123, cam: [10, 20, 1], scr: [480, 360], s: [], d: [['t', 0, 0, '"t":123', 'white', 16]] };
    const key = frameSceneKey(encodeFrame(frame));
    expect(key).toBe(JSON.stringify({ cam: frame.cam, scr: frame.scr, s: frame.s, d: frame.d }));
    expect(frameSceneKey(encodeFrame({ ...frame, n: 4, t: 140 }))).toBe(key);
    expect(frameSceneKey(JSON.stringify(frame))).toBeNull();
  });

  test('initially stopped: form load sends the initial scene and starts idle updates without ticks', async () => {
    vi.useFakeTimers();
    const e = engine({ Running: false }, { schedule: undefined });
    try {
      const sprite = await e.add('ship', 'box:10', 15, 20);
      e.call('DrawText', 25, 30, 'Press Start');
      await e.g.formLoaded();
      expect(e.sent).toHaveLength(1);
      expect(e.lastFrame().s[0].slice(2, 4)).toEqual([15, 20]);
      expect(e.lastFrame().d[0]).toEqual(['t', 25, 30, 'Press Start', 'white', 16]);
      sprite.setMember('X', [], 35);
      await vi.advanceTimersByTimeAsync(300);
      expect(e.lastFrame().s[0][2]).toBe(35);
      expect(e.sent).toHaveLength(2);
      expect(e.raised).toEqual([]);
      expect(e.g.get('Running')).toBe(false);
    } finally {
      e.g.dispose();
      vi.useRealTimers();
    }
  });

  test('stopped: what the program draws or moves afterwards is still sent (a "Game over"), and only when it changed', async () => {
    const e = engine();
    await e.add('p', 'box:10', 10, 10);
    await e.step();
    e.call('Stop');
    const n = e.sent.length;
    e.g.emitIfChanged();
    expect(e.sent.length).toBe(n);   // nothing changed
    e.call('DrawText', 100, 100, 'Game over', 'red', 40);
    e.g.emitIfChanged();
    expect(e.sent.length).toBe(n + 1);
    expect(e.lastFrame().d).toEqual([['t', 100, 100, 'Game over', 'red', 40]]);
    e.g.emitIfChanged();
    expect(e.sent.length).toBe(n + 1);
  });

  test('sprites move by velocity and acceleration; the frame carries them in layer order', async () => {
    const e = engine();
    const a = await e.add('ball', 'circle:10:red', 100, 100);
    const b = await e.add('wall', 'rect:20x200:gray', 400, 100);
    a.setMember('VX', [], 120);
    a.setMember('AY', [], 600);
    b.setMember('Layer', [], -1);
    await e.step(100);
    expect(a.getMember('X', [])).toBeCloseTo(112);
    expect(a.getMember('VY', [])).toBeCloseTo(60);
    expect(a.getMember('Y', [])).toBeCloseTo(106);
    const f = e.lastFrame();
    expect(f.s.map(s => s[0])).toEqual([2, 1]);   // the wall (layer -1) is drawn first
    expect(f.scr).toEqual([480, 360]);
    expect(f.s[1].slice(0, 6)).toEqual([1, KIND.ellipse, 112, 106, 20, 20]);
  });

  test('Tick gets DeltaTime (at most 0.1 s); the draw list is the last tick\'s', async () => {
    const e = engine();
    e.handlers.Tick = () => { void e.call('DrawText', 10, 20, 'Hi', 'yellow'); };
    await e.step(16);
    await e.step(500);
    const ticks = e.raised.filter(r => r[0] === 'Tick').map(r => r[1][0] as number);
    expect(ticks[0]).toBeCloseTo(0.016);
    expect(ticks[1]).toBe(0.1);
    expect(e.lastFrame().d).toEqual([['t', 10, 20, 'Hi', 'yellow', 16]]);
  });

  test('each outgoing scene is built and serialized once, including after Stop', async () => {
    const sizePx = vi.fn(() => ({ w: 480, h: 360 }));
    const e = engine({}, { sizePx });
    await e.add('ship', 'box:10', 15, 20);
    const stringify = vi.spyOn(JSON, 'stringify');
    let runningBuilds: number;
    let stoppedBuilds: number;
    let serializations: number;
    try {
      sizePx.mockClear();
      await e.step(10);
      runningBuilds = sizePx.mock.calls.length;
      e.call('Stop');
      e.call('DrawText', 25, 30, 'Stopped');
      sizePx.mockClear();
      e.g.emitIfChanged();
      stoppedBuilds = sizePx.mock.calls.length;
      serializations = stringify.mock.calls.length;
    } finally {
      stringify.mockRestore();
    }
    expect(runningBuilds).toBe(2);   // camera and scene
    expect(stoppedBuilds).toBe(1);
    expect(serializations).toBe(2);
    expect(e.lastFrame()).toMatchObject({ n: 2, t: 1010 });
  });

  test('Collision is raised once when two sprites start to overlap (older sprite first); circles collide as circles', async () => {
    const e = engine();
    const p = await e.add('player', 'circle:10', 0, 0);
    await e.add('rock', 'circle:10', 30, 0);
    await e.add('corner', 'rect:10x10', 15, 15);   // touches neither circle's round edge yet: its box would
    p.setMember('VX', [], 600);
    await e.step(10);   // x 6: 24 apart, radii sum 20 -> no
    expect(e.raised.filter(r => r[0] === 'Collision')).toEqual([]);
    await e.step(10);   // x 12: 18 apart -> collides
    await e.step(10);   // still overlapping: no second event
    const hits = e.raised.filter(r => r[0] === 'Collision').map(r => r[1].map(v => (v as SpriteObject).getMember('Name', [])));
    expect(hits).toEqual([['player', 'rock']]);
  });

  test('Collision preserves sprite order and skips removed sprites despite a different spatial order', async () => {
    const e = engine();
    const a = await e.add('a', 'box:20', 8, 0);
    const b = await e.add('b', 'circle:10', -2, 0);
    const c = await e.add('c', 'box:20', 0, -5);
    const d = await e.add('d', 'circle:10', -5, -5);
    b.setMember('Layer', [], -5);
    const hits: string[][] = [];
    e.handlers.Collision = args => {
      hits.push(args.map(s => (s as SpriteObject).getMember('Name', []) as string));
      if (args[0] === a && args[1] === b) c.callMethod('Remove', []);
    };
    await e.step();
    expect(hits).toEqual([['a', 'b'], ['a', 'd'], ['b', 'd']]);
    await e.step();
    expect(hits).toHaveLength(3);
    d.setMember('Y', [], 100);
    await e.step();
    d.setMember('Y', [], -5);
    await e.step();
    expect(hits.slice(3)).toEqual([['a', 'd'], ['b', 'd']]);
  });

  test('Collision bounds use the full radius of a round ellipse and preserve strict edge contact', async () => {
    const e = engine();
    const ellipse = await e.add('ellipse', 'ellipse:20x19.6', -20, -20);
    const overlap = await e.add('overlap', 'box:1', -20, -9.6);
    await e.add('tangent', 'box:2', -9, -20);
    const hits: VBValue[][] = [];
    e.handlers.Collision = args => { hits.push(args); };
    await e.step();
    expect(hits).toEqual([[ellipse, overlap]]);
  });

  test.each(['horizontal', 'vertical'])('Collision rejects distant pairs in a sparse %s scene', async layout => {
    const e = engine();
    const widths: ReturnType<typeof vi.spyOn>[] = [];
    for (let i = 0; i < 100; i++) {
      const s = await e.add('sprite', 'circle:1', layout === 'horizontal' ? i * 4 : 0, layout === 'vertical' ? i * 4 : 0);
      widths.push(vi.spyOn(s.s, 'dw', 'get'));
    }
    await e.step();
    expect(e.raised.map(([event]) => event)).toEqual(['Tick']);
    const widthReads = widths.reduce((total, width) => total + width.mock.calls.length, 0);
    expect(widthReads).toBeLessThan(500);
  });

  test('Collision sweep avoids projected pairs for two distant columns of separated sprites', () => {
    const bounds = Array.from({ length: 100 }, (_, order) => {
      const x = (order % 2) * 1000000, y = order * 4;
      return { order, left: x - 1, right: x + 1, top: y - 1, bottom: y + 1, valid: true };
    });
    expect(collisionSweep(bounds)).toMatchObject({ start: 'top', pairs: 0 });
  });

  test('MoveTo travels at its speed and raises Arrived; Remove takes a sprite out of the frame', async () => {
    const e = engine();
    const s = await e.add('unit', 'box:10', 0, 0);
    s.callMethod('MoveTo', [100, 0, 500]);
    expect(s.getMember('Moving', [])).toBe(true);
    await e.step(100);
    expect(s.getMember('X', [])).toBeCloseTo(50);
    await e.step(100);
    expect(s.getMember('X', [])).toBe(100);
    expect(e.raised.some(r => r[0] === 'Arrived')).toBe(true);
    s.callMethod('Remove', []);
    await e.step();
    expect(e.lastFrame().s).toEqual([]);
    expect(s.getMember('Removed', [])).toBe(true);
  });

  test('keys: KeyDown while held, KeyPressed and KeyReleased for one tick; blur lets go of every key', async () => {
    const e = engine();
    const key = (code: number, down: number) => e.g.applyState({ UserAction: JSON.stringify({ verb: 'key', code, down, shift: 0 }) });
    key(37, 1);
    expect(e.call('KeyDown', 37)).toBe(true);
    expect(e.call('KeyPressed', 37)).toBe(true);
    await e.step();
    expect(e.call('KeyPressed', 37)).toBe(false);
    expect(e.call('KeyDown', 37)).toBe(true);
    key(37, 0);
    expect(e.call('KeyReleased', 37)).toBe(true);
    key(32, 1);
    e.g.applyState({ UserAction: JSON.stringify({ verb: 'blur' }) });
    expect(e.call('KeyDown', 32)).toBe(false);
    expect(e.raised.filter(r => r[0] === 'KeyDown').map(r => r[1][0])).toEqual([37, 32]);
  });

  test('key transitions during an awaited Tick are visible to the next Tick', async () => {
    const e = engine();
    const key = (down: number) => e.g.applyState({ UserAction: JSON.stringify({ verb: 'key', code: 32, down }) });
    let release!: () => void;
    const slow = new Promise<void>(r => { release = r; });
    const edges = () => [e.call('KeyPressed', 32), e.call('KeyReleased', 32)];
    const snapshots: (VBValue | Promise<VBValue>)[][] = [];
    e.handlers.Tick = async () => {
      snapshots.push(edges());
      await slow;
      snapshots.push(edges());
    };
    const first = e.step();
    key(1);
    expect(e.call('KeyDown', 32)).toBe(true);
    key(0);
    expect(e.call('KeyDown', 32)).toBe(false);
    release();
    await first;
    await e.step();
    await e.step();
    expect(snapshots).toEqual([
      [false, false], [false, false],
      [true, true], [true, true],
      [false, false], [false, false],
    ]);
  });

  test('camera: Follow centres on a sprite inside the world; mouse positions are world positions', async () => {
    const e = engine({ WorldWidth: 1000, WorldHeight: 360 });
    const p = await e.add('hero', 'box:10', 600, 200);
    await e.call('Follow', p);
    await e.step();
    expect(e.lastFrame().cam).toEqual([360, 0, 1]);
    p.setMember('X', [], 950);
    await e.step();
    expect(e.lastFrame().cam[0]).toBe(520);   // clamped to the world's right edge
    e.g.applyState({ UserAction: JSON.stringify({ verb: 'mouse', kind: 'down', button: 1, shift: 0, x: 10, y: 20 }) });
    expect(e.g.get('MouseX')).toBe(530);
    expect(e.g.get('MouseButton')).toBe(1);
    expect(e.raised.find(r => r[0] === 'MouseDown')![1]).toEqual([1, 0, 530, 20]);
  });

  test('a release outside the game clears that button without clicking, and blur clears all buttons', () => {
    const e = engine();
    const action = (report: object) => e.g.applyState({ UserAction: JSON.stringify(report) });
    action({ verb: 'mouse', kind: 'down', button: 1, x: 10, y: 10 });
    action({ verb: 'mouse', kind: 'down', button: 2, x: 10, y: 10 });
    action({ verb: 'mouse', kind: 'up', button: 1, x: -1, y: -1, click: false });
    expect(e.g.get('MouseButton')).toBe(2);
    expect(e.raised.at(-1)).toEqual(['MouseUp', [1, 0, -1, -1]]);
    action({ verb: 'blur' });
    expect(e.g.get('MouseButton')).toBe(0);
    action({ verb: 'mouse', kind: 'down', button: 1, x: 10, y: 10 });
    action({ verb: 'mouse', kind: 'up', button: 1, x: 10, y: 10 });
    expect(e.raised.at(-1)).toEqual(['Click', []]);
  });

  test('a fixed logical screen; queries Sprite, Sprites, Count, Touching, SpriteAt, Nearest', async () => {
    const e = engine({ ScreenWidth: 320 });
    expect(e.g.screen()).toEqual([320, 240]);
    await e.add('rock', 'box:10', 10, 10);
    const r2 = await e.add('rock', 'box:10', 100, 10);
    const p = await e.add('player', 'box:10', 104, 12);
    r2.setMember('Tag', [], 'enemy');
    expect(e.call('Count', 'rock')).toBe(2);
    expect(e.call('Count', 'ENEMY')).toBe(1);
    expect(e.call('Count')).toBe(3);
    expect((e.call('Sprite', 'player') as SpriteObject).s).toBe(p.s);
    expect(e.call('Sprite', 'nobody')).toMatchObject({ kind: 'nothing' });
    expect((e.call('Touching', p, 'rock') as SpriteObject).s).toBe(r2.s);
    expect((e.call('SpriteAt', 11, 11) as SpriteObject).getMember('X', [])).toBe(10);
    expect((e.call('Nearest', 'rock', 0, 0) as SpriteObject).getMember('X', [])).toBe(10);
    expect(e.call('Nearest', 'rock', 0, 0, 5)).toMatchObject({ kind: 'nothing' });
    await e.call('Remove', 'rock');
    expect(e.call('Count')).toBe(1);
  });

  test('sprite members: edges, Speed / Direction, own properties, a missing one is error 438', async () => {
    const e = engine();
    const s = await e.add('ship', 'rect:40x20', 100, 100);
    expect([s.getMember('Left', []), s.getMember('Top', []), s.getMember('Right', []), s.getMember('Bottom', [])]).toEqual([80, 90, 120, 110]);
    s.setMember('Scale', [], 2);
    expect(s.getMember('Width', [])).toBe(80);
    s.setMember('Left', [], 0);
    expect(s.getMember('X', [])).toBe(40);
    s.setMember('Angle', [], 90);
    s.setMember('Speed', [], 50);   // no velocity yet: along Angle
    expect(s.getMember('VY', [])).toBeCloseTo(50);
    s.setMember('Direction', [], 180);
    expect(s.getMember('VX', [])).toBeCloseTo(-50);
    s.setMember('Health', [], 3);
    expect(s.getMember('Health', [])).toBe(3);
    expect(() => s.getMember('Ammo', [])).toThrow(/438|Ammo/);
    expect(s.callMethod('DistanceTo', [40, 130])).toBe(30);
    expect(s.callMethod('AngleTo', [40, 0])).toBe(270);
  });

  test('an explicit Direction persists while stationary, independently of Angle', async () => {
    const e = engine();
    const s = await e.add('ship', 'box:10', 0, 0);
    s.setMember('Direction', [], 450);
    s.setMember('Angle', [], 30);
    expect(s.getMember('Direction', [])).toBe(90);
    expect(s.getMember('Speed', [])).toBe(0);
    s.setMember('Speed', [], 100);
    expect(s.getMember('VX', [])).toBeCloseTo(0);
    expect(s.getMember('VY', [])).toBeCloseTo(100);
    expect(s.getMember('Angle', [])).toBe(30);
    s.setMember('Speed', [], 0);
    expect(s.getMember('Direction', [])).toBe(90);
  });

  test('concurrent sprites using one picture wait for and reuse its dimensions', async () => {
    let resolve!: (size: [number, number]) => void;
    const pending = new Promise<[number, number]>(r => { resolve = r; });
    const imageSize = vi.fn(() => pending);
    const e = engine({}, { resolveAsset: ref => ref.asset, imageSize });
    const pic = new PictureObject({ asset: 'ship' });
    const both = Promise.allSettled([e.add('a', pic), e.add('b', pic)]);
    resolve([96, 48]);
    expect(await both).toMatchObject([
      { status: 'fulfilled', value: { s: { w: 96, h: 48, image: 0 } } },
      { status: 'fulfilled', value: { s: { w: 96, h: 48, image: 0 } } },
    ]);
    const c = await e.add('c', pic);
    expect(c.getMember('Width', [])).toBe(96);
    expect(imageSize).toHaveBeenCalledTimes(1);
    expect(e.sent).toEqual([{ GameImages: ['ship'] }]);
  });

  test('a failed picture lookup can be retried without publishing an incomplete image', async () => {
    const failure = new Error('image size lookup failed');
    const size: [number, number] = [96, 48];
    const imageSize = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(size);
    const e = engine({}, { resolveAsset: ref => ref.asset, imageSize });
    const pic = new PictureObject({ asset: 'ship' });
    const both = Promise.allSettled([e.add('a', pic), e.add('b', pic)]);
    expect(await both).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);
    expect(e.sent).toEqual([]);
    expect(e.call('Count')).toBe(0);
    expect((await e.add('c', pic)).getMember('Width', [])).toBe(96);
    expect(imageSize).toHaveBeenCalledTimes(2);
    expect(e.sent).toEqual([{ GameImages: ['ship'] }]);
  });

  test('a sprite recipe makes one sharp picture per recipe, sized by its size, with its own animation running', async () => {
    const imageSize = vi.fn(async () => [1, 1] as [number, number]);
    const e = engine({}, { imageSize });
    const a = await e.add('a', 'sprite:hero');
    const b = await e.add('b', 'sprite:hero');
    await e.add('c', 'sprite:coin');
    const sheet = generateSprite('sprite:hero');
    expect(imageSize).not.toHaveBeenCalled();
    const images = e.sent.filter(x => 'GameImages' in x);
    expect(images).toHaveLength(2);
    expect((images[1].GameImages as string[])[0]).toMatch(/^data:image\/png;base64,/);
    expect(a.getMember('Width', [])).toBe(sheet.w * sheet.size);
    expect(a.getMember('Height', [])).toBe(sheet.h * sheet.size);
    expect(a.getMember('FrameCount', [])).toBe(sheet.frames);
    expect([a.s.image, b.s.image]).toEqual([0, 0]);
    for (let i = 0; i < 6; i++) await e.step(100);   // idle runs at 2 fps: frame 1 after half a second (a tick is 0.1 s at most)
    expect(a.getMember('Frame', [])).toBe(1);
    const f = e.lastFrame().s[0];
    expect(f[8] & FLAG.pixel).toBe(FLAG.pixel);
    expect(f[10]).toEqual([0, 1, sheet.w, sheet.h]);
  });

  test('Animate takes the animation of a sprite by name; a wrong name lists the ones it has', async () => {
    const e = engine();
    const p = await e.add('p', 'sprite:hero');
    p.callMethod('Animate', ['walk']);
    expect(p.s.anim).toMatchObject({ list: [2, 0, 3, 0], fps: 8, loop: true });
    p.callMethod('Animate', ['Walk', 4]);
    expect(p.s.anim?.fps).toBe(4);
    p.callMethod('Animate', ['0-1']);
    expect(p.s.anim?.list).toEqual([0, 1]);
    expect(() => p.callMethod('Animate', ['jump'])).toThrow(/no animation "jump"; it has "idle", "walk"/);
    const box = await e.add('box', 'box:10');
    expect(() => box.callMethod('Animate', ['walk'])).toThrow(/"walk" is not an animation of this sprite/);
    const boom = await e.add('boom', 'sprite:explosion');
    expect(boom.s.anim).toMatchObject({ loop: false });
    for (let i = 0; i < 4; i++) await e.step(100);
    expect(boom.getMember('Frame', [])).toBe(5);   // 6 frames at 14 fps: the last one after 0.36 s
    expect(boom.getMember('Removed', [])).toBe(false);
    await e.step(100);
    expect(boom.getMember('Removed', [])).toBe(true);   // an effect that plays once removes itself
    const kept = await e.add('kept', 'sprite:explosion');
    kept.callMethod('Animate', ['play']);   // the program's own Animate: stays on the last frame
    for (let i = 0; i < 10; i++) await e.step(100);
    expect([kept.getMember('Removed', []), kept.getMember('Frame', [])]).toEqual([false, 5]);
    expect((await e.add('still', 'sprite:hero:speed=0')).s.anim).toBeNull();
  });

  test('a bad sprite recipe is run-time error 5 with the fix', async () => {
    const e = engine();
    await expect(e.add('x', 'sprite:allien')).rejects.toMatchObject({ number: 5, description: expect.stringMatching(/Did you mean "alien"/) });
    expect(e.call('Count')).toBe(0);
  });

  test('SaveSprite writes a PNG of the sheet; LoadSprite gives one frame as a Picture', async () => {
    const saved: [string, Uint8Array][] = [];
    const e = engine({}, { saveBytes: async (path, bytes) => { saved.push([path, bytes]); } });
    await e.call('SaveSprite', 'sprite:coin', 'coin.png');
    const sheet = generateSprite('sprite:coin');
    const head = new DataView(saved[0][1].buffer, saved[0][1].byteOffset + 16, 8);
    expect(saved[0][0]).toBe('coin.png');
    expect([head.getUint32(0), head.getUint32(4)]).toEqual([sheet.w * sheet.frames * sheet.size, sheet.h * sheet.size]);
    await e.call('SaveSprite', 'sprite:coin', 'small.png', 1);
    expect(new DataView(saved[1][1].buffer, saved[1][1].byteOffset + 16, 4).getUint32(0)).toBe(sheet.w * sheet.frames);
    const pic = e.call('LoadSprite', 'sprite:tree') as PictureObject;
    expect(pic).toBeInstanceOf(PictureObject);
    expect(pic.pictureRef?.asset).toMatch(/^data:image\/png;base64,/);
    expect(() => e.call('LoadSprite', 'sprite:nope')).toThrow(/Unknown sprite preset/);
    expect(() => engine().call('SaveSprite', 'sprite:coin', 'x.png')).toThrow(VBRuntimeError);
  });

  test('Stop holds the loop; ticks while the last Tick still runs are skipped', async () => {
    const e = engine();
    let release!: () => void;
    e.handlers.Tick = () => {};
    const slow = new Promise<void>(r => { release = r; });
    let first = true;
    const raise = (e.g as unknown as { h: { raise: (n: string, a: VBRef[]) => Promise<void> } }).h;
    const orig = raise.raise;
    raise.raise = async (n, a) => { if (n === 'Tick' && first) { first = false; await slow; } return orig(n, a); };
    const t1 = e.step();
    await e.step();   // skipped: the first is still running
    release();
    await t1;
    expect(e.raised.filter(r => r[0] === 'Tick').length).toBe(1);
    e.call('Stop');
    expect(e.g.get('Running')).toBe(false);
    await e.step();
    expect(e.raised.filter(r => r[0] === 'Tick').length).toBe(1);
    expect(Empty).toBe(Empty);
  });

  test('Stop and Start report changes to the window once', () => {
    const e = engine();
    e.call('Stop');
    e.call('Stop');
    e.call('Start');
    e.call('Start');
    expect(e.sent).toEqual([{ Running: false }, { Running: true }]);
  });
});

// --- in a running program --------------------------------------------------------------------------------------------

let container: HTMLElement;
let session: RunSession | undefined;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); });
afterEach(() => { if (session && session.state !== 'ended') session.end(); session = undefined; document.body.innerHTML = ''; });
const wait = (ms = 0) => new Promise(r => setTimeout(r, ms));

async function run(code: string, ms: number, props: Record<string, PropValue> = {}, picture = false, sprites?: Record<string, string>) {
  const p: Project = newProject();
  if (sprites) p.sprites = sprites;
  p.forms = [newForm('Form1', code)];
  p.startupForm = 'Form1';
  const c = newControl(p.forms[0], 'GameView', { left: 0, top: 0, width: 4800, height: 3600 }, null);
  c.name = 'Game1'; Object.assign(c.props, props);
  p.forms[0].controls.push(c);
  if (picture) {
    const pic = newControl(p.forms[0], 'PictureBox', { left: 4900, top: 0, width: 1200, height: 1200 }, null);
    pic.name = 'Picture1';
    p.forms[0].controls.push(pic);
  }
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

describe('GameView in a program', () => {
  test('a look "@name" is the project sprite of that name; an unknown name is error 5', async () => {
    const errors: string[] = [];
    const box = vi.spyOn(InlineFormHost.prototype, 'runtimeErrorBox').mockImplementation(async e => { errors.push(`${e.number} ${e.description}`); return 'end'; });
    try {
      const r = await run([
        'Private Sub Form_Load()',
        '    Dim a As Sprite, b As Sprite',
        '    Set a = Game1.AddSprite("p", "@Player", 100, 100)',
        '    Set b = Game1.AddSprite("q", "sprite:coin:size=2", 100, 100)',
        '    Debug.Print a.Width = b.Width; a.Height = b.Height',
        '    Game1.AddSprite "x", "@nobody", 0, 0',
        'End Sub'].join('\n'), 50, {}, false, { player: 'sprite:coin:size=2' });
      expect(r.out[0]).toBe('TrueTrue');
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/^5 .*no sprite named @nobody/);
    } finally { box.mockRestore(); }
  });

  test('the example in the AI notes runs: a player, a coin each second, no run-time error', async () => {
    const errors: string[] = [];
    const box = vi.spyOn(InlineFormHost.prototype, 'runtimeErrorBox').mockImplementation(async e => { errors.push(`${e.number} ${e.description}`); return 'end'; });
    try {
      const code = GAME_EXAMPLE.replace('End Sub', '    Debug.Print "player"; player.X; player.Y\nEnd Sub');
      const r = await run(code, 1300);
      expect(errors).toEqual([]);
      expect(r.out[0]).toBe('player 400  300 ');
      await session!.immediate('Debug.Print "coins"; Form1.Game1.Count("coin")');
      expect(r.out.at(-1)).toMatch(/^coins [1-9]/);
    } finally { box.mockRestore(); }
  });

  test('VB code: AddSprite returns a Sprite, Tick moves it, Collision names both, Sprites() works with For Each', async () => {
    const r = await run([
      'Dim Ticks As Long, P As Sprite',
      'Private Sub Form_Load()',
      '  Set P = Game1.AddSprite("player", "circle:10:yellow", 50, 50)',
      '  P.VX = 600',
      '  Game1.AddSprite "rock", "🪨", 120, 50',
      '  Dim s',
      '  For Each s In Game1.Sprites()',
      '    Debug.Print s.Name; " "; s.Width',
      '  Next',
      '  For Each s In Game1.Sprites("nothing here")',
      '    Debug.Print "never"',
      '  Next',
      'End Sub',
      'Private Sub Game1_Tick(ByVal DeltaTime As Single)',
      '  Ticks = Ticks + 1',
      '  If Ticks = 3 Then Debug.Print "ticking"',
      'End Sub',
      'Private Sub Game1_Collision(ByVal A As Object, ByVal B As Object)',
      '  If B = "rock" Then Debug.Print A.Name; " hit "; B.Name: B.Remove',
      'End Sub', '',
    ].join('\n'), 400);
    expect(r.out.slice(0, 2)).toEqual(['player  20 ', 'rock  38.4 ']);
    expect(r.out).toContain('ticking');
    expect(r.out).toContain('player hit rock');
    expect(r.el.querySelector('canvas.game-canvas')).not.toBeNull();
  });

  test('VB code: sprite looks, a named animation and LoadSprite into a PictureBox', async () => {
    const r = await run([
      'Dim P As Sprite',
      'Private Sub Form_Load()',
      '  Set P = Game1.AddSprite("hero", "sprite:knight:color=steelblue", 100, 100)',
      '  P.Animate "walk"',
      '  Dim i As Integer',
      '  For i = 1 To 3',
      '    Game1.AddSprite "alien", "sprite:alien:seed=" & i, 60 * i, 40',
      '  Next',
      '  Debug.Print P.Width; P.FrameCount; Game1.Count("alien")',
      '  Set Picture1.Picture = Game1.LoadSprite("sprite:tree")',
      'End Sub', '',
    ].join('\n'), 200, {}, true);
    const sheet = generateSprite('sprite:knight');
    expect(r.out[0]).toBe(` ${sheet.w * sheet.size}  ${sheet.frames}  3 `);
  });

  test('one click on the canvas is one MouseDown, in the pixels of the game (not the twips of the window as well)', async () => {
    const r = await run([
      'Private Sub Game1_MouseDown(Button As Integer, Shift As Integer, X As Single, Y As Single)',
      '  Debug.Print "down"; Button; X; Y',
      'End Sub', '',
    ].join('\n'), 50);
    const canvas = r.el.querySelector('canvas')!;
    for (const type of ['mousedown', 'mouseup']) canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: 30, clientY: 40 }));
    await wait(100);
    expect(r.out).toEqual(['down 1  30  40 ']);
  });

  test('the keys of the window reach KeyDown', async () => {
    const r = await run([
      'Private Sub Game1_Tick(ByVal DeltaTime As Single)',
      '  Static Done As Boolean',
      '  If Game1.KeyDown(vbKeyLeft) And Not Done Then Debug.Print "left": Done = True',
      'End Sub', '',
    ].join('\n'), 50);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', keyCode: 37 } as KeyboardEventInit));
    await wait(150);
    expect(r.out).toEqual(['left']);
  });
});

describe('GameView: a property of the program\'s own', () => {
  test('on a Sprite variable, set in a Sub and read in Tick (live qwen, a platform game)', async () => {
    const errors: string[] = [];
    const box = vi.spyOn(InlineFormHost.prototype, 'runtimeErrorBox').mockImplementation(async e => { errors.push(`${e.number} ${e.description}`); return 'end'; });
    try {
      const r = await run([
        'Private Sub AddSlime(ByVal x As Single, ByVal lo As Single)',
        '    Dim s As Sprite',
        '    Set s = Game1.AddSprite("slime", "sprite:slime:color=lime,seed=" & CStr(3), x, 100)',
        '    s.PatrolLeft = lo',
        '    s.Value = 1',
        '    s.Animate "walk"',
        'End Sub',
        'Private Sub Form_Load()',
        '    AddSlime 50, 20',
        '    Game1.Start',
        'End Sub',
        'Private Sub Game1_Tick(ByVal DeltaTime As Single)',
        '    Dim s As Sprite',
        '    For Each s In Game1.Sprites("slime")',
        '        If s.X < s.PatrolLeft Then s.X = s.PatrolLeft',
        '    Next',
        'End Sub',
      ].join('\n'), 300);
      expect(errors).toEqual([]);
      await session!.immediate('Debug.Print Form1.Game1.Sprite("slime").PatrolLeft');
      expect(r.out.at(-1)).toBe(' 20 ');
    } finally { box.mockRestore(); }
  });
});

// --- Solid sprites: platforms, floors and walls -----------------------------------------------------------------------

describe('Solid sprites', () => {
  const get = (s: SpriteObject, n: string) => s.getMember(n, []);
  const set = (s: SpriteObject, n: string, v: VBValue) => s.setMember(n, [], v);

  test('MoveTo keeps a blocked target pending and raises Arrived only when it reaches it', async () => {
    const e = engine();
    const wall = await e.add('wall', 'rect:10x200', 0, 0);
    set(wall, 'Solid', true);
    const p = await e.add('p', 'box:10', -10, 0);
    p.callMethod('MoveTo', [-8, 0, 200]);
    await e.step();
    expect(get(p, 'X')).toBe(-10);
    expect(e.raised.some(([event]) => event === 'Arrived')).toBe(false);
    expect(get(p, 'Moving')).toBe(true);
    wall.callMethod('Remove', []);
    await e.step();
    await e.step();
    expect(get(p, 'X')).toBe(-8);
    expect(get(p, 'Moving')).toBe(false);
    expect(e.raised.filter(([event]) => event === 'Arrived')).toEqual([['Arrived', [p]]]);
  });

  test('a fast sprite hits the first thin wall even if that wall is created later', async () => {
    const e = engine();
    const far = await e.add('far', 'rect:2x200', 12, 0);
    const near = await e.add('near', 'rect:2x200', 0, 0);
    set(far, 'Solid', true);
    set(near, 'Solid', true);
    const p = await e.add('p', 'box:8', -6, 0);
    set(p, 'VX', 14400);
    set(p, 'VY', 180);
    await e.step();
    expect(get(p, 'Right')).toBe(-1);
    expect(get(p, 'VX')).toBe(0);
    expect(get(p, 'Y')).toBeCloseTo(3);
    expect(get(p, 'VY')).toBe(180);
    expect(e.raised.filter(([event]) => event === 'Collision')).toEqual([['Collision', [near, p]]]);
  });

  test('a fast sprite lands on a thin Solid floor, including when the endpoint is underneath', async () => {
    const e = engine();
    const floor = await e.add('floor', 'rect:100x2', 0, 0);
    set(floor, 'Solid', true);
    const p = await e.add('p', 'box:8', 0, -6);
    set(p, 'VY', 720);
    await e.step();
    expect(get(p, 'Bottom')).toBe(-1);
    expect(get(p, 'VY')).toBe(0);
    expect(get(p, 'OnGround')).toBe(true);
    expect(e.raised.filter(([event]) => event === 'Collision')).toEqual([['Collision', [floor, p]]]);
  });

  test('a Solid wall stops a sprite at its side, stops its speed that way, and Collision is raised once', async () => {
    const e = engine();
    const wall = await e.add('wall', 'rect:20x100:gray', 200, 100);
    set(wall, 'Solid', true);
    const p = await e.add('p', 'box:20:red', 100, 100);
    set(p, 'VX', 300);
    for (let i = 0; i < 60; i++) await e.step();
    expect(get(p, 'Right')).toBeCloseTo(190, 3);
    expect(get(p, 'VX')).toBe(0);
    expect(get(p, 'OnGround')).toBe(false);
    expect(e.raised.filter(r => r[0] === 'Collision')).toHaveLength(1);
  });

  test('gravity onto a Solid floor: the sprite lands on top, OnGround is True, and a jump leaves the ground', async () => {
    const e = engine();
    const floor = await e.add('floor', 'rect:400x20:green', 200, 300);
    set(floor, 'Solid', true);
    const p = await e.add('p', 'box:20:red', 200, 100);
    set(p, 'AY', 900);
    for (let i = 0; i < 90; i++) await e.step();
    expect(get(p, 'Bottom')).toBeCloseTo(290, 0);
    expect(get(p, 'VY')).toBe(0);
    expect(get(p, 'OnGround')).toBe(true);
    set(p, 'VY', -400);
    await e.step(); await e.step();
    expect(get(p, 'OnGround')).toBe(false);
    expect(get(p, 'Bottom')).toBeLessThan(290);
    for (let i = 0; i < 120; i++) await e.step();
    expect(get(p, 'OnGround')).toBe(true);   // back down on the floor
  });

  test('walking into a low step goes up onto it; a tall block stops it', async () => {
    const e = engine();
    const floor = await e.add('floor', 'rect:800x20:green', 400, 300);
    set(floor, 'Solid', true);
    const step = await e.add('step', 'rect:40x6:gray', 300, 287);   // 6 px high, on the floor
    set(step, 'Solid', true);
    const p = await e.add('p', 'box:20:red', 200, 280);
    set(p, 'AY', 900);
    set(p, 'VX', 120);
    for (let i = 0; i < 60; i++) await e.step();
    expect(get(p, 'X')).toBeGreaterThan(300);   // went over the step
    const block = await e.add('block', 'rect:40x60:gray', 500, 260);
    set(block, 'Solid', true);
    set(p, 'VX', 120);
    for (let i = 0; i < 120; i++) { set(p, 'VX', 120); await e.step(); }
    expect(get(p, 'Right')).toBeCloseTo(480, 0);
  });

  test('OnGround is read-only; Solid is False at first; a Fixed sprite neither blocks nor is blocked', async () => {
    const e = engine();
    const p = await e.add('p', 'box:20:red', 100, 100);
    expect(get(p, 'Solid')).toBe(false);
    expect(() => set(p, 'OnGround', true)).toThrow(VBRuntimeError);
    const hud = await e.add('hud', 'rect:100x20:white', 150, 100);
    set(hud, 'Fixed', true);
    set(hud, 'Solid', true);
    set(p, 'VX', 300);
    for (let i = 0; i < 30; i++) await e.step();
    expect(get(p, 'X')).toBeGreaterThan(200);
  });
});
