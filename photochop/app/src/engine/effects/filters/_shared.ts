// Building blocks shared by the filters: param readers, a fast CPU twin of the generated bilinear
// accessor N_bl, reduced-resolution down / up passes, a generic inverse-mapping warp pass and the
// straight-colour helpers the sharpen family uses. Everything here mirrors its GLSL with the same
// arithmetic so the two paths agree.
import { num } from '../common';
import type { Img, Params, Pass, PassInputs, Uniforms } from '../types';

export function img(inp: PassInputs, name: string): Img {
  return inp[name] as Img;
}

export function clampNum(p: Params, key: string, fallback: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, num(p, key, fallback)));
}

export function intParam(p: Params, key: string, fallback: number, min: number, max: number): number {
  return Math.round(clampNum(p, key, fallback, min, max));
}

export function pick<T extends string>(p: Params, key: string, options: readonly T[], fallback: T): T {
  const v = p[key];
  return typeof v === 'string' && (options as readonly string[]).includes(v) ? (v as T) : fallback;
}

export const DEG = Math.PI / 180;

/** Byte c of pixel (x, y), 0 outside (GLSL: N(p)). */
export function tex(s: Img, x: number, y: number, c: number): number {
  const lx = x - s.x, ly = y - s.y;
  if (lx < 0 || ly < 0 || lx >= s.w || ly >= s.h) return 0;
  return s.data[(ly * s.w + lx) * 4 + c];
}

/**
 * Bilinear sample at (qx, qy), pixel centres at i + 0.5, transparent outside: the CPU twin of the
 * generated GLSL N_bl. Writes 4 values on the 0..255 scale at out[o].
 */
export function sampleBl(s: Img, qx: number, qy: number, out: Float64Array, o = 0): void {
  const fx = qx - 0.5, fy = qy - 0.5;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const tx = fx - ix, ty = fy - iy;
  const lx = ix - s.x, ly = iy - s.y, w = s.w, h = s.h, d = s.data;
  if (lx >= 0 && ly >= 0 && lx + 1 < w && ly + 1 < h) {
    // Fast path: all four texels inside (the common case), unrolled.
    const i0 = (ly * w + lx) * 4, i1 = i0 + w * 4;
    const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
    out[o] = d[i0] * w00 + d[i0 + 4] * w10 + d[i1] * w01 + d[i1 + 4] * w11;
    out[o + 1] = d[i0 + 1] * w00 + d[i0 + 5] * w10 + d[i1 + 1] * w01 + d[i1 + 5] * w11;
    out[o + 2] = d[i0 + 2] * w00 + d[i0 + 6] * w10 + d[i1 + 2] * w01 + d[i1 + 6] * w11;
    out[o + 3] = d[i0 + 3] * w00 + d[i0 + 7] * w10 + d[i1 + 3] * w01 + d[i1 + 7] * w11;
    return;
  }
  if (lx < -1 || ly < -1 || lx >= w || ly >= h) { out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0; return; }
  const x0 = lx >= 0, x1 = lx + 1 < w, y0 = ly >= 0, y1 = ly + 1 < h;
  const r0 = ly * w, r1 = r0 + w;
  const i00 = x0 && y0 ? (r0 + lx) * 4 : -1, i10 = x1 && y0 ? (r0 + lx + 1) * 4 : -1;
  const i01 = x0 && y1 ? (r1 + lx) * 4 : -1, i11 = x1 && y1 ? (r1 + lx + 1) * 4 : -1;
  for (let c = 0; c < 4; c++) {
    const a = i00 < 0 ? 0 : d[i00 + c], b = i10 < 0 ? 0 : d[i10 + c];
    const e = i01 < 0 ? 0 : d[i01 + c], f = i11 < 0 ? 0 : d[i11 + c];
    const top = a + (b - a) * tx, bot = e + (f - e) * tx;
    out[o + c] = top + (bot - top) * ty;
  }
}

let tapAcc = new Float64Array(0);

