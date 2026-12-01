// Box blur: every pixel becomes the plain average of a square around it. Separable; the CPU uses
// running sums (constant cost per pixel at any radius), the GLSL a tap loop. Radii above 32 px run
// at reduced resolution (box down, blur, bilinear up), as the Gaussian blur does.
import type { EffectModule, Params, Pass } from '../types';
import { downPass, img, intParam, reduceFactor, upPass } from './_shared';

interface State { r: number }

const FULL_RES_LIMIT = 32;

/** One axis of the box: out = sum of 2r + 1 taps / (2r + 1), outside counts as transparent. */
export function boxAxisPass(input: string, output: string, r: number, horizontal: boolean, scale = 1): Pass {
  const dir = horizontal ? 'ivec2(k, 0)' : 'ivec2(0, k)';
  return {
    name: output, inputs: [input], scale,
    glsl: `uniform int u_r;
vec4 run(ivec2 p) {
  vec4 acc = vec4(0.0);
  for (int k = -u_r; k <= u_r; k++) acc += ${input}(p + ${dir});
  return acc / float(2 * u_r + 1);
}`,
    uniforms(u) { u.i('u_r', r); },
    cpu(out, inp) {
      const s = img(inp, input), d = s.data, od = out.data, n = 2 * r + 1;
      if (horizontal) {
        for (let y = 0; y < out.h; y++) {
          const sy = y + out.y - s.y;
          if (sy < 0 || sy >= s.h) continue;
          const row = sy * s.w;
          let r0 = 0, g0 = 0, b0 = 0, a0 = 0;
          const x0 = out.x - s.x;
          for (let k = x0 - r; k <= x0 + r; k++) {
            if (k < 0 || k >= s.w) continue;
            const i = (row + k) * 4;
            r0 += d[i]; g0 += d[i + 1]; b0 += d[i + 2]; a0 += d[i + 3];
          }
          for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
            od[o] = r0 / n; od[o + 1] = g0 / n; od[o + 2] = b0 / n; od[o + 3] = a0 / n;
            const sx = x0 + x, add = sx + r + 1, sub = sx - r;
            if (add >= 0 && add < s.w) { const i = (row + add) * 4; r0 += d[i]; g0 += d[i + 1]; b0 += d[i + 2]; a0 += d[i + 3]; }
            if (sub >= 0 && sub < s.w) { const i = (row + sub) * 4; r0 -= d[i]; g0 -= d[i + 1]; b0 -= d[i + 2]; a0 -= d[i + 3]; }
          }
        }
        return;
      }
      // Vertical: one running sum per output column, rows streamed top to bottom.
      const W = out.w, acc = colAcc(W * 4);
      const xa = Math.max(0, s.x - out.x), xb = Math.min(W, s.x + s.w - out.x);
      if (xb <= xa) return;
      const y0 = out.y - s.y;
      for (let k = y0 - r; k <= y0 + r; k++) {
        if (k < 0 || k >= s.h) continue;
        for (let x = xa, i = (k * s.w + xa + out.x - s.x) * 4; x < xb; x++, i += 4) {
          const j = x * 4;
          acc[j] += d[i]; acc[j + 1] += d[i + 1]; acc[j + 2] += d[i + 2]; acc[j + 3] += d[i + 3];
        }
      }
      for (let y = 0; y < out.h; y++) {
        const o = y * W * 4;
        for (let j = xa * 4; j < xb * 4; j++) od[o + j] = acc[j] / n;
        const add = y0 + y + r + 1, sub = y0 + y - r;
        if (add >= 0 && add < s.h) for (let x = xa, i = (add * s.w + xa + out.x - s.x) * 4; x < xb; x++, i += 4) {
          const j = x * 4;
          acc[j] += d[i]; acc[j + 1] += d[i + 1]; acc[j + 2] += d[i + 2]; acc[j + 3] += d[i + 3];
        }
        if (sub >= 0 && sub < s.h) for (let x = xa, i = (sub * s.w + xa + out.x - s.x) * 4; x < xb; x++, i += 4) {
          const j = x * 4;
          acc[j] -= d[i]; acc[j + 1] -= d[i + 1]; acc[j + 2] -= d[i + 2]; acc[j + 3] -= d[i + 3];
        }
      }
    },
  };
}

let accBuf = new Int32Array(0);
function colAcc(n: number): Int32Array {
  if (accBuf.length < n) accBuf = new Int32Array(n);
  accBuf.fill(0, 0, n);
  return accBuf;
}

/** Box blur of `input` with radius r into `output` (reduced resolution above 32 px). */
export function boxPasses(input: string, output: string, r: number): Pass[] {
  const f = reduceFactor(r, FULL_RES_LIMIT);
  if (f === 1) return [boxAxisPass(input, `${output}_h`, r, true), boxAxisPass(`${output}_h`, output, r, false)];
  const rr = Math.max(1, Math.round(r / f));
  return [
    downPass(input, `${output}_d`, f),
    boxAxisPass(`${output}_d`, `${output}_h`, rr, true, f),
    boxAxisPass(`${output}_h`, `${output}_v`, rr, false, f),
    upPass(`${output}_v`, output, f),
  ];
}

export function boxReach(r: number): number {
  const f = reduceFactor(r, FULL_RES_LIMIT);
  return r + 3 * f;
}

export const boxBlur: EffectModule = {
  def: {
    type: 'boxBlur', kind: 'filter', name: 'Box blur', category: 'Blur',
    summary: 'Averages a square around every pixel: a flat, slightly boxy softening for backgrounds and textures.',
    params: [
      {
        key: 'radius', label: 'Radius', kind: 'number', min: 0, max: 500, step: 1, unit: 'px', default: 5, scalesWithSize: true,
        why: 'Half the width of the averaging square. Small values smooth grain; large ones melt detail into blocks of colour.',
      },
    ],
    describe: (p) => `${Math.round(Number(p.radius) || 0)} px`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ r: intParam(p, 'radius', 5, 0, 500) }),
    identity: (s: State) => s.r < 1,
    reach: (s: State) => boxReach(s.r),
    expandsAlpha: () => true,
    passes: (s: State) => boxPasses('src', 'boxed', s.r),
  },
};
