// GameView / Game3DView: the game's screen stretched to the control (Stretch, the default) or fitted between black bars.
import { expect, test } from 'vitest';
import { placeScreen } from '../../src/controls/gameShared';
import { getPropDef } from '../../src/model/controls';

test('Stretch fills the control, each way on its own', () => {
  expect(placeScreen(640, 480, 1280, 600, true)).toEqual({ x: 0, y: 0, kx: 2, ky: 1.25 });
});

test('without Stretch the screen keeps its shape, centred between bars', () => {
  expect(placeScreen(640, 480, 1280, 600, false)).toEqual({ x: 240, y: 0, kx: 1.25, ky: 1.25 });
});

test('both game controls stretch by default', () => {
  for (const t of ['GameView', 'Game3DView'] as const) expect(getPropDef(t, 'Stretch')?.default).toBe(true);
});

test('the game controls describe their own Stretch; the Image control keeps its', async () => {
  const { describeProperty } = await import('../../src/ide/propertyInfo');
  expect(describeProperty('Stretch', 'Game3DView')).toMatch(/game's screen is stretched/);
  expect(describeProperty('Stretch', 'GameView')).toMatch(/game's screen is stretched/);
  expect(describeProperty('Stretch', 'Image')).toMatch(/Image control/);
  expect(describeProperty('Stretch')).toMatch(/Image control/);
});
