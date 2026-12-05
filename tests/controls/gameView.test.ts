import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { renderControl } from '../../src/controls/render';
import { encodeFrame, KIND, type GameFrame } from '../../src/model/game';
import type { ControlDef, PropValue } from '../../src/model/types';
import { mountFormWindow } from '../../src/run/formWindow';
import type { FromWindow } from '../../src/run/protocol';

const gameDef = (props: Record<string, PropValue> = {}): ControlDef => ({
  id: 'game', type: 'GameView', name: 'Game1', index: null, parentId: null, props,
});

function drawingContext() {
  return {
    fillStyle: '',
    imageSmoothingEnabled: true,
    setTransform: vi.fn(), fillRect: vi.fn(), save: vi.fn(), restore: vi.fn(),
    translate: vi.fn(), scale: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(),
    drawImage: vi.fn(),
  };
}

let g: ReturnType<typeof drawingContext>;
let now: number;
let nextAnimation: FrameRequestCallback | undefined;
let dispose: (() => void) | undefined;

beforeEach(() => {
  g = drawingContext();
  now = 0;
  nextAnimation = undefined;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { nextAnimation = callback; return 1; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { nextAnimation = undefined; });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(g as unknown as CanvasRenderingContext2D);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function animate(at: number): void {
  now = at;
  const callback = nextAnimation;
  nextAnimation = undefined;
  callback?.(at);
}

function renderGame(props: Record<string, PropValue> = {}) {
  const view = renderControl(gameDef(props), 'run', () => null);
  const canvas = view.inputEl as HTMLCanvasElement;
  const size = { width: 100, height: 100 };
  const actions: unknown[] = [];
  Object.defineProperties(canvas, {
    clientWidth: { get: () => size.width }, clientHeight: { get: () => size.height },
  });
  canvas.addEventListener('vbuseraction', event => actions.push((event as CustomEvent).detail));
  document.body.appendChild(view.el);
  dispose = view.destroy;
  return { view, canvas, size, actions };
}

function mountGame() {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const sent: FromWindow[] = [];
  const form = { id: 'form', name: 'Form1', props: {}, controls: [gameDef()], code: '' };
  const win = mountFormWindow(root, { key: 'form', form, assets: {}, handled: {}, mode: 'ide' }, m => sent.push(m));
  dispose = win.dispose;
  const actions = () => sent.flatMap(m => m.t === 'state' && typeof m.props.UserAction === 'string' ? [JSON.parse(m.props.UserAction)] : []);
  return { win, actions };
}

function mouse(target: EventTarget, type: string, button: number, x: number, y: number): void {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button, clientX: x, clientY: y }));
}

