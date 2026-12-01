// Pure maths behind the filters, checked on the CPU path in Node: seeded noise is stable, Voronoi
// cells are deterministic and nearest, the sliding-window filters equal brute force, and the
// helper curves hit their end points.
import { describe, expect, it } from 'vitest';
import { hashU32 } from '@/engine/effects/glsl';
import { runPassesCpu } from '@/engine/effects/passes';
import { newImg } from '@/engine/effects/img';
import type { EffectEnv, FilterImpl, Img } from '@/engine/effects/types';
import { filterEffects } from '@/engine/effects/filters';
import { noiseAt, prepareNoise } from '@/engine/effects/filters/add-noise';
import { crystalPoint } from '@/engine/effects/filters/crystallise';
import { boxPasses } from '@/engine/effects/filters/box-blur';
import { medianPass } from '@/engine/effects/filters/median';
import { oilBin } from '@/engine/effects/filters/oil-paint';
import { boxRadii } from '@/engine/effects/filters/_smooth';
import { fillZoom } from '@/engine/effects/filters/lens-correction';
import { spheriseRadius } from '@/engine/effects/filters/spherise';
import { waveAt } from '@/engine/effects/filters/wave';
import { discWidths } from '@/engine/effects/filters/lens-blur';

const W = 64, H = 48;
const env: EffectEnv = { docW: W, docH: H, assets: new Map(), globalLight: { angle: 120, altitude: 30 } };

/** A deterministic premultiplied test picture with a transparent band. */
function picture(): Img {
  const im = newImg(0, 0, W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, a = x > 20 && x < 26 ? 0 : (x * 7 + y * 3) % 256;
    im.data[i] = ((x * 13) % 256) * a / 255; im.data[i + 1] = ((y * 29) % 256) * a / 255; im.data[i + 2] = (((x ^ y) * 9) % 256) * a / 255; im.data[i + 3] = a;
  }
  return im;
}

function run(type: string, params: Record<string, unknown>, src = picture()): Img {
  const mod = filterEffects.find((m) => m.def.type === type)!;
  const impl = mod.impl as FilterImpl;
  const p = { ...Object.fromEntries(mod.def.params.map((s) => [s.key, s.default])), ...params } as Parameters<FilterImpl['prepare']>[0];
  const s = impl.prepare(p, env);
  return runPassesCpu(impl.passes(s, env), { src }, { x: 0, y: 0, w: W, h: H }, W, H);
}

const at = (im: Img, x: number, y: number, c: number) => {
  const lx = x - im.x, ly = y - im.y;
  return lx < 0 || ly < 0 || lx >= im.w || ly >= im.h ? 0 : im.data[(ly * im.w + lx) * 4 + c];
};

