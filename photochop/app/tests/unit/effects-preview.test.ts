// Follow-up 2: the gradient and pattern preview helpers are part of '@/engine', and the shared
// 256-entry ramp clamps stop positions.
import { describe, expect, it } from 'vitest';
import * as engine from '@/engine';
import type { GradientDef } from '@/engine';
import { makeImageData } from '@/engine/util';
import { gradientRamp } from '@/engine/effects/ramp';

const bw: GradientDef = {
  type: 'linear', angle: 0, scale: 1, reverse: false, dither: false,
  stops: [{ pos: 0, color: [0, 0, 0, 255] }, { pos: 1, color: [255, 255, 255, 255] }],
};

describe('preview helpers exported from @/engine', () => {
  it('every helper named in the follow-up exists', () => {
    for (const k of ['renderGradientChip', 'renderGradientStrip', 'gradientCss', 'normaliseGradient', 'gradientColourAt', 'renderPatternSwatch', 'defaultGradients', 'builtinPatterns']) {
      expect(typeof (engine as Record<string, unknown>)[k], k).toBe('function');
    }
  });

  it('gradient chip and strip have the asked size and run dark to light', () => {
    const chip = engine.renderGradientChip(bw, 40, 6);
    expect([chip.width, chip.height]).toEqual([40, 6]);
    expect(chip.data[0]).toBeLessThan(10);
    expect(chip.data[39 * 4]).toBeGreaterThan(245);
    const strip = engine.renderGradientStrip({ ...bw, reverse: true, angle: 90 }, 20, 2);
    expect(strip.data[0]).toBeGreaterThan(240);
  });

  it('gradientColourAt interpolates, honours reverse and clamps t', () => {
    expect(engine.gradientColourAt(bw, 0.5).map(Math.round)).toEqual([128, 128, 128, 255]);
    expect(engine.gradientColourAt({ ...bw, reverse: true }, 0)).toEqual([255, 255, 255, 255]);
    expect(engine.gradientColourAt(bw, 7)).toEqual([255, 255, 255, 255]);
    expect(engine.gradientColourAt({ ...bw, stops: [] }, 0.5)).toEqual([0, 0, 0, 0]);
  });

  it('gradientCss and normaliseGradient', () => {
    expect(engine.gradientCss(bw)).toMatch(/^linear-gradient\(90deg, rgba\(0, 0, 0, 1.000\) 0.0%, rgba\(255, 255, 255, 1.000\) 100.0%\)$/);
    const n = engine.normaliseGradient({ ...bw, scale: 9, stops: [{ pos: 1.4, color: [255, 0, 0, 255] }, { pos: -1, color: [0, 0, 255, 255] }] });
    expect(n.scale).toBe(1.5);
    expect(n.stops.map((s) => s.pos)).toEqual([0, 1]);
  });

  it('pattern swatch tiles the image', () => {
    const img = makeImageData(2, 1, new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]));
    const sw = engine.renderPatternSwatch(img, 5, 3);
    expect([sw.width, sw.height]).toEqual([5, 3]);
    expect(Array.from(sw.data.subarray(0, 4))).toEqual([255, 0, 0, 255]);
    expect(Array.from(sw.data.subarray(4, 8))).toEqual([0, 0, 255, 255]);
    expect(Array.from(sw.data.subarray(8, 12))).toEqual([255, 0, 0, 255]);
  });
});

describe('gradientRamp', () => {
  it('clamps stop positions to 0..1 before sorting', () => {
    const r = gradientRamp({ ...bw, stops: [{ pos: -0.5, color: [0, 0, 0, 255] }, { pos: 1.5, color: [255, 255, 255, 255] }] });
    // Without the clamp the ends would sit at -0.5 and 1.5 and t = 0 would be a quarter grey.
    expect(r[0]).toBe(0);
    expect(r[255 * 4]).toBe(255);
    expect(r[128 * 4]).toBe(128);
  });
});