/**
 * CPU twin of a weighted sum of bilinear taps at constant offsets: out = sum of w[j] x N_bl(q + d[j]).
 * The fractional parts are the same for every pixel, so each tap becomes four shifted, weighted row
 * adds that stream through memory (the same products as the GLSL bilinear, summed in another order).
 */
export function tapsCpu(out: Img, s: Img, dx: ArrayLike<number>, dy: ArrayLike<number>, w: ArrayLike<number>): void {
  const n = out.w * 4, d = s.data, od = out.data;
  if (tapAcc.length < n) tapAcc = new Float64Array(n);
  const acc = tapAcc;
  for (let y = 0; y < out.h; y++) {
    acc.fill(0, 0, n);
    for (let j = 0; j < w.length; j++) {
      const ix = Math.floor(dx[j]), iy = Math.floor(dy[j]), tx = dx[j] - ix, ty = dy[j] - iy;
      for (let corner = 0; corner < 4; corner++) {
        const cx = corner & 1, cy = corner >> 1;
        const wk = w[j] * (cx ? tx : 1 - tx) * (cy ? ty : 1 - ty);
        if (wk === 0) continue;
        const sy = y + out.y + iy + cy - s.y;
        if (sy < 0 || sy >= s.h) continue;
        const shift = out.x + ix + cx - s.x;
        const xa = Math.max(0, -shift), xb = Math.min(out.w, s.w - shift);
        if (xb <= xa) continue;
        for (let k = xa * 4, i = (sy * s.w + xa + shift) * 4; k < xb * 4; k++, i++) acc[k] += wk * d[i];
      }
    }
    const o = y * n;
    for (let k = 0; k < n; k++) od[o + k] = acc[k];
  }
}

/**
 * Box average of f x f blocks (document-aligned), outside counts as transparent. For even block
 * counts a half-byte bias keeps every exact sum off a .5 rounding tie, so both paths round alike.
 */
export function downPass(input: string, output: string, f: number): Pass {
  const bias = (f * f) % 2 === 0 ? 0.5 : 0;
  return {
    name: output, inputs: [input], scale: f,
    glsl: `uniform int u_f;
uniform float u_bias;
vec4 run(ivec2 p) {
  vec4 acc = vec4(0.0);
  for (int b = 0; b < u_f; b++) for (int a = 0; a < u_f; a++) acc += ${input}(p * u_f + ivec2(a, b));
  return (acc + u_bias) / float(u_f * u_f);
}`,
    uniforms(u) { u.i('u_f', f); u.f('u_bias', bias / 255); },
    cpu(out, inp) {
      const s = img(inp, input), d = s.data, n = f * f;
      for (let y = 0; y < out.h; y++) {
        const by = (y + out.y) * f - s.y;
        for (let x = 0; x < out.w; x++) {
          const bx = (x + out.x) * f - s.x;
          let r = 0, g = 0, b = 0, a = 0;
          const ja = Math.max(0, -by), jb = Math.min(f, s.h - by), ka = Math.max(0, -bx), kb = Math.min(f, s.w - bx);
          for (let j = ja; j < jb; j++) {
            for (let k = ka, i = ((by + j) * s.w + bx + ka) * 4; k < kb; k++, i += 4) {
              r += d[i]; g += d[i + 1]; b += d[i + 2]; a += d[i + 3];
            }
          }
          const o = (y * out.w + x) * 4;
          out.data[o] = (r + bias) / n; out.data[o + 1] = (g + bias) / n; out.data[o + 2] = (b + bias) / n; out.data[o + 3] = (a + bias) / n;
        }
      }
    },
  };
}

/**
 * Bilinear upsample of a 1/f input back to full resolution, times `gain` (1 = plain). Weights are
 * dyadic, so exact .5 results happen; a 1/1024-byte nudge makes both paths round them up.
 */
