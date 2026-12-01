// CPU kernels behind blur.ts. Every function writes out (zeroed, region preset) from s, reading
// outside s as transparent, with the same maths as the GLSL in blur.ts. They work on channel-
// interleaved RGBA8, keep accumulators in locals or one reused typed array, and split interior
// pixels (no bounds checks) from border pixels, because these loops run on every pixel of a layer.
import type { Img } from './types';

let scratch = new Int32Array(0);
let scratchF = new Float64Array(0);

function ints(n: number): Int32Array {
  if (scratch.length < n) scratch = new Int32Array(n);
  return scratch;
}

/** Gaussian weights for k = 0..taps in 16-bit fixed point; w[0] + 2 * sum(w[1..]) is exactly 65536. */
export function fixedWeights(sigma: number, taps: number): Int32Array {
  const f = new Float64Array(taps + 1);
  let sum = 0;
  for (let k = 0; k <= taps; k++) {
    f[k] = sigma > 0 ? Math.exp(-(k * k) / (2 * sigma * sigma)) : k === 0 ? 1 : 0;
    sum += k === 0 ? f[k] : 2 * f[k];
  }
  const w = new Int32Array(taps + 1);
  let total = 0;
  for (let k = 1; k <= taps; k++) { w[k] = Math.round((f[k] / sum) * 65536); total += 2 * w[k]; }
  w[0] = 65536 - total;
  return w;
}

/** Exact Gaussian along rows (symmetric taps, fixed point, rounded to nearest). */
export function gaussRows(out: Img, s: Img, w: Int32Array, taps: number): void {
  const d = s.data, od = out.data, sw = s.w, shift = out.x - s.x, w0 = w[0];
  for (let y = 0; y < out.h; y++) {
    const sy = y + out.y - s.y;
    if (sy < 0 || sy >= s.h) continue;
    const row = sy * sw;
    for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
      const cx = x + shift;
      if (cx + taps < 0 || cx - taps >= sw) continue;
      let r = 0, g = 0, b = 0, a = 0;
      if (cx - taps >= 0 && cx + taps < sw) {
        const i = (row + cx) * 4;
        r = w0 * d[i]; g = w0 * d[i + 1]; b = w0 * d[i + 2]; a = w0 * d[i + 3];
        for (let k = 1, l = i - 4, h = i + 4; k <= taps; k++, l -= 4, h += 4) {
          const wk = w[k];
          r += wk * (d[l] + d[h]); g += wk * (d[l + 1] + d[h + 1]); b += wk * (d[l + 2] + d[h + 2]); a += wk * (d[l + 3] + d[h + 3]);
        }
      } else {
        for (let k = -taps; k <= taps; k++) {
          const c = cx + k;
          if (c < 0 || c >= sw) continue;
          const i = (row + c) * 4, wk = w[k < 0 ? -k : k];
          r += wk * d[i]; g += wk * d[i + 1]; b += wk * d[i + 2]; a += wk * d[i + 3];
        }
      }
      od[o] = (r + 32768) >> 16; od[o + 1] = (g + 32768) >> 16; od[o + 2] = (b + 32768) >> 16; od[o + 3] = (a + 32768) >> 16;
    }
  }
}

/** Exact Gaussian along columns. */
export function gaussCols(out: Img, s: Img, w: Int32Array, taps: number): void {
  const d = s.data, od = out.data, sw = s.w, stride = sw * 4, w0 = w[0];
  const xa = Math.max(0, s.x - out.x), xb = Math.min(out.w, s.x + s.w - out.x);
  if (xb <= xa) return;
  for (let y = 0; y < out.h; y++) {
    const cy = y + out.y - s.y;
    const k0 = Math.max(-taps, -cy), k1 = Math.min(taps, s.h - 1 - cy);
    if (k0 > k1) continue;
    const interior = k0 === -taps && k1 === taps;
    let i = (cy * sw + xa + out.x - s.x) * 4;
    for (let x = xa, o = (y * out.w + xa) * 4; x < xb; x++, o += 4, i += 4) {
      let r = 0, g = 0, b = 0, a = 0;
      if (interior) {
        r = w0 * d[i]; g = w0 * d[i + 1]; b = w0 * d[i + 2]; a = w0 * d[i + 3];
        for (let k = 1, l = i - stride, h = i + stride; k <= taps; k++, l -= stride, h += stride) {
          const wk = w[k];
          r += wk * (d[l] + d[h]); g += wk * (d[l + 1] + d[h + 1]); b += wk * (d[l + 2] + d[h + 2]); a += wk * (d[l + 3] + d[h + 3]);
        }
      } else {
        for (let k = k0; k <= k1; k++) {
          const j = i + k * stride, wk = w[k < 0 ? -k : k];
          r += wk * d[j]; g += wk * d[j + 1]; b += wk * d[j + 2]; a += wk * d[j + 3];
        }
      }
      od[o] = (r + 32768) >> 16; od[o + 1] = (g + 32768) >> 16; od[o + 2] = (b + 32768) >> 16; od[o + 3] = (a + 32768) >> 16;
    }
  }
}

