// Height field of Bevel and emboss, derived from the shared exact distance field so both paths
// see the same surface. Signed distance to the edge: sd = d.x - 0.5 inside, 0.5 - d.y outside
// (the edge lies half a pixel from the pixel centres either side of it). Profiles over u in 0..1:
// chisel hard = u, smooth = smoothstep. Heights in px (slope 1 at depth 100 percent):
//   inner bevel   h = size x prof(clamp(sd / size))                  rises inside the edge
//   outer bevel   h = size x prof(clamp(1 + sd / size))              rises outside, plateau inside
//   emboss        h = 2 size x prof(clamp((sd + size) / (2 size)))   rises across the edge
//   pillow emboss h = size x prof(clamp(|sd| / size))                edge pressed in, both sides raised
// Softening blurs h with a separable Gaussian; intermediate rows travel as float32 bits packed
// into RGBA8 (exact on both paths). Pixels whose whole blur window lies on a flat part of the
// profile skip the blur (same rule on both paths).
import type { FieldImg, Img, Pass } from '../types';
import { distAt } from './shared';

export const BEVEL_STYLES = ['innerBevel', 'outerBevel', 'emboss', 'pillowEmboss'] as const;
export type BevelStyle = typeof BEVEL_STYLES[number];

export interface HeightSpec { style: number; smooth: boolean; size: number }

/** Signed distance (px, positive inside) from the two field channels. */
export function signedDistance(dIn: number, dOut: number): number {
  return dIn > 0 ? dIn - 0.5 : 0.5 - dOut;
}

function prof(u: number, smooth: boolean): number {
  const v = u < 0 ? 0 : u > 1 ? 1 : u;
  return smooth ? v * v * (3 - 2 * v) : v;
}

/** Height (px) at signed distance sd. */
export function bevelHeight(h: HeightSpec, sd: number): number {
  const s = h.size;
  if (s <= 0) return 0;
  switch (h.style) {
    case 1: return s * prof(1 + sd / s, h.smooth);
    case 2: return 2 * s * prof((sd + s) / (2 * s), h.smooth);
    case 3: return s * prof(Math.abs(sd) / s, h.smooth);
    default: return s * prof(sd / s, h.smooth);
  }
}

/** Signed-distance interval where the profile is not flat. */
export function bandOf(h: HeightSpec): [number, number] {
  switch (h.style) {
    case 0: return [0, h.size];
    case 1: return [-h.size, 0];
    default: return [-h.size, h.size];
  }
}

export const HEIGHT_GLSL = /* glsl */ `
uniform int u_hstyle;
uniform int u_hsmooth;
uniform float u_hsize;
float hprof(float u) { float v = clamp(u, 0.0, 1.0); return u_hsmooth == 1 ? v * v * (3.0 - 2.0 * v) : v; }
float sdOf(vec4 d) { return d.x > 0.0 ? d.x - 0.5 : 0.5 - d.y; }
float bevelH(float sd) {
  float s = u_hsize;
  if (s <= 0.0) return 0.0;
  if (u_hstyle == 1) return s * hprof(1.0 + sd / s);
  if (u_hstyle == 2) return 2.0 * s * hprof((sd + s) / (2.0 * s));
  if (u_hstyle == 3) return s * hprof(abs(sd) / s);
  return s * hprof(sd / s);
}
vec4 packF(float v) {
  uint u = floatBitsToUint(v);
  return vec4(float(u & 255u), float((u >> 8) & 255u), float((u >> 16) & 255u), float(u >> 24)) / 255.0;
}
float unpackF(vec4 c) {
  uvec4 b = uvec4(c * 255.0 + 0.5);
  return uintBitsToFloat(b.x | (b.y << 8) | (b.z << 16) | (b.w << 24));
}
`;

export function heightUniforms(h: HeightSpec, u: { i(n: string, v: number): void; f(n: string, v: number): void }): void {
  u.i('u_hstyle', h.style);
  u.i('u_hsmooth', h.smooth ? 1 : 0);
  u.f('u_hsize', h.size);
}

// ----- float32 packing on the CPU (little-endian, as the GLSL above) -----

const f32 = new Float32Array(1);
const u8 = new Uint8Array(f32.buffer);

export function packF(v: number, d: Uint8ClampedArray, o: number): void {
  f32[0] = v;
  d[o] = u8[0]; d[o + 1] = u8[1]; d[o + 2] = u8[2]; d[o + 3] = u8[3];
}

/** Float at pixel (x, y) of a packed image; 0 outside it (GL reads vec4(0) there, which is 0.0). */
export function unpackAt(img: Img, x: number, y: number): number {
  const lx = x - img.x, ly = y - img.y;
  if (lx < 0 || ly < 0 || lx >= img.w || ly >= img.h) return 0;
  const o = (ly * img.w + lx) * 4, d = img.data;
  u8[0] = d[o]; u8[1] = d[o + 1]; u8[2] = d[o + 2]; u8[3] = d[o + 3];
  return f32[0];
}