export function upPass(input: string, output: string, f: number, gain = 1): Pass {
  return {
    name: output, inputs: [input], scale: 1,
    glsl: `uniform float u_f;
uniform float u_gain;
vec4 run(ivec2 p) {
  vec4 c = ${input}_bl((vec2(p) + 0.5) / u_f) * u_gain + ${(UP_BIAS / 255).toFixed(10)};
  float a = min(c.a, 1.0);
  return vec4(min(c.rgb, vec3(a)), a);
}`,
    uniforms(u) { u.f('u_f', f); u.f('u_gain', gain); },
    cpu(out, inp) {
      const s = img(inp, input), od = out.data, t = scratch4;
      for (let y = 0; y < out.h; y++) {
        const qy = (y + out.y + 0.5) / f;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          sampleBl(s, (x + out.x + 0.5) / f, qy, t);
          const a = Math.min(t[3] * gain + UP_BIAS, 255);
          od[o] = Math.min(t[0] * gain + UP_BIAS, a); od[o + 1] = Math.min(t[1] * gain + UP_BIAS, a); od[o + 2] = Math.min(t[2] * gain + UP_BIAS, a); od[o + 3] = a;
        }
      }
    },
  };
}

/** Smallest power of two f with r / f <= limit (1 when r already fits). */
export function reduceFactor(r: number, limit: number): number {
  if (r <= limit) return 1;
  return 2 ** Math.ceil(Math.log2(r / limit));
}

const scratch4 = new Float64Array(4);
const UP_BIAS = 1 / 1024;
const warpQ = new Float64Array(2);

/**
 * An inverse mapping: output pixel centre q reads the input at warp(q). GLSL defines
 * `vec2 warp(vec2 q)` (with its own uniforms); map() is the same maths on the CPU, writing the
 * source position into o[0], o[1].
 */
export interface WarpMap {
  glsl: string;
  uniforms?(u: Uniforms): void;
  map(qx: number, qy: number, o: Float64Array): void;
}

/** Bilinear resampling of premultiplied colour through a WarpMap (transparent outside the input). */
export function warpPass(name: string, m: WarpMap, input = 'src'): Pass {
  return {
    name, inputs: [input],
    glsl: `${m.glsl}
vec4 run(ivec2 p) { return ${input}_bl(warp(vec2(p) + 0.5)); }`,
    uniforms: m.uniforms,
    cpu(out, inp) {
      const s = img(inp, input), od = out.data, t = scratch4, q = warpQ;
      for (let y = 0; y < out.h; y++) {
        const qy = y + out.y + 0.5;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          m.map(x + out.x + 0.5, qy, q);
          sampleBl(s, q[0], q[1], t);
          od[o] = t[0]; od[o + 1] = t[1]; od[o + 2] = t[2]; od[o + 3] = t[3];
        }
      }
    },
  };
}

/**
 * GLSL for the sharpen family: straight colour of a premultiplied sample, and the alpha-weighted
 * straight mean of a premultiplied blur (transparent pixels carry no colour, so no dark fringes).
 */
export const STRAIGHT_GLSL = `
vec3 straight(vec4 c) { return c.a > 0.0 ? clamp(c.rgb / c.a, 0.0, 1.0) : vec3(0.0); }
vec3 meanOr(vec4 b, vec3 fallback) { return b.a > 0.0 ? clamp(b.rgb / b.a, 0.0, 1.0) : fallback; }
`;

/** Writes premultiplied bytes for straight colour (r, g, b) in 0..1 with alpha byte a8. */
export function putStraight(od: Uint8ClampedArray, o: number, r: number, g: number, b: number, a8: number): void {
  const k = a8 / 255;
  od[o] = Math.min(1, Math.max(0, r)) * k * 255;
  od[o + 1] = Math.min(1, Math.max(0, g)) * k * 255;
  od[o + 2] = Math.min(1, Math.max(0, b)) * k * 255;
  od[o + 3] = a8;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Effect-panel number formatting: at most one decimal. */
export function fmt(v: number): string {
  return String(Math.round(v * 10) / 10);
}
