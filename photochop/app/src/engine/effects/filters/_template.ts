// TEMPLATE (not registered): how a filter is written. Copy this file to e.g. motion-blur.ts,
// rename, delete what you do not need, and list the export in ./index.ts. Effect files must not
// import ../registry.ts. Reference implementation: ../builtin/gaussian-blur.ts (and ../blur.ts).
//
// Rules of the filter kind (effects/types.ts FilterImpl):
//  - One or more passes over PREMULTIPLIED RGBA8. Input 'src'; the last pass's output is the
//    result. Each pass has GLSL (`vec4 run(ivec2 p)`) and a CPU twin with the same maths; every
//    pass writes RGBA8 on both paths, so intermediate rounding matches.
//  - Coordinates are document pixels. Reading outside an input returns transparent on both paths.
//  - reach(): how far (px) an output pixel reads or spreads; Infinity for whole-document filters
//    (twirl, lens correction). expandsAlpha(): true when transparent pixels can become visible.
//    Get these right: the CPU only computes the region they imply, and the parity helper catches
//    a reach that is too small.
//  - Reduced resolution: give a pass `scale: 2` (or 4 ...); see blur.ts for down / up passes.
//  - Aux inputs: aux() declares assets ({ kind: 'asset', id }), gradient ramps
//    ({ kind: 'ramp', gradient }) and small float tables; passes list them by name in `inputs`.
//  - Noise: use hash01(p, seed) in GLSL and hash01(x, y, seed) from ../glsl.ts on the CPU; the
//    same bits come out on both paths, so seeded noise passes parity at the loose tolerance.
import { hash01 } from '../glsl';
import { bool, num } from '../common';
import type { EffectModule, Img, Params, Pass } from '../types';
import type { GradientDef } from '../../types';

interface State { amount: number; seed: number; mono: boolean; tint: GradientDef }

const TINT: GradientDef = { type: 'linear', stops: [{ pos: 0, color: [0, 0, 0, 255] }, { pos: 1, color: [255, 255, 255, 255] }], angle: 0, scale: 1, reverse: false, dither: false };

/** Pass 1: grain from the shared hash, added to each channel (premultiplied: scaled by alpha). */
function grainPass(s: State): Pass {
  return {
    name: 'grain', inputs: ['src'],
    glsl: `uniform float u_amount;
uniform uint u_seed;
uniform int u_mono;
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  float n = hash01(p, u_seed) - 0.5;
  vec3 g = u_mono == 1 ? vec3(n) : vec3(n, hash01(p, u_seed + 1u) - 0.5, hash01(p, u_seed + 2u) - 0.5);
  return vec4(clamp(c.rgb + g * u_amount * c.a, 0.0, c.a), c.a);
}`,
    uniforms(u) { u.f('u_amount', s.amount); u.i('u_mono', s.mono ? 1 : 0); u.ui('u_seed', s.seed); },
    cpu(out, inp) {
      const src = inp.src as Img;
      for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
        const gx = x + out.x, gy = y + out.y, sx = gx - src.x, sy = gy - src.y;
        if (sx < 0 || sy < 0 || sx >= src.w || sy >= src.h) continue;
        const i = (sy * src.w + sx) * 4, o = (y * out.w + x) * 4, a = src.data[i + 3] / 255;
        if (a <= 0) continue;
        for (let c = 0; c < 3; c++) {
          const n = (s.mono ? hash01(gx, gy, s.seed) : hash01(gx, gy, s.seed + c)) - 0.5;
          out.data[o + c] = Math.min(a, Math.max(0, src.data[i + c] / 255 + n * s.amount * a)) * 255;
        }
        out.data[o + 3] = src.data[i + 3];
      }
    },
  };
}

/** Pass 2: maps the luminance through a gradient ramp (an aux 'ramp' input, 256 x 1, straight). */
function tintPass(): Pass {
  return {
    name: 'tinted', inputs: ['grain', 'ramp'],
    glsl: `vec4 run(ivec2 p) {
  vec4 c = unpremul(grain(p));
  if (c.a <= 0.0) return vec4(0.0);
  vec4 t = ramp(ivec2(int(lum(c.rgb) * 255.0 + 0.5), 0));
  return vec4(t.rgb * c.a, c.a);
}`,
    cpu(out, inp) {
      const g = inp.grain as Img, ramp = inp.ramp as Img;
      for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
        const sx = x + out.x - g.x, sy = y + out.y - g.y;
        if (sx < 0 || sy < 0 || sx >= g.w || sy >= g.h) continue;
        const i = (sy * g.w + sx) * 4, a8 = g.data[i + 3];
        if (a8 === 0) continue;
        const k = 1 / a8, l = Math.min(1, g.data[i] * k) * 0.3 + Math.min(1, g.data[i + 1] * k) * 0.59 + Math.min(1, g.data[i + 2] * k) * 0.11;
        const r = Math.floor(l * 255 + 0.5) * 4, o = (y * out.w + x) * 4, a = a8 / 255;
        out.data[o] = ramp.data[r] * a; out.data[o + 1] = ramp.data[r + 1] * a; out.data[o + 2] = ramp.data[r + 2] * a; out.data[o + 3] = a8;
      }
    },
  };
}

export const exampleGrain: EffectModule = {
  def: {
    type: 'exampleGrain',
    kind: 'filter',
    name: 'Example grain',
    category: 'Noise',
    summary: 'Film-like grain through a tint gradient.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 20, why: 'Stronger grain hides banding in smooth skies; too much looks like a bad scan.' },
      { key: 'mono', label: 'Monochromatic', kind: 'bool', default: true, why: 'Grey grain looks like film; coloured grain looks like a phone sensor at night.' },
      { key: 'seed', label: 'Seed', kind: 'number', min: 0, max: 99999, step: 1, default: 1, why: 'Picks a different but repeatable grain pattern.' },
      { key: 'tint', label: 'Tint', kind: 'gradient', default: TINT, why: 'Maps brightness through these colours, like a darkroom toner.' },
    ],
    describe: (p) => `${num(p, 'amount')}%`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ amount: num(p, 'amount', 20) / 100, seed: Math.round(num(p, 'seed', 1)), mono: bool(p, 'mono', true), tint: (p.tint as GradientDef) ?? TINT }),
    identity: (s: State) => s.amount === 0,
    reach: () => 0,
    expandsAlpha: () => false,
    aux: (s: State) => [{ name: 'ramp', kind: 'ramp', gradient: s.tint }],
    passes: (s: State) => [grainPass(s), tintPass()],
  },
};