/**
 * The pixels of a packed image as float32 (zero-copy; pass outputs are fresh, 4-byte aligned
 * buffers, and the packing is little-endian like every platform a browser runs on).
 */
export function floatView(img: Img): Float32Array {
  return new Float32Array(img.data.buffer, img.data.byteOffset, img.w * img.h);
}

/** Height straight from the field at (x, y). */
export function heightAt(h: HeightSpec, dist: FieldImg, x: number, y: number): number {
  return bevelHeight(h, signedDistance(distAt(dist, x, y, 0), distAt(dist, x, y, 1)));
}

export function blurTaps(sigma: number): number {
  return sigma > 0.05 ? Math.max(1, Math.ceil(3 * sigma)) : 0;
}

function weights(sigma: number, taps: number): Float64Array {
  const w = new Float64Array(2 * taps + 1);
  let sum = 0;
  for (let k = -taps; k <= taps; k++) { w[k + taps] = Math.exp(-(k * k) / (2 * sigma * sigma)); sum += w[k + taps]; }
  for (let i = 0; i < w.length; i++) w[i] /= sum;
  return w;
}

/**
 * Two passes ('bh' horizontal from the field, 'bv' vertical from 'bh') blurring the height with
 * sigma; the result 'bv' holds packed float32 heights. Pixels farther than `margin` from the
 * profile's band output the unblurred height.
 */
export function heightBlurPasses(h: HeightSpec, sigma: number): Pass[] {
  const taps = blurTaps(sigma);
  const w = weights(sigma, taps);
  const [lo, hi] = bandOf(h);
  const mh = taps + 2, mv = 2 * taps + 2;
  const glsl = (horizontal: boolean) => `${HEIGHT_GLSL}
uniform float u_sigma;
uniform int u_taps;
uniform vec2 u_band;
uniform float u_margin;
vec4 run(ivec2 p) {
  float sd = sdOf(dist(p));
  if (sd < u_band.x - u_margin || sd > u_band.y + u_margin) return packF(bevelH(sd));
  float acc = 0.0, sum = 0.0;
  for (int k = -u_taps; k <= u_taps; k++) {
    float wk = exp(-float(k * k) / (2.0 * u_sigma * u_sigma));
    ${horizontal ? 'acc += wk * bevelH(sdOf(dist(p + ivec2(k, 0))));' : 'acc += wk * unpackF(bh(p + ivec2(0, k)));'}
    sum += wk;
  }
  return packF(acc / sum);
}`;
  const setU = (margin: number) => (u: Parameters<NonNullable<Pass['uniforms']>>[0]) => {
    heightUniforms(h, u);
    u.f('u_sigma', sigma); u.i('u_taps', taps); u.v2('u_band', lo, hi); u.f('u_margin', margin);
  };
  const cpu = (horizontal: boolean, margin: number) => (out: Img, inp: Record<string, unknown>) => {
    const dist = inp.dist as FieldImg, bh = inp.bh as Img | undefined;
    const of = floatView(out), bf = bh ? floatView(bh) : null;
    // Signed distances of one row, with `taps` extra on each side (horizontal pass).
    const sdRow = new Float64Array(out.w + 2 * taps);
    for (let y = 0; y < out.h; y++) {
      const gy = y + out.y;
      for (let i = 0; i < sdRow.length; i++) {
        const gx = out.x - taps + i;
        sdRow[i] = signedDistance(distAt(dist, gx, gy, 0), distAt(dist, gx, gy, 1));
      }
      for (let x = 0, o = y * out.w; x < out.w; x++, o++) {
        const sd = sdRow[x + taps];
        if (sd < lo - margin || sd > hi + margin) { of[o] = bevelHeight(h, sd); continue; }
        let acc = 0;
        if (horizontal) {
          for (let k = -taps; k <= taps; k++) acc += w[k + taps] * bevelHeight(h, sdRow[x + taps + k]);
        } else if (bh && bf) {
          const lx = x + out.x - bh.x;
          if (lx >= 0 && lx < bh.w) {
            for (let k = -taps; k <= taps; k++) {
              const ly = gy + k - bh.y;
              if (ly >= 0 && ly < bh.h) acc += w[k + taps] * bf[ly * bh.w + lx];
            }
          }
        }
        of[o] = acc;
      }
    }
  };
  return [
    { name: 'bh', inputs: ['dist'], glsl: glsl(true), uniforms: setU(mh), cpu: cpu(true, mh) },
    { name: 'bv', inputs: ['dist', 'bh'], glsl: glsl(false), uniforms: setU(mv), cpu: cpu(false, mv) },
  ];
}