// Box passes sum two channels per 32-bit word: (v & 0x00ff00ff) holds red and blue in separate
// 16-bit lanes, ((v >>> 8) & 0x00ff00ff) green and alpha; a lane holds 255 x (2r + 1) without
// carrying for r <= 127. Pixels are read as little-endian Uint32 (every browser PhotoChop runs in).
const LANES = 0x00ff00ff;
const MAX_PACKED_RADIUS = 127;

/** Integer reciprocal: (sum * mul + 2^23) >>> 24 = round(sum / n) for sum <= 255 n (n odd: no ties). */
function reciprocal(n: number): number {
  return Math.round(16777216 / n);
}

function u32(a: Uint8ClampedArray): Uint32Array {
  return new Uint32Array(a.buffer, a.byteOffset, a.byteLength >> 2);
}

/** Packs four rounded quotients back into one RGBA word. */
function pack(rb: number, ga: number, mul: number): number {
  const r = ((rb & 0xffff) * mul + 8388608) >>> 24, b = ((rb >>> 16) * mul + 8388608) >>> 24;
  const g = ((ga & 0xffff) * mul + 8388608) >>> 24, a = ((ga >>> 16) * mul + 8388608) >>> 24;
  return (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;
}

/** Box of radius rad along rows: running sums, O(1) per pixel whatever the radius. */
export function boxRows(out: Img, s: Img, rad: number): void {
  if (rad > MAX_PACKED_RADIUS) throw new Error('Box radius too large for one pass');
  const d = u32(s.data), od = u32(out.data), sw = s.w, shift = out.x - s.x, mul = reciprocal(2 * rad + 1);
  for (let y = 0; y < out.h; y++) {
    const sy = y + out.y - s.y;
    if (sy < 0 || sy >= s.h) continue;
    const row = sy * sw;
    let rb = 0, ga = 0;
    for (let c = Math.max(0, shift - rad); c <= Math.min(sw - 1, shift + rad); c++) {
      const v = d[row + c];
      rb += v & LANES; ga += (v >>> 8) & LANES;
    }
    for (let x = 0, o = y * out.w; x < out.w; x++, o++) {
      if (rb !== 0 || ga !== 0) od[o] = pack(rb, ga, mul);
      const cx = x + shift, add = cx + rad + 1, sub = cx - rad;
      if (add >= 0 && add < sw) { const v = d[row + add]; rb += v & LANES; ga += (v >>> 8) & LANES; }
      if (sub >= 0 && sub < sw) { const v = d[row + sub]; rb -= v & LANES; ga -= (v >>> 8) & LANES; }
    }
  }
}

let sumsRB = new Int32Array(0);
let sumsGA = new Int32Array(0);

/** Box along columns: one row of running sums slides down (streams through memory). */
export function boxCols(out: Img, s: Img, rad: number): void {
  if (rad > MAX_PACKED_RADIUS) throw new Error('Box radius too large for one pass');
  const d = u32(s.data), od = u32(out.data), sw = s.w, mul = reciprocal(2 * rad + 1);
  const xa = Math.max(0, s.x - out.x), xb = Math.min(out.w, s.x + s.w - out.x);
  if (xb <= xa) return;
  if (sumsRB.length < out.w) { sumsRB = new Int32Array(out.w); sumsGA = new Int32Array(out.w); }
  const RB = sumsRB, GA = sumsGA, src0 = xa + out.x - s.x - xa;
  RB.fill(0, 0, out.w);
  GA.fill(0, 0, out.w);
  const cy0 = out.y - s.y;
  for (let k = cy0 - rad; k <= cy0 + rad; k++) {
    if (k < 0 || k >= s.h) continue;
    const b = k * sw + src0;
    for (let x = xa; x < xb; x++) { const v = d[b + x]; RB[x] += v & LANES; GA[x] += (v >>> 8) & LANES; }
  }
  for (let y = 0; y < out.h; y++) {
    const o = y * out.w;
    for (let x = xa; x < xb; x++) { const rb = RB[x], ga = GA[x]; if (rb !== 0 || ga !== 0) od[o + x] = pack(rb, ga, mul); }
    const cy = y + cy0, add = cy + rad + 1, sub = cy - rad;
    if (add >= 0 && add < s.h) { const b = add * sw + src0; for (let x = xa; x < xb; x++) { const v = d[b + x]; RB[x] += v & LANES; GA[x] += (v >>> 8) & LANES; } }
    if (sub >= 0 && sub < s.h) { const b = sub * sw + src0; for (let x = xa; x < xb; x++) { const v = d[b + x]; RB[x] -= v & LANES; GA[x] -= (v >>> 8) & LANES; } }
  }
}

/** f x f box average down (premultiplied average; outside counts as transparent). */
export function downAverage(out: Img, s: Img, f: number): void {
  const d = s.data, od = out.data, sw = s.w, n = f * f, w4 = out.w * 4;
  if (scratchF.length < w4) scratchF = new Float64Array(w4);
  const acc = scratchF;
  for (let y = 0; y < out.h; y++) {
    acc.fill(0, 0, w4);
    for (let j = 0; j < f; j++) {
      const sy = (y + out.y) * f + j - s.y;
      if (sy < 0 || sy >= s.h) continue;
      const row = sy * sw;
      for (let x = 0; x < out.w; x++) {
        const c0 = (x + out.x) * f - s.x, ca = Math.max(0, c0), cb = Math.min(sw, c0 + f);
        let r = 0, g = 0, b = 0, a = 0;
        for (let c = ca, i = (row + ca) * 4; c < cb; c++, i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; a += d[i + 3]; }
        const q = x * 4;
        acc[q] += r; acc[q + 1] += g; acc[q + 2] += b; acc[q + 3] += a;
      }
    }
    const o = y * w4;
    for (let q = 0; q < w4; q++) od[o + q] = acc[q] / n;
  }
}

/** Bilinear up by f (pixel centres), same maths as the GLSL N_bl; column weights computed once. */
export function upBilinear(out: Img, s: Img, f: number): void {
  const d = s.data, od = out.data;
  const cx0 = new Int32Array(out.w), ctx = new Float64Array(out.w);
  for (let x = 0; x < out.w; x++) {
    const fx = (x + out.x + 0.5) / f - 0.5, ix = Math.floor(fx);
    cx0[x] = ix - s.x;
    ctx[x] = fx - ix;
  }
  for (let y = 0; y < out.h; y++) {
    const fy = (y + out.y + 0.5) / f - 0.5, iy = Math.floor(fy), ty = fy - iy;
    const r0 = iy - s.y, r1 = r0 + 1;
    const in0 = r0 >= 0 && r0 < s.h, in1 = r1 >= 0 && r1 < s.h;
    if (!in0 && !in1) continue;
    for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
      const c0 = cx0[x], c1 = c0 + 1, tx = ctx[x];
      const okc0 = c0 >= 0 && c0 < s.w, okc1 = c1 >= 0 && c1 < s.w;
      if (!okc0 && !okc1) continue;
      const i00 = in0 && okc0 ? (r0 * s.w + c0) * 4 : -1, i10 = in0 && okc1 ? (r0 * s.w + c1) * 4 : -1;
      const i01 = in1 && okc0 ? (r1 * s.w + c0) * 4 : -1, i11 = in1 && okc1 ? (r1 * s.w + c1) * 4 : -1;
      for (let c = 0; c < 4; c++) {
        const p = i00 < 0 ? 0 : d[i00 + c], q = i10 < 0 ? 0 : d[i10 + c];
        const e = i01 < 0 ? 0 : d[i01 + c], g = i11 < 0 ? 0 : d[i11 + c];
        const top = p + (q - p) * tx, bot = e + (g - e) * tx;
        od[o + c] = top + (bot - top) * ty;
      }
    }
  }
}

/** Copies the overlap of s into out. */
export function copyOver(out: Img, s: Img): void {
  const x0 = Math.max(out.x, s.x), x1 = Math.min(out.x + out.w, s.x + s.w);
  if (x1 <= x0) return;
  for (let y = Math.max(out.y, s.y); y < Math.min(out.y + out.h, s.y + s.h); y++) {
    const si = ((y - s.y) * s.w + (x0 - s.x)) * 4;
    out.data.set(s.data.subarray(si, si + (x1 - x0) * 4), ((y - out.y) * out.w + (x0 - out.x)) * 4);
  }
}