describe('add noise', () => {
  it('is a pure function of pixel, channel and seed', () => {
    const s = prepareNoise({ amount: 40, distribution: 'gaussian', seed: 9 });
    for (let k = 0; k < 50; k++) expect(noiseAt(k * 7, k * 3, k % 3, s)).toBe(noiseAt(k * 7, k * 3, k % 3, s));
    expect(noiseAt(5, 5, 0, s)).not.toBe(noiseAt(5, 5, 0, prepareNoise({ amount: 40, distribution: 'gaussian', seed: 10 })));
    const a = run('addNoise', { amount: 30, seed: 4 }), b = run('addNoise', { amount: 30, seed: 4 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it('has the documented spread: uniform within amount / 2, Gaussian sigma amount / 4', () => {
    const u = prepareNoise({ amount: 50, distribution: 'uniform', seed: 1 }), g = prepareNoise({ amount: 50, distribution: 'gaussian', seed: 1 });
    let su = 0, sg = 0, sg2 = 0, max = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const vu = noiseAt(i % 200, Math.floor(i / 200), 0, u), vg = noiseAt(i % 200, Math.floor(i / 200), 0, g);
      su += vu; sg += vg; sg2 += vg * vg; max = Math.max(max, Math.abs(vu));
    }
    expect(Math.abs(su / n)).toBeLessThan(0.01);
    expect(max).toBeLessThanOrEqual(0.25);
    expect(Math.abs(sg / n)).toBeLessThan(0.01);
    expect(Math.sqrt(sg2 / n)).toBeCloseTo(0.125, 2);
  });

  it('keeps transparent pixels transparent and alpha unchanged', () => {
    const src = picture(), out = run('addNoise', { amount: 100 }, src);
    for (let i = 3; i < src.data.length; i += 4) expect(out.data[i]).toBe(src.data[i]);
  });
});

describe('crystallise cells', () => {
  it('are deterministic, depend on the seed and are the nearest seed point almost everywhere', () => {
    const p = new Int32Array(2), q = new Int32Array(2);
    let same = 0, nearest = 0, changed = 0;
    const size = 9, n = 3000;
    for (let k = 0; k < n; k++) {
      const x = (k * 37) % 400, y = (k * 91) % 300;
      crystalPoint(x, y, size, 5, p);
      crystalPoint(x, y, size, 5, q);
      if (p[0] === q[0] && p[1] === q[1]) same++;
      crystalPoint(x, y, size, 6, q);
      if (p[0] !== q[0] || p[1] !== q[1]) changed++;
      // Brute force over a 5 x 5 block of cells with the same point rule.
      crystalPoint(x, y, size, 5, p);
      let bd = Infinity;
      const cx = Math.floor(x / size), cy = Math.floor(y / size), qx = x * 16 + 8, qy = y * 16 + 8;

      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const kx = cx + dx, ky = cy + dy;
        const pt = cellPointOf(kx, ky, size, 5);
        bd = Math.min(bd, (pt[0] - qx) ** 2 + (pt[1] - qy) ** 2);
      }
      if ((p[0] - qx) ** 2 + (p[1] - qy) ** 2 === bd) nearest++;
    }
    expect(same).toBe(n);
    expect(changed).toBeGreaterThan(n * 0.8);
    expect(nearest / n).toBeGreaterThan(0.99);
  });
});

/** The seed point of one cell, written out independently of crystalPoint (same hash rule). */
function cellPointOf(kx: number, ky: number, size: number, seed: number): [number, number] {
  const s16 = size * 16;
  return [kx * s16 + (hashU32(kx + 4096, ky + 4096, 2 * seed) % s16), ky * s16 + (hashU32(kx + 4096, ky + 4096, 2 * seed + 1) % s16)];
}

describe('sliding-window filters equal brute force', () => {
  it('box blur (running sums) is the exact box average with transparent outside', () => {
    const src = picture(), r = 3;
    const out = runPassesCpu(boxPasses('src', 'b', r), { src }, { x: 0, y: 0, w: W, h: H }, W, H);
    // Separable: horizontal sums then vertical sums of the rounded horizontal result.
    const hz = new Float64Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += at(src, x + k, y, c);
      hz[(y * W + x) * 4 + c] = Math.round(s / (2 * r + 1));
    }
    for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < H) s += hz[(yy * W + x) * 4 + c]; }
      expect(Math.abs(at(out, x, y, c) - s / (2 * r + 1))).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });

  it('median (Huang histograms) equals sorting the window', () => {
    const src = picture(), r = 2;
    const out = runPassesCpu([medianPass('src', 'm', r)], { src }, { x: 0, y: 0, w: W, h: H }, W, H);
    const win: number[] = [];
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) for (let c = 0; c < 4; c++) {
      win.length = 0;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) win.push(at(src, x + dx, y + dy, c));
      win.sort((a, b) => a - b);
      expect(at(out, x, y, c)).toBe(win[(win.length - 1) / 2]);
    }
  });

  it('pixelate is the true premultiplied block average (alpha weighted colour)', () => {
    const src = picture(), size = 8, out = run('pixelate', { size });
    for (let by = 0; by < H / size; by++) for (let bx = 0; bx < W / size; bx++) for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) s += at(src, bx * size + x, by * size + y, c);
      const v = Math.round((s + 0.5) / (size * size));
      expect(Math.abs(at(out, bx * size + 3, by * size + 5, c) - v)).toBeLessThanOrEqual(1);
    }
  });

  it('oil paint bins are exact integers and stay in range', () => {
    expect(oilBin(255, 255, 255, 255, 20)).toBe(19);
    expect(oilBin(0, 0, 0, 255, 20)).toBe(0);
    expect(oilBin(64, 64, 64, 128, 8)).toBe(oilBin(128, 128, 128, 255, 8));
  });
});

