// Pattern tiling (src/engine/effects/pattern.ts): exact texels at 100 percent, anchoring at the
// document origin, seamless wrap when scaled, rotation, no colour bleeding from transparent texels.
import { describe, expect, it } from 'vitest';
import { newImg } from '@/engine/effects/img';
import { patternMap, renderPattern, renderPatternFill, renderPatternSwatch, samplePattern, type PatternAsset } from '@/engine/effects/pattern';
import { makeImageData } from '@/engine/util';

const W = 5, H = 3;
function texel(x: number, y: number): number[] {
  return [x * 50, y * 100, 255 - x * 30, 255];
}
function asset(): PatternAsset {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d.set(texel(x, y), (y * W + x) * 4);
  return { id: 'p', kind: 'pattern', name: 'P', image: makeImageData(W, H, d) };
}
const src = () => { const a = asset(); return { data: a.image.data, w: W, h: H }; };
const mod = (v: number, n: number) => ((v % n) + n) % n;

function sample(scale: number, angle: number, qx: number, qy: number): number[] {
  const o = new Float64Array(4);
  samplePattern(src(), patternMap(scale, angle), qx, qy, o);
  return Array.from(o);
}

describe('pattern tiling', () => {
  it('copies texels exactly at scale 1, anchored at the document origin wherever the output sits', () => {
    const a = newImg(7, 3, 20, 9), b = newImg(-4, 1, 30, 14);
    renderPattern(asset(), 1, 0, { x: -100, y: -100, w: 400, h: 400 }, a);
    renderPattern(asset(), 1, 0, { x: -100, y: -100, w: 400, h: 400 }, b);
    for (let y = 3; y < 12; y++) for (let x = 7; x < 26; x++) {
      const ia = ((y - a.y) * a.w + (x - a.x)) * 4, ib = ((y - b.y) * b.w + (x - b.x)) * 4;
      const want = texel(mod(x, W), mod(y, H));
      expect(Array.from(a.data.subarray(ia, ia + 4))).toEqual(want);
      if (x < b.x + b.w && y < b.y + b.h) expect(Array.from(b.data.subarray(ib, ib + 4))).toEqual(want);
    }
  });

  it('only draws inside bounds', () => {
    const out = newImg(0, 0, 10, 10);
    renderPattern(asset(), 1, 0, { x: 2, y: 2, w: 3, h: 3 }, out);
    expect(out.data[3]).toBe(0);
    expect(out.data[(3 * 10 + 3) * 4 + 3]).toBe(255);
  });

  it('wraps seamlessly when scaled: one period later is the same colour', () => {
    for (const s of [0.37, 2, 3.5]) {
      for (const [qx, qy] of [[0.5, 0.5], [3.25, 7.75], [-11.5, 4.5]]) {
        const p = sample(s, 0, qx, qy), q = sample(s, 0, qx + W * s, qy + H * s);
        for (let c = 0; c < 4; c++) expect(q[c]).toBeCloseTo(p[c], 6);
      }
    }
    // Between the last texel and the first (wrap-around) the colour is a blend of the two.
    const mid = sample(1, 0, W, 0.5);
    expect(mid[0]).toBeCloseTo((texel(W - 1, 0)[0] + texel(0, 0)[0]) / 2, 6);
  });

  it('rotates about the document origin', () => {
    for (const [x, y] of [[3.5, 1.5], [10.5, -2.5], [0.5, 8.5]]) {
      const r = sample(1.5, 90, x, y), ref = sample(1.5, 0, -y, x);
      for (let c = 0; c < 4; c++) expect(r[c]).toBeCloseTo(ref[c], 6);
    }
  });

  it('does not bleed colour from transparent texels', () => {
    const d = new Uint8ClampedArray([255, 0, 0, 0, 0, 0, 255, 255]);
    const p = { data: d, w: 2, h: 1 }, o = new Float64Array(4);
    samplePattern(p, patternMap(1, 0), 1, 0.5, o);
    expect(Array.from(o)).toEqual([0, 0, 255, 127.5]);
  });

  it('fill hook: a missing pattern leaves the layer transparent; swatches tile from their corner', () => {
    const out = newImg(0, 0, 4, 4);
    renderPatternFill(undefined, 1, 0, out);
    expect(out.data.every((v) => v === 0)).toBe(true);
    renderPatternFill(asset(), 1, 0, out);
    expect(Array.from(out.data.subarray(0, 4))).toEqual(texel(0, 0));
    const sw = renderPatternSwatch(asset().image, 12, 6);
    expect(Array.from(sw.data.subarray((4 * 12 + 7) * 4, (4 * 12 + 7) * 4 + 4))).toEqual(texel(7 % W, 4 % H));
  });
});
