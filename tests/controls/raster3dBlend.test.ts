// The PlayStation look: an object's Blend picks one of the four semi-transparency modes, and with Dither textures hold 5 bits a channel.
import { expect, test } from 'vitest';
import { Raster3D, type Texture } from '../../src/controls/raster3d';
import { BLEND, ENV, FLAG3D, SHAPE, type FrameObject, type Game3DFrame } from '../../src/model/game3d';

const SKY = 0x406080;   // r 0x40, g 0x60, b 0x80
const env = (flags = 0): Game3DFrame['env'] => [1, 0, 1, -1, 0xffffff, 100, 200, SKY, flags];
const cam: Game3DFrame['cam'] = [0, 0, -5, 0, 0, 60];
const glowBox = (rgb: number, blend: number, tex = -1): FrameObject =>
  [1, SHAPE.box, 0, 0, 0, 0, 0, 0, 4, 4, 0.1, rgb, tex, 0, 0, FLAG3D.glow | (blend << FLAG3D.blendShift), 1];
const middle = (blend: number, rgb = 0x202020) => {
  const r = new Raster3D(64, 48);
  r.render({ cam, env: env(), objects: [glowBox(rgb, blend)] }, () => null);
  const p = r.color[24 * 64 + 32];
  return [p & 255, (p >>> 8) & 255, (p >>> 16) & 255];
};

test('the four PlayStation modes mix the object (F) with the sky behind (B)', () => {
  expect(middle(BLEND.normal)).toEqual([0x20, 0x20, 0x20]);
  expect(middle(BLEND.half)).toEqual([0x30, 0x40, 0x50]);         // B/2 + F/2
  expect(middle(BLEND.add)).toEqual([0x60, 0x80, 0xa0]);          // B + F
  expect(middle(BLEND.subtract)).toEqual([0x20, 0x40, 0x60]);     // B - F
  expect(middle(BLEND.quarter)).toEqual([0x48, 0x68, 0x88]);      // B + F/4
  expect(middle(BLEND.add, 0xffffff)).toEqual([255, 255, 255]);   // clamped
});

test('with Dither a texture holds 5 bits a channel', () => {
  const tex: Texture = { w: 1, h: 1, px: new Uint32Array([0xff070707]) };
  const r = new Raster3D(64, 48);
  r.render({ cam, env: env(ENV.dither), objects: [glowBox(0xffffff, 0, 0)] }, () => tex);
  // 7 is cut to 0 before the dither (which adds at most 3, and is cut again)
  expect(r.color[24 * 64 + 32] & 0xffffff).toBe(0);
});