describe('dust and scratches', () => {
  it('replaces only pixels further than the threshold from the median; 255 changes nothing', () => {
    const src = newImg(0, 0, W, H);
    for (let i = 0; i < src.data.length; i += 4) { src.data[i] = src.data[i + 1] = src.data[i + 2] = 100; src.data[i + 3] = 255; }
    const speck = (10 * W + 10) * 4, mild = (30 * W + 40) * 4;
    src.data[speck] = 250;
    src.data[mild] = 120;
    const out = run('dustAndScratches', { radius: 1, threshold: 30 }, src);
    expect(out.data[speck]).toBe(100);
    expect(out.data[mild]).toBe(120);
    const same = run('dustAndScratches', { radius: 1, threshold: 255 }, src);
    expect(Array.from(same.data)).toEqual(Array.from(src.data));
  });
});

describe('helper curves', () => {
  it('three boxes approximate the Gaussian variance', () => {
    for (const sigma of [1.5, 2, 3, 4, 7]) {
      const r = boxRadii(sigma), v = r.reduce((a, x) => a + ((2 * x + 1) ** 2 - 1) / 12, 0);
      expect(Math.abs(Math.sqrt(v) - sigma)).toBeLessThan(0.45);
    }
  });

  it('lens blur disc rows are symmetric and fit the radius', () => {
    const w = discWidths(5);
    expect(w[8]).toBe(5);
    expect(w[8 - 3]).toBe(w[8 + 3]);
    expect(w[8 + 5]).toBe(0);
  });

  it('scale to fill keeps the corners inside after pincushion correction', () => {
    expect(fillZoom(0.1, 0, 0)).toBe(1);
    const z = fillZoom(-0.25, 0, 0);
    expect(z).toBeGreaterThan(1);
    expect((1 / z) * (1 + 0.25 / (z * z))).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('spherise keeps the centre and the rim fixed', () => {
    for (const a of [-1, -0.5, 0.5, 1]) {
      expect(spheriseRadius(0, a)).toBeCloseTo(0, 9);
      expect(spheriseRadius(1, a)).toBeCloseTo(1, 9);
    }
    expect(spheriseRadius(0.5, 1)).toBeLessThan(0.5);
    expect(spheriseRadius(0.5, -1)).toBeGreaterThan(0.5);
  });

  it('the square wave is decided in integers', () => {
    expect(waveAt(0, 4, 'square')).toBe(1);
    expect(waveAt(1, 4, 'square')).toBe(1);
    expect(waveAt(2, 4, 'square')).toBe(-1);
    expect(waveAt(4, 4, 'square')).toBe(1);
    expect(waveAt(0, 4, 'triangle')).toBeCloseTo(0.5, 9);
  });
});

describe('definitions', () => {
  it('every filter has British sentence-case labels, a why on every param and a describe()', () => {
    for (const m of filterEffects) {
      expect(m.def.kind).toBe('filter');
      expect(m.def.summary.length).toBeGreaterThan(20);
      expect(typeof m.def.describe(Object.fromEntries(m.def.params.map((p) => [p.key, p.default])))).toBe('string');
      for (const p of m.def.params) {
        expect(p.why.length, `${m.def.type}.${p.key}`).toBeGreaterThan(20);
        expect(p.label[0], `${m.def.type}.${p.key}`).toBe(p.label[0].toUpperCase());
        expect(`${p.label} ${p.why}`, `${m.def.type}.${p.key}`).not.toMatch(/\bcolor\b|\bcenter\b|stylize|crystalize|—/i);
      }
    }
  });
});
