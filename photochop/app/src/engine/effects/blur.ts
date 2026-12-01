// Separable Gaussian blur as passes, shared by the Gaussian blur filter, drop shadow, glows and
// any effect that needs a blurred input. Works on any RGBA8 input; for colour the input must be
// premultiplied (pixels outside count as transparent, so edges fade out instead of smearing).
//
// Three regimes, the same on CPU and GL so the two paths agree:
//   sigma < 1.5        exact Gaussian kernel (taps = ceil(2.5 sigma), at most 4 each side)
//   1.5 <= sigma < 16  three box passes per axis whose variances add up to sigma^2 (Kovesi's box
//                    widths); the CPU uses running sums, so the cost does not grow with sigma
//   sigma >= 16      box-average down by f (a power of two, sigma / f in 8..16), three boxes
//                    there, bilinear back up (GL tap counts stay small at any radius)
// CPU kernels: blur-cpu.ts.
import type { Img, Pass, PassInputs } from './types';
import { boxCols, boxRows, copyOver, downAverage, fixedWeights, gaussCols, gaussRows, upBilinear } from './blur-cpu';

/** Below this sigma the exact kernel runs. */
const EXACT_BELOW = 1.5;
/** At or above this sigma the boxes run at reduced resolution. */
const DOWNSAMPLE_FROM = 16;
const MAX_FACTOR = 64;

export interface BlurPlan {
  factor: number;
  /** Sigma at the working resolution. */
  sigma: number;
  /** Exact kernel: taps each side (0 when boxes are used). */
  taps: number;
  /** Box radii (three) at the working resolution; empty for the exact kernel. */
  boxes: number[];
}

/** Three box widths (odd) whose combined variance best matches sigma (Kovesi 2010). */
export function boxRadii(sigma: number): number[] {
  const n = 3;
  const ideal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(ideal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(((i < m ? wl : wu) - 1) / 2);
  return out;
}

export function blurPlan(sigma: number): BlurPlan {
  // 2.5 sigma holds 98.8 percent of the kernel (renormalised); 3 sigma would add a tap for little.
  if (sigma < EXACT_BELOW) return { factor: 1, sigma, taps: Math.max(1, Math.ceil(2.5 * sigma)), boxes: [] };
  const factor = sigma >= DOWNSAMPLE_FROM ? Math.min(MAX_FACTOR, 2 ** Math.floor(Math.log2(sigma / 8))) : 1;
  const s = sigma / factor;
  return { factor, sigma: s, taps: 0, boxes: boxRadii(s) };
}

/** Pixels a blur of this sigma can spread content (for reach). */
export function blurReach(sigma: number): number {
  if (sigma <= 0) return 0;
  const p = blurPlan(sigma);
  const r = p.boxes.length ? p.boxes.reduce((a, b) => a + b, 0) : p.taps;
  return Math.ceil(r * p.factor + 2 * p.factor + 1);
}

function img(inputs: PassInputs, name: string): Img {
  return inputs[name] as Img;
}

/** Copies an input unchanged (an identity step that keeps pass naming uniform). */
export function copyPass(input: string, output: string, scale = 1): Pass {
  return {
    name: output, inputs: [input], scale,
    glsl: `vec4 run(ivec2 p) { return ${input}(p); }`,
    cpu(out, inp) { copyOver(out, img(inp, input)); },
  };
}

/** Box average by f relative to the input; the output's absolute scale is `scale` (input scale x f). */
function downPass(input: string, output: string, f: number, grow: number, scale = f): Pass {
  return {
    name: output, inputs: [input], scale, grow,
    glsl: `uniform int u_f;
vec4 run(ivec2 p) {
  vec4 acc = vec4(0.0);
  for (int b = 0; b < u_f; b++) for (int a = 0; a < u_f; a++) acc += ${input}(p * u_f + ivec2(a, b));
  return acc / float(u_f * u_f);
}`,
    uniforms(u) { u.i('u_f', f); },
    cpu(out, inp) { downAverage(out, img(inp, input), f); },
  };
}

function gaussPass(input: string, output: string, sigma: number, taps: number, horizontal: boolean, scale = 1): Pass {
  const dir = horizontal ? 'ivec2(k, 0)' : 'ivec2(0, k)';
  return {
    name: output, inputs: [input], ...(scale !== 1 ? { scale } : {}),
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
      const w = fixedWeights(sigma, taps);
      if (horizontal) gaussRows(out, img(inp, input), w, taps);
      else gaussCols(out, img(inp, input), w, taps);
    },
  };
}

/**
 * One box pass, the same on both paths: every box writes its own RGBA8 output, so values past
 * the document edge are dropped between boxes exactly as GL's document-sized targets drop them.
 */
