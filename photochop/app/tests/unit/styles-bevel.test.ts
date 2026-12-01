// Bevel and emboss height field (src/engine/effects/styles/bevel-height.ts): profiles, symmetry
// of the field on a symmetric shape, float packing; plus stroke coverage.
import { describe, expect, it } from 'vitest';
import { layerDistance } from '@/engine/effects/distance';
import { newImg } from '@/engine/effects/img';
import { bevelHeight, heightAt, packF, signedDistance, unpackAt, type HeightSpec } from '@/engine/effects/styles/bevel-height';
import { strokeCover } from '@/engine/effects/styles/stroke';

const N = 41;

function squareField() {
  const img = newImg(0, 0, N, N);
  for (let y = 10; y <= 30; y++) for (let x = 10; x <= 30; x++) img.data[(y * N + x) * 4 + 3] = 255;
  return layerDistance(img, N, N, 12);
}

describe('bevel height field', () => {
  it('is symmetric under every mirror of a symmetric shape, for every style and technique', () => {
    const f = squareField();
    for (let style = 0; style < 4; style++) for (const smooth of [true, false]) {
      const h: HeightSpec = { style, smooth, size: 6 };
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const v = heightAt(h, f, x, y);
        expect(heightAt(h, f, N - 1 - x, y)).toBeCloseTo(v, 9);
        expect(heightAt(h, f, x, N - 1 - y)).toBeCloseTo(v, 9);
        expect(heightAt(h, f, y, x)).toBeCloseTo(v, 9);
      }
    }
  });

  it('profiles: inner rises inside, outer outside, emboss across the edge, pillow is even', () => {
    for (const smooth of [true, false]) {
      const s = 5;
      const inner: HeightSpec = { style: 0, smooth, size: s }, outer: HeightSpec = { style: 1, smooth, size: s };
      const emboss: HeightSpec = { style: 2, smooth, size: s }, pillow: HeightSpec = { style: 3, smooth, size: s };
      expect(bevelHeight(inner, -3)).toBe(0);
      expect(bevelHeight(inner, 9)).toBe(s);
      expect(bevelHeight(outer, 2)).toBe(s);
      expect(bevelHeight(outer, -9)).toBe(0);
      for (const sd of [0, 0.5, 1.7, 3, 4.9, 8]) {
        expect(bevelHeight(pillow, sd)).toBeCloseTo(bevelHeight(pillow, -sd), 12);
        expect(bevelHeight(emboss, sd) + bevelHeight(emboss, -sd)).toBeCloseTo(2 * s, 12);
      }
      // Monotone across the band.
      let prev = -1;
      for (let sd = -1; sd <= 6; sd += 0.25) {
        const v = bevelHeight(inner, sd);
        expect(v).toBeGreaterThanOrEqual(prev);
        prev = v;
      }
    }
    expect(bevelHeight({ style: 0, smooth: false, size: 0 }, 3)).toBe(0);
  });

  it('the edge lies half a pixel from the pixel centres either side of it', () => {
    expect(signedDistance(1, 0)).toBe(0.5);
    expect(signedDistance(0, 1)).toBe(-0.5);
  });

  it('packs float32 heights into RGBA8 and back exactly', () => {
    const img = newImg(0, 0, 4, 1);
    const vals = [0, 1.5, 123.456, -7.25];
    vals.forEach((v, i) => packF(v, img.data, i * 4));
    vals.forEach((v, i) => expect(unpackAt(img, i, 0)).toBe(Math.fround(v)));
    expect(unpackAt(img, 9, 0)).toBe(0);
  });
});

describe('stroke coverage', () => {
  it('outside, inside and centre bands with a one-pixel anti-aliased edge', () => {
    // Outside pixel 3 px from the shape, size 3: full; 4 px: half a pixel off -> 0.5 cover at 3.5.
    expect(strokeCover('outside', 3, 0, 0, 3)).toBe(0.5);
    expect(strokeCover('outside', 3, 0, 0, 2)).toBe(1);
    expect(strokeCover('outside', 3, 0, 0, 4)).toBe(0);
    // Inside the shape an outside stroke fills only behind soft content near the edge.
    expect(strokeCover('outside', 3, 1, 1, 0)).toBe(0);
    expect(strokeCover('outside', 3, 0.6, 1, 0)).toBeCloseTo(0.4, 12);
    expect(strokeCover('outside', 3, 0.6, 9, 0)).toBe(0);
    expect(strokeCover('inside', 2, 1, 2, 0)).toBe(0.5);
    expect(strokeCover('inside', 2, 1, 0, 1)).toBe(0);
    expect(strokeCover('centre', 4, 1, 2, 0)).toBe(0.5);
    expect(strokeCover('centre', 4, 0, 0, 2)).toBe(0.5);
  });
});