function key(type: 'keydown' | 'keyup', value: string, keyCode: number, repeat = false): KeyboardEvent {
  const event = new KeyboardEvent(type, { key: value, keyCode, repeat, bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);
  return event;
}

function gameFrame(n: number, t: number, x: number): GameFrame {
  return { n, t, cam: [0, 0, 1], scr: [100, 100], s: [[1, KIND.rect, x, 50, 10, 10, 0, 1, 0, 'red', 0]], d: [] };
}

describe('GameView input', () => {
  test('reports the actual off-canvas release of a button pressed on the canvas', () => {
    const { canvas, actions } = renderGame();
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    outside.addEventListener('mouseup', event => event.stopPropagation());

    mouse(canvas, 'mousedown', 0, 20, 30);
    mouse(outside, 'mouseup', 2, 120, 40);  // right was never held
    mouse(outside, 'mouseup', 0, 130, 40);
    mouse(outside, 'mouseup', 0, 150, 40);

    expect(actions).toEqual([
      { verb: 'mouse', kind: 'down', button: 1, shift: 0, x: 20, y: 30 },
      { verb: 'mouse', kind: 'up', button: 1, shift: 0, x: 130, y: 40, click: false },
    ]);
  });

  test('clears mouse capture on window blur', () => {
    const { canvas, actions } = renderGame();
    mouse(canvas, 'mousedown', 2, 20, 30);
    window.dispatchEvent(new Event('blur'));
    mouse(document.body, 'mouseup', 2, 130, 40);
    expect(actions).toEqual([
      { verb: 'mouse', kind: 'down', button: 2, shift: 0, x: 20, y: 30 },
      { verb: 'blur' },
    ]);
  });

  test('reports MouseUp without Click after disabling during a press', () => {
    const { view, canvas, actions } = renderGame();
    mouse(canvas, 'mousedown', 0, 20, 30);
    view.update({ Enabled: false });
    view.update({ Enabled: true });
    mouse(canvas, 'mouseup', 0, 22, 33);

    expect(actions).toEqual([
      { verb: 'mouse', kind: 'down', button: 1, shift: 0, x: 20, y: 30 },
      { verb: 'blur' },
      { verb: 'mouse', kind: 'up', button: 1, shift: 0, x: 22, y: 33, click: false },
    ]);
  });

  test('keeps the click behavior for a release on the canvas', () => {
    const { canvas, actions } = renderGame();
    mouse(canvas, 'mousedown', 0, 20, 30);
    mouse(canvas, 'mouseup', 0, 22, 33);
    expect(actions[1]).toEqual({ verb: 'mouse', kind: 'up', button: 1, shift: 0, x: 22, y: 33 });
  });

  test('clears keys on disable and leaves Tab available until re-enabled', () => {
    const { win, actions } = mountGame();
    expect(key('keydown', 'ArrowLeft', 37).defaultPrevented).toBe(true);
    win.receive({ t: 'patch', id: 'game', props: { Enabled: false } });
    expect(key('keydown', 'Tab', 9).defaultPrevented).toBe(false);
    key('keyup', 'ArrowLeft', 37);
    key('keyup', 'Tab', 9);
    win.receive({ t: 'patch', id: 'game', props: { Enabled: true } });
    expect(key('keydown', 'ArrowLeft', 37, true).defaultPrevented).toBe(false);
    expect(key('keydown', 'ArrowLeft', 37).defaultPrevented).toBe(true);
    key('keyup', 'ArrowLeft', 37);

    expect(actions()).toEqual([
      { verb: 'key', code: 37, down: 1, shift: 0 },
      { verb: 'blur' },
      { verb: 'key', code: 37, down: 1, shift: 0 },
      { verb: 'key', code: 37, down: 0, shift: 0 },
    ]);
  });

  test('releases held input when the form is blocked and leaves other forms’ keys alone', () => {
    const { win, actions } = mountGame();
    key('keydown', 'ArrowLeft', 37);
    win.receive({ t: 'blocked', blocked: true });
    expect(key('keydown', ' ', 32).defaultPrevented).toBe(false);
    key('keyup', 'ArrowLeft', 37);
    win.receive({ t: 'blocked', blocked: false });
    expect(key('keydown', ' ', 32).defaultPrevented).toBe(true);

    expect(actions()).toEqual([
      { verb: 'key', code: 37, down: 1, shift: 0 },
      { verb: 'blur' },
      { verb: 'key', code: 32, down: 1, shift: 0 },
    ]);
  });
});

describe('GameView painting', () => {
  test('skips a settled frame, even when the session republishes the same visible state', () => {
    const { view } = renderGame({ GameFrame: encodeFrame(gameFrame(1, 0, 20)) });
    animate(0);
    expect(g.setTransform).toHaveBeenCalledTimes(1);
    animate(16);
    now = 17;
    const { n, t, cam, scr, s, d } = gameFrame(2, 17, 20);
    view.update({ GameFrame: JSON.stringify({ cam, scr, d, s, n, t }) });
    animate(32);
    animate(64);
    expect(g.setTransform).toHaveBeenCalledTimes(1);
  });

  test('continues interpolation until the latest position settles', () => {
    const { view } = renderGame({ GameFrame: encodeFrame(gameFrame(1, 0, 20)) });
    animate(0);
    now = 20;
    view.update({ GameFrame: encodeFrame(gameFrame(2, 20, 40)) });
    animate(40);
    expect(g.translate).toHaveBeenLastCalledWith(30, 50);
    animate(50);
    expect(g.translate).toHaveBeenLastCalledWith(40, 50);
    g.setTransform.mockClear();
    animate(60);
    expect(g.setTransform).not.toHaveBeenCalled();
  });

  test('accepts stopped-frame changes and batches mouse moves after painting settles', () => {
    const { view, canvas, actions } = renderGame({ Running: false, GameFrame: encodeFrame(gameFrame(1, 0, 20)) });
    animate(0);
    g.setTransform.mockClear();
    mouse(canvas, 'mousemove', 0, 20, 30);
    mouse(canvas, 'mousemove', 0, 30, 40);
    animate(16);
    expect(actions).toEqual([{ verb: 'mouse', kind: 'move', button: 0, shift: 0, x: 30, y: 40 }]);
    expect(g.setTransform).not.toHaveBeenCalled();

    now = 20;
    view.update({ GameFrame: encodeFrame(gameFrame(2, 20, 60)) });
    animate(50);
    expect(g.translate).toHaveBeenLastCalledWith(60, 50);
    expect(g.setTransform).toHaveBeenCalledTimes(1);
  });

  test('shows late updates while stopped and interpolates fresh frames after restarting', () => {
    const { view } = renderGame({ Running: false, GameFrame: encodeFrame(gameFrame(1, 0, 20)) });
    animate(0);
    now = 10_000;
    view.update({ GameFrame: encodeFrame(gameFrame(2, 10_000, 60)) });
    animate(10_016);
    expect(g.translate).toHaveBeenLastCalledWith(60, 50);

    view.update({ Running: true });
    animate(10_017);
    expect(g.translate).toHaveBeenLastCalledWith(60, 50);
    now = 20_000;
    view.update({ GameFrame: encodeFrame(gameFrame(3, 20_000, 80)) });
    animate(20_000);
    expect(g.translate).toHaveBeenLastCalledWith(80, 50);

    now = 20_020;
    view.update({ GameFrame: encodeFrame(gameFrame(4, 20_020, 100)) });
    animate(20_040);
    expect(g.translate).toHaveBeenLastCalledWith(90, 50);
    animate(20_050);
    expect(g.translate).toHaveBeenLastCalledWith(100, 50);
  });

  test('repaints stopped frames on resize, pixel ratio, or visual property changes', () => {
    const dpr = vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1);
    const { view, canvas, size } = renderGame({ Running: false, PixelArt: false });
    animate(0);
    g.setTransform.mockClear();
    animate(10);
    expect(g.setTransform).not.toHaveBeenCalled();

    size.width = 120;
    animate(20);
    expect(canvas.width).toBe(120);
    expect(g.fillRect).toHaveBeenLastCalledWith(0, 0, 120, 100);

    dpr.mockReturnValue(2);
    animate(30);
    expect(canvas.width).toBe(240);
    expect(g.setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, 0, 0);

    view.update({ PixelArt: true, BackColor: 255 });
    animate(40);
    expect(g.fillStyle).toBe('#ff0000');
    expect(g.imageSmoothingEnabled).toBe(false);
    expect(g.setTransform).toHaveBeenCalledTimes(3);
  });

  test('draws an image that loads after a stopped frame settles', () => {
    const image = document.createElement('img');
    let loaded = false;
    Object.defineProperties(image, { complete: { get: () => loaded }, naturalWidth: { get: () => loaded ? 32 : 0 } });
    vi.spyOn(window, 'Image').mockImplementation(function () { return image; });
    const frame = gameFrame(1, 0, 20);
    frame.s[0] = [1, KIND.image, 20, 50, 32, 32, 0, 1, 0, '', [0, 0, 0, 0]];
    const { view } = renderGame({ Running: false, GameFrame: encodeFrame(frame) });
    animate(0);
    g.setTransform.mockClear();
    animate(10);
    expect(g.setTransform).not.toHaveBeenCalled();
    view.update({ GameImages: ['data:image/png;base64,AAAA'] });
    animate(20);
    expect(image.src).toBe('data:image/png;base64,AAAA');
    expect(g.drawImage).not.toHaveBeenCalled();

    loaded = true;
    image.dispatchEvent(new Event('load'));
    animate(30);
    expect(g.drawImage).toHaveBeenCalledExactlyOnceWith(image, -16, -16, 32, 32);
    animate(40);
    expect(g.drawImage).toHaveBeenCalledTimes(1);
  });
});
