// Separable Gaussian blur as passes, shared by the Gaussian blur filter, drop shadow, glows and
// any effect that needs a blurred input. Large sigmas run at reduced resolution: box-average down
// by a power of two so the remaining sigma is 2..4 px, blur there, bilinear back up. Works on any
// RGBA8 input; for colour, the input must be premultiplied (pixels outside count as transparent,
// so edges fade out instead of smearing).
import type { Img, Pass, PassInputs } from './types';
import { at } from './img';

/** Sigma at or above this blurs at reduced resolution. */
const DOWNSAMPLE_FROM = 4;
const MAX_FACTOR = 128;

export interface BlurPlan { factor: number; sigma: number; taps: number }

export function blurPlan(sigma: number): BlurPlan {
  let factor = 1;
  if (sigma >= DOWNSAMPLE_FROM) factor = Math.min(MAX_FACTOR, 2 ** Math.floor(Math.log2(sigma / 2)));
  const s = sigma / factor;
  return { factor, sigma: s, taps: Math.max(1, Math.ceil(3 * s)) };
}

/** Pixels a blur of this sigma can spread content (for reach). */
export function blurReach(sigma: number): number {
  if (sigma <= 0) return 0;
  const p = blurPlan(sigma);
  return Math.ceil(p.taps * p.factor + 2 * p.factor + 1);
}

function img(inputs: PassInputs, name: string): Img {
  return inputs[name] as Img;
}

/** Copies an input unchanged (an identity step that keeps pass naming uniform). */
export function copyPass(input: string, output: string, scale = 1): Pass {
  return {
    name: output, inputs: [input], scale,
    glsl: `vec4 run(ivec2 p) { return ${input}(p); }`,
    cpu(out, inp) {
      const s = img(inp, input);
      for (let y = 0; y < out.h; y++) {
        for (let x = 0; x < out.w; x++) {
          const i = at(s, x + out.x, y + out.y), o = (y * out.w + x) * 4;
          if (i >= 0) { out.data[o] = s.data[i]; out.data[o + 1] = s.data[i + 1]; out.data[o + 2] = s.data[i + 2]; out.data[o + 3] = s.data[i + 3]; }
        }
      }
    },
  };
}

function downPass(input: string, output: string, f: number): Pass {
  return {
    name: output, inputs: [input], scale: f,
    glsl: `uniform int u_f;
vec4 run(ivec2 p) {
  vec4 acc = vec4(0.0);
  for (int b = 0; b < u_f; b++) for (int a = 0; a < u_f; a++) acc += ${input}(p * u_f + ivec2(a, b));
  return acc / float(u_f * u_f);
}`,
    uniforms(u) { u.i('u_f', f); },
    cpu(out, inp) {
      const s = img(inp, input), d = s.data, n = f * f;
      for (let y = 0; y < out.h; y++) {
        for (let x = 0; x < out.w; x++) {
          let r = 0, g = 0, b = 0, a = 0;
          const bx = (x + out.x) * f, by = (y + out.y) * f;
          for (let j = 0; j < f; j++) {
            for (let k = 0; k < f; k++) {
              const i = at(s, bx + k, by + j);
              if (i < 0) continue;
              r += d[i]; g += d[i + 1]; b += d[i + 2]; a += d[i + 3];
            }
          }
          const o = (y * out.w + x) * 4;
          out.data[o] = r / n; out.data[o + 1] = g / n; out.data[o + 2] = b / n; out.data[o + 3] = a / n;
        }
      }
    },
  };
}

/** Normalised Gaussian weights for k = -taps..taps (the GLSL computes the same ones). */
function weights(sigma: number, taps: number): Float64Array {
  const w = new Float64Array(2 * taps + 1);
  let sum = 0;
  for (let k = -taps; k <= taps; k++) {
    const v = sigma > 0 ? Math.exp(-(k * k) / (2 * sigma * sigma)) : k === 0 ? 1 : 0;
    w[k + taps] = v;
    sum += v;
  }
  for (let i = 0; i < w.length; i++) w[i] /= sum;
  return w;
}

let acc = new Float64Array(0);

/**
 * Horizontal taps, tap by tap over the whole row into an accumulator: the inner loop streams
 * through memory (much faster in JS than a tap loop per pixel); each pixel still sums its taps
 * in ascending order, as the GLSL does.
 */
function blurRows(out: Img, s: Img, w: Float64Array, taps: number): void {
  const d = s.data, od = out.data, n = out.w * 4;
  if (acc.length < n) acc = new Float64Array(n);
  for (let y = 0; y < out.h; y++) {
    const sy = y + out.y - s.y;
    if (sy < 0 || sy >= s.h) continue;
    acc.fill(0, 0, n);
    const row = sy * s.w * 4;
    for (let k = -taps; k <= taps; k++) {
      // Output x reads source column x + out.x + k - s.x; keep it inside the source row.
      const shift = out.x + k - s.x;
      const xa = Math.max(0, -shift), xb = Math.min(out.w, s.w - shift);
      if (xb <= xa) continue;
      const wk = w[k + taps];
      for (let j = xa * 4, i = row + (xa + shift) * 4; j < xb * 4; j++, i++) acc[j] += wk * d[i];
    }
    const o = y * n;
    for (let j = 0; j < n; j++) od[o + j] = acc[j];
  }
}