function boxPass(input: string, output: string, f: number, rad: number, horizontal: boolean, grow: number): Pass {
  const dir = horizontal ? 'ivec2(k, 0)' : 'ivec2(0, k)';
  return {
    name: output, inputs: [input], scale: f, grow,
    glsl: `uniform int u_r;
vec4 run(ivec2 p) {
  vec4 acc = vec4(0.0);
  for (int k = -u_r; k <= u_r; k++) acc += ${input}(p + ${dir});
  return acc / float(2 * u_r + 1);
}`,
    uniforms(u) { u.i('u_r', rad); },
    cpu(out, inp) {
      if (horizontal) boxRows(out, img(inp, input), rad);
      else boxCols(out, img(inp, input), rad);
    },
  };
}

function upPass(input: string, output: string, f: number): Pass {
  return {
    name: output, inputs: [input], scale: 1,
    glsl: `uniform float u_f;
vec4 run(ivec2 p) { return ${input}_bl((vec2(p) + 0.5) / u_f); }`,
    uniforms(u) { u.f('u_f', f); },
    cpu(out, inp) { upBilinear(out, img(inp, input), f); },
  };
}

/**
 * Passes that blur `input` (a full-resolution RGBA8 image) with the given sigma into `output`.
 * Intermediate names start with `${output}_`; keep output names unique within one effect.
 */
export function gaussianPasses(input: string, output: string, sigma: number): Pass[] {
  if (!(sigma > 0.05)) return [copyPass(input, output)];
  const p = blurPlan(sigma);
  if (!p.boxes.length) {
    return [gaussPass(input, `${output}_h`, p.sigma, p.taps, true), gaussPass(`${output}_h`, output, p.sigma, p.taps, false)];
  }
  const f = p.factor, out: Pass[] = [];
  // Intermediate boxes spread content up to the sum of the radii past the final region; the CPU
  // computes them that much wider (grow) so the next box sees what GL sees.
  const spread = p.boxes.reduce((a, b) => a + b, 0) + 1;
  let cur = input;
  if (f > 1) { out.push(downPass(input, `${output}_d`, f, spread)); cur = `${output}_d`; }
  // Rows first (three boxes), then columns: each box output is the next box's input.
  p.boxes.forEach((r, i) => { out.push(boxPass(cur, `${output}_h${i}`, f, r, true, spread)); cur = `${output}_h${i}`; });
  p.boxes.forEach((r, i) => {
    const last = i === p.boxes.length - 1 && f === 1;
    const name = last ? output : `${output}_v${i}`;
    out.push(boxPass(cur, name, f, r, false, last ? 0 : spread));
    cur = name;
  });
  if (f > 1) out.push(upPass(cur, output, f));
  return out;
}

/**
 * One pass that box-averages a full-resolution `input` down by `factor` (a power of two) into
 * `output` (a pass with scale = factor). Several gaussianPassesFrom calls can then share it.
 */
export function reducePass(input: string, output: string, factor: number): Pass {
  return downPass(input, output, factor, 0);
}

/**
 * Blur of an input that is already reduced by `inputScale` (a power of two; the output of a pass
 * with that scale, e.g. reducePass), so blurs at different sigmas can share one reduced input.
 * `sigma` is in document px; the output is at full resolution. Same regimes as gaussianPasses,
 * measured in the input's pixels, and the same CPU and GL kernels, so the two paths agree.
 * Intermediate names start with `${output}_`. inputScale 1 is exactly gaussianPasses.
 */
export function gaussianPassesFrom(input: string, inputScale: number, output: string, sigma: number): Pass[] {
  const k = Math.max(1, Math.round(inputScale));
  if (k === 1) return gaussianPasses(input, output, sigma);
  const s = sigma / k;
  if (!(s > 0.05)) return [upPass(input, output, k)];
  const p = blurPlan(s);
  if (!p.boxes.length) {
    return [
      gaussPass(input, `${output}_h`, p.sigma, p.taps, true, k),
      gaussPass(`${output}_h`, `${output}_g`, p.sigma, p.taps, false, k),
      upPass(`${output}_g`, output, k),
    ];
  }
  const f = p.factor, sc = k * f, out: Pass[] = [];
  const spread = p.boxes.reduce((a, b) => a + b, 0) + 1;
  let cur = input;
  if (f > 1) { out.push(downPass(input, `${output}_d`, f, spread, sc)); cur = `${output}_d`; }
  p.boxes.forEach((r, i) => { out.push(boxPass(cur, `${output}_h${i}`, sc, r, true, spread)); cur = `${output}_h${i}`; });
  p.boxes.forEach((r, i) => { out.push(boxPass(cur, `${output}_v${i}`, sc, r, false, spread)); cur = `${output}_v${i}`; });
  out.push(upPass(cur, output, sc));
  return out;
}
