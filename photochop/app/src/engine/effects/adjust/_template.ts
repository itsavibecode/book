// TEMPLATE (not registered): how an adjust effect is written. Copy this file to e.g. levels.ts,
// rename, delete what you do not need, and list the export in ./index.ts. Effect files must not
// import ../registry.ts. Reference implementation: ../builtin/invert.ts.
//
// Rules of the adjust kind (effects/types.ts AdjustImpl):
//  - Pure per-pixel maths on STRAIGHT (non-premultiplied) sRGB floats 0..1. Alpha is passed
//    through and read-only. The pipeline clamps to 0..1 after you and mixes by effect.amount.
//  - Consecutive adjusts fuse into ONE pass, so the GLSL is a function, not a shader: define
//    `vec3 $apply(vec3 c, float a, ivec2 p)` and prefix every global name with `$`.
//  - Either give `lut` (per-channel curves: the pipeline writes the CPU and GLSL for you, and
//    they agree exactly), or give both `cpu` and `glsl` with the same maths.
//  - Need a neighbourhood (shadows and highlights needs a blurred luminance)? Return passes from
//    `pre`; their last output is readable as `$<name>(p)` in GLSL and ctx.inputs.<name> on the CPU.
//  - Need a LUT asset or a gradient ramp? Declare it in `aux` (see the filters template).
import { gaussianPasses } from '../blur';
import { num } from '../common';
import { LUT_SIZE, type AdjustCtx, type EffectModule, type Img, type Params, type Pass } from '../types';

// ----- Variant 1: a separable curve through `lut` (levels, curves, gamma, posterise ...) -----

interface CurveState { gamma: number }

export const exampleCurve: EffectModule = {
  def: {
    type: 'exampleCurve',
    kind: 'adjust',
    name: 'Example curve',
    category: 'Tone',
    summary: 'One line saying when to reach for it.',
    params: [
      // Every control needs a `why`: the tooltip explains the reason to move it, not what it is.
      { key: 'gamma', label: 'Gamma', kind: 'number', min: 0.1, max: 9.99, step: 0.01, default: 1, why: 'Brightens or darkens the midtones without clipping the black and white points.' },
    ],
    describe: (p) => `${num(p, 'gamma', 1).toFixed(2)}`,
  },
  impl: {
    kind: 'adjust',
    // Runs once per settings change (memoised by the pipeline), never per pixel.
    prepare: (p: Params): CurveState => ({ gamma: num(p, 'gamma', 1) }),
    // Skipped entirely at its neutral setting (and the parity helper's identity check passes).
    identity: (s: CurveState) => s.gamma === 1,
    // 3 * LUT_SIZE floats: red curve, green curve, blue curve, output 0..1 for input i / (LUT_SIZE - 1).
    lut(s: CurveState) {
      const out = new Float32Array(3 * LUT_SIZE);
      for (let c = 0; c < 3; c++) for (let i = 0; i < LUT_SIZE; i++) out[c * LUT_SIZE + i] = (i / (LUT_SIZE - 1)) ** (1 / s.gamma);
      return out;
    },
  },
};

// ----- Variant 2: code on both paths, plus a neighbourhood input from pre() -----

interface LocalState { amount: number; radius: number }

/** pre() pass 1: luminance of the (premultiplied) input into the alpha channel. */
function lumaPass(): Pass {
  return {
    name: 'luma', inputs: ['src'],
    glsl: 'vec4 run(ivec2 p) { vec4 s = unpremul(src(p)); return vec4(0.0, 0.0, 0.0, lum(s.rgb)); }',
    cpu(out, inp) {
      const s = inp.src as Img;
      for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
        const i = ((y + out.y - s.y) * s.w + (x + out.x - s.x)) * 4, a = s.data[i + 3];
        const k = a > 0 ? 1 / a : 0;
        // lum() weights 0.3, 0.59, 0.11, the same as the GLSL helper.
        const l = Math.min(1, s.data[i] * k) * 0.3 + Math.min(1, s.data[i + 1] * k) * 0.59 + Math.min(1, s.data[i + 2] * k) * 0.11;
        out.data[(y * out.w + x) * 4 + 3] = l * 255;
      }
    },
  };
}

export const exampleLocal: EffectModule = {
  def: {
    type: 'exampleLocal',
    kind: 'adjust',
    name: 'Example local contrast',
    category: 'Tone',
    summary: 'Pushes each pixel away from the average brightness around it.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 50, why: 'More amount separates detail from its surroundings; too much looks gritty.' },
      { key: 'radius', label: 'Radius', kind: 'number', min: 1, max: 200, step: 1, unit: 'px', default: 30, scalesWithSize: true, why: 'Size of the neighbourhood: small radii sharpen texture, large ones lift whole regions.' },
    ],
    describe: (p) => `${num(p, 'amount')}%, ${num(p, 'radius')} px`,
  },
  impl: {
    kind: 'adjust',
    prepare: (p: Params): LocalState => ({ amount: num(p, 'amount', 50) / 100, radius: num(p, 'radius', 30) }),
    identity: (s: LocalState) => s.amount === 0,
    // How far the neighbourhood reaches, so the CPU dirty rect grows enough.
    reach: (s: LocalState) => Math.ceil(3 * s.radius),
    // The last pass's name ('around') is how the effect reads it below.
    pre: (s: LocalState) => [lumaPass(), ...gaussianPasses('luma', 'around', s.radius / 2)],
    cpu(px: Float32Array, n: number, s: LocalState, ctx: AdjustCtx) {
      const around = ctx.inputs.around as Img;
      for (let k = 0, i = 0; k < n; k++, i += 4) {
        const x = ctx.x + k - around.x, y = ctx.y - around.y;
        const m = x < 0 || y < 0 || x >= around.w || y >= around.h ? 0 : around.data[(y * around.w + x) * 4 + 3] / 255;
        const l = px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
        const gain = 1 + s.amount * (l - m);
        px[i] *= gain; px[i + 1] *= gain; px[i + 2] *= gain;
      }
    },
    glsl: /* glsl */ `
uniform float $amount;
vec3 $apply(vec3 c, float a, ivec2 p) {
  float m = $around(p).a;
  return c * (1.0 + $amount * (lum(c) - m));
}
`,
    uniforms(s: LocalState, u) { u.f('$amount', s.amount); },
  },
};