/** Vertical taps, row by row into an accumulator (cache friendly); same per-pixel sum order. */
function blurCols(out: Img, s: Img, w: Float64Array, taps: number): void {
  const d = s.data, od = out.data, n = out.w * 4;
  if (acc.length < n) acc = new Float64Array(n);
  const xa = Math.max(0, s.x - out.x), xb = Math.min(out.w, s.x + s.w - out.x);
  if (xb <= xa) return;
  for (let y = 0; y < out.h; y++) {
    acc.fill(0, 0, n);
    let any = false;
    for (let k = -taps; k <= taps; k++) {
      const sy = y + out.y + k - s.y;
      if (sy < 0 || sy >= s.h) continue;
      any = true;
      const wk = w[k + taps];
      let i = (sy * s.w + (xa + out.x - s.x)) * 4;
      for (let j = xa * 4; j < xb * 4; j++, i++) acc[j] += wk * d[i];
    }
    if (!any) continue;
    const o = y * n;
    for (let j = xa * 4; j < xb * 4; j++) od[o + j] = acc[j];
  }
}

function axisPass(input: string, output: string, f: number, sigma: number, taps: number, horizontal: boolean): Pass {
  const dir = horizontal ? 'ivec2(k, 0)' : 'ivec2(0, k)';
  return {
    name: output, inputs: [input], scale: f,
    glsl: `uniform float u_sigma;
uniform int u_taps;
vec4 run(ivec2 p) {
  vec4 acc = vec4(0.0);
  float sum = 0.0;
  for (int k = -u_taps; k <= u_taps; k++) {
    float w = u_sigma > 0.0 ? exp(-float(k * k) / (2.0 * u_sigma * u_sigma)) : (k == 0 ? 1.0 : 0.0);
    acc += w * ${input}(p + ${dir});
    sum += w;
  }
  return acc / sum;
}`,
    uniforms(u) { u.f('u_sigma', sigma); u.i('u_taps', taps); },
    cpu(out, inp) {
      const w = weights(sigma, taps);
      if (horizontal) blurRows(out, img(inp, input), w, taps);
      else blurCols(out, img(inp, input), w, taps);
    },
  };
}

function upPass(input: string, output: string, f: number): Pass {
  return {
    name: output, inputs: [input], scale: 1,
    glsl: `uniform float u_f;
vec4 run(ivec2 p) { return ${input}_bl((vec2(p) + 0.5) / u_f); }`,
    uniforms(u) { u.f('u_f', f); },
    cpu(out, inp) {
      // Inlined bilinear (same maths as img.ts bilinear and the GLSL N_bl): the column weights
      // repeat every row, so they are computed once per column.
      const s = img(inp, input), d = s.data, od = out.data;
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
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const c0 = cx0[x], c1 = c0 + 1, tx = ctx[x];
          const okc0 = c0 >= 0 && c0 < s.w, okc1 = c1 >= 0 && c1 < s.w;
          const i00 = in0 && okc0 ? (r0 * s.w + c0) * 4 : -1, i10 = in0 && okc1 ? (r0 * s.w + c1) * 4 : -1;
          const i01 = in1 && okc0 ? (r1 * s.w + c0) * 4 : -1, i11 = in1 && okc1 ? (r1 * s.w + c1) * 4 : -1;
          for (let c = 0; c < 4; c++) {
            const a = i00 < 0 ? 0 : d[i00 + c], b = i10 < 0 ? 0 : d[i10 + c];
            const e = i01 < 0 ? 0 : d[i01 + c], g = i11 < 0 ? 0 : d[i11 + c];
            const top = a + (b - a) * tx, bot = e + (g - e) * tx;
            od[o + c] = top + (bot - top) * ty;
          }
        }
      }
    },
  };
}

/**
 * Passes that blur `input` (a full-resolution RGBA8 image) with the given sigma into `output`.
 * Intermediate names are `${output}_d`, `${output}_h`, `${output}_v`; keep output names unique
 * within one effect.
 */
export function gaussianPasses(input: string, output: string, sigma: number): Pass[] {
  if (!(sigma > 0.05)) return [copyPass(input, output)];
  const p = blurPlan(sigma);
  if (p.factor === 1) {
    return [axisPass(input, `${output}_h`, 1, p.sigma, p.taps, true), axisPass(`${output}_h`, output, 1, p.sigma, p.taps, false)];
  }
  return [
    downPass(input, `${output}_d`, p.factor),
    axisPass(`${output}_d`, `${output}_h`, p.factor, p.sigma, p.taps, true),
    axisPass(`${output}_h`, `${output}_v`, p.factor, p.sigma, p.taps, false),
    upPass(`${output}_v`, output, p.factor),
  ];
}
