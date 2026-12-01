// Gradient maths (src/engine/effects/gradient.ts): stop interpolation through the ramp, each
// type's parameterisation, scale, reverse, dither determinism, the fill hook.
import { describe, expect, it } from 'vitest';
import type { GradientDef } from '@/engine';
import {
  ditherAt, gradientColours, gradientCss, gradientGeom, gradientT, MAX_STOPS, normaliseGradient, renderGradient, renderGradientChip,
  renderGradientFill, stopColourAt,
} from '@/engine/effects/gradient';
import { newImg } from '@/engine/effects/img';

const BW: GradientDef = {
  type: 'linear', angle: 0, scale: 1, reverse: false, dither: false,
  stops: [{ pos: 0, color: [0, 0, 0, 255] }, { pos: 1, color: [255, 255, 255, 255] }],
};

function colourAt(def: GradientDef, t: number): number[] {
  const out = new Float64Array(4);
  stopColourAt(gradientColours(normaliseGradient(def)), t, out);
  return Array.from(out);
}

const close = (a: number[], b: number[], tol = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

describe('gradient stops', () => {
  it('interpolates straight sRGB with alpha between any number of stops', () => {
    expect(close(colourAt(BW, 0), [0, 0, 0, 255])).toBe(true);
    expect(close(colourAt(BW, 0.25), [63.75, 63.75, 63.75, 255])).toBe(true);
    expect(close(colourAt(BW, 1), [255, 255, 255, 255])).toBe(true);
    const three: GradientDef = { ...BW, stops: [{ pos: 0, color: [255, 0, 0, 255] }, { pos: 0.5, color: [0, 255, 0, 255] }, { pos: 1, color: [0, 0, 255, 255] }] };
    expect(close(colourAt(three, 0.5), [0, 255, 0, 255])).toBe(true);
    expect(close(colourAt(three, 0.75), [0, 127.5, 127.5, 255])).toBe(true);
    // Straight alpha: colour keeps its value while alpha fades (no darkening towards transparent).
    const fade: GradientDef = { ...BW, stops: [{ pos: 0, color: [200, 100, 50, 255] }, { pos: 1, color: [200, 100, 50, 0] }] };
    expect(close(colourAt(fade, 0.5), [200, 100, 50, 127.5])).toBe(true);
  });

  it('clamps and sorts positions, treats one stop as solid and none as transparent', () => {
    const messy: GradientDef = { ...BW, scale: 9, stops: [{ pos: 1.7, color: [255, 255, 255, 255] }, { pos: -0.4, color: [0, 0, 0, 255] }, { pos: 0.5, color: [255, 0, 0, 300] }] };
    const n = normaliseGradient(messy);
    expect(n.stops.map((s) => s.pos)).toEqual([0, 0.5, 1]);
    expect(n.stops[1].color[3]).toBe(255);
    expect(n.scale).toBe(1.5);
    const solid: GradientDef = { ...BW, stops: [{ pos: 0.3, color: [10, 20, 30, 255] }] };
    for (const t of [0, 0.3, 0.9]) expect(close(colourAt(solid, t), [10, 20, 30, 255])).toBe(true);
    expect(colourAt({ ...BW, stops: [] }, 0.5)).toEqual([0, 0, 0, 0]);
    // More stops than the shader takes are resampled evenly, keeping the colours along t.
    const many: GradientDef = { ...BW, stops: Array.from({ length: 200 }, (_, i) => ({ pos: i / 199, color: [i, 255 - i, 0, 255] as [number, number, number, number] })) };
    const r = normaliseGradient(many);
    expect(r.stops).toHaveLength(MAX_STOPS);
    expect(close(colourAt(r, 0.5), colourAt(many, 0.5), 0.6)).toBe(true);
  });

  it('reverse flips the ramp', () => {
    for (const t of [0, 0.2, 0.5, 1]) expect(close(colourAt({ ...BW, reverse: true }, t), colourAt(BW, 1 - t))).toBe(true);
  });
});

describe('gradient geometry over a 100 x 50 box', () => {
  const box = { x: 0, y: 0, w: 100, h: 50 };
  const t = (type: GradientDef['type'], qx: number, qy: number, extra: Partial<GradientDef> = {}) => gradientT(gradientGeom({ ...BW, type, ...extra }, box), qx, qy);

  it('linear runs across the box along the angle (0 = left to right, 90 = bottom to top)', () => {
    expect(t('linear', 0, 25)).toBeCloseTo(0, 9);
    expect(t('linear', 50, 10)).toBeCloseTo(0.5, 9);
    expect(t('linear', 100, 40)).toBeCloseTo(1, 9);
    expect(t('linear', 30, 50, { angle: 90 })).toBeCloseTo(0, 9);
    expect(t('linear', 30, 0, { angle: 90 })).toBeCloseTo(1, 9);
    // 45 degrees spans the box's projection: corner to corner.
    expect(t('linear', 0, 50, { angle: 45 })).toBeCloseTo(0, 9);
    expect(t('linear', 100, 0, { angle: 45 })).toBeCloseTo(1, 9);
  });

  it('reflected is 0 on the centre line and 1 at both ends', () => {
    expect(t('reflected', 50, 7)).toBeCloseTo(0, 9);
    expect(t('reflected', 0, 7)).toBeCloseTo(1, 9);
    expect(t('reflected', 100, 7)).toBeCloseTo(1, 9);
    expect(t('reflected', 25, 7)).toBeCloseTo(0.5, 9);
  });

  it('radial reaches the corners', () => {
    expect(t('radial', 50, 25)).toBeCloseTo(0, 9);
    expect(t('radial', 0, 0)).toBeCloseTo(1, 9);
    expect(t('radial', 50 + 0.5 * Math.hypot(100, 50) / 2, 25)).toBeCloseTo(0.5, 9);
  });

  it('angle sweeps counter-clockwise from the angle', () => {
    expect(t('angle', 90, 25)).toBeLessThan(1e-4);
    expect(t('angle', 50, 0)).toBeCloseTo(0.25, 4);
    expect(t('angle', 10, 25)).toBeCloseTo(0.5, 4);
    expect(t('angle', 50, 49)).toBeCloseTo(0.75, 4);
    expect(t('angle', 50, 0, { angle: 90 })).toBeLessThan(1e-4);
  });

  it('diamond reaches the box corners and is 0 at the centre', () => {
    expect(t('diamond', 50, 25)).toBeCloseTo(0, 9);
    expect(t('diamond', 0, 0)).toBeCloseTo(1, 9);
    expect(t('diamond', 75, 25)).toBeCloseTo(25 / 75, 9);
  });

  it('scale shrinks the span and clamps beyond it', () => {
    expect(t('linear', 75, 25, { scale: 0.5 })).toBeCloseTo(1, 9);
    expect(t('linear', 62.5, 25, { scale: 0.5 })).toBeCloseTo(0.75, 9);
    expect(t('radial', 0, 0, { scale: 1.5 })).toBeCloseTo(1 / 1.5, 9);
  });
});

describe('rendering', () => {
  it('dither is deterministic, at most one step, and only where enabled', () => {
    const a = newImg(3, 5, 64, 16), b = newImg(3, 5, 64, 16), plain = newImg(3, 5, 64, 16);
    const def: GradientDef = { ...BW, stops: [{ pos: 0, color: [40, 40, 40, 255] }, { pos: 1, color: [60, 60, 60, 255] }] };
    renderGradient({ ...def, dither: true }, { x: 0, y: 0, w: 70, h: 30 }, a);
    renderGradient({ ...def, dither: true }, { x: 0, y: 0, w: 70, h: 30 }, b);
    renderGradient(def, { x: 0, y: 0, w: 70, h: 30 }, plain);
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
    let changed = 0;
    for (let i = 0; i < a.data.length; i++) {
      expect(Math.abs(a.data[i] - plain.data[i])).toBeLessThanOrEqual(1);
      if (a.data[i] !== plain.data[i]) changed++;
    }
    expect(changed).toBeGreaterThan(100);
    for (let i = 0; i < 1000; i++) {
      const n = ditherAt(i * 7, i * 13);
      expect(n).toBeGreaterThanOrEqual(-0.5);
      expect(n).toBeLessThan(0.5);
      expect(ditherAt(i * 7, i * 13)).toBe(n);
    }
  });

  it('the fill hook spans the document and chips are previews of the same maths', () => {
    const out = newImg(0, 0, 32, 4);
    renderGradientFill(BW, out);
    expect(out.data[0]).toBeLessThan(6);
    expect(out.data[(31) * 4]).toBeGreaterThan(249);
    const chip = renderGradientChip(BW, 32, 4);
    expect(Array.from(chip.data)).toEqual(Array.from(out.data));
    expect(gradientCss(BW)).toBe('linear-gradient(90deg, rgba(0, 0, 0, 1.000) 0.0%, rgba(255, 255, 255, 1.000) 100.0%)');
  });
});
