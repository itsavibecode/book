// Dust and scratches: a median, used only where a pixel differs from it by more than the
// threshold, so specks and hairs vanish while texture that matches its surroundings stays. The
// switch is a 4-level soft ramp just above the threshold, so float rounding can never flip a pixel
// fully on or off, and a pixel within the threshold is never touched (255 leaves the layer as is).
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { clampNum, fmt, img, intParam, smoothstep } from './_shared';
import { medianPasses, medianReach } from './median';
import { idxOf } from './unsharp-mask';

interface State { r: number; thr: number }

function replacePass(s: State): Pass {
  return {
    name: 'cleaned', inputs: ['src', 'med'],
    glsl: `uniform float u_thr;
vec4 run(ivec2 p) {
  vec4 c = src(p), m = med(p);
  vec4 d = abs(c - m) * 255.0;
  float diff = max(max(d.r, d.g), max(d.b, d.a));
  float g = u_thr > 0.0 ? smoothstep(u_thr, u_thr + 4.0, diff) : 1.0;
  return mix(c, m, g);
}`,
    uniforms(u) { u.f('u_thr', s.thr); },
    cpu(out, inp) {
      const S = img(inp, 'src'), M = img(inp, 'med'), od = out.data;
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const i = idxOf(S, x + out.x, y + out.y), j = idxOf(M, x + out.x, y + out.y);
          let diff = 0;
          for (let c = 0; c < 4; c++) {
            const a = i < 0 ? 0 : S.data[i + c], b = j < 0 ? 0 : M.data[j + c];
            diff = Math.max(diff, Math.abs(a - b));
          }
          const g = s.thr > 0 ? smoothstep(s.thr, s.thr + 4, diff) : 1;
          for (let c = 0; c < 4; c++) {
            const a = i < 0 ? 0 : S.data[i + c], b = j < 0 ? 0 : M.data[j + c];
            od[o + c] = a + (b - a) * g;
          }
        }
      }
    },
  };
}

export const dustAndScratches: EffectModule = {
  def: {
    type: 'dustAndScratches', kind: 'filter', name: 'Dust and scratches', category: 'Noise',
    summary: 'Cleans dust spots and scratches from scans while leaving matching texture alone.',
    params: [
      { key: 'radius', label: 'Radius', kind: 'number', min: 1, max: 32, step: 1, unit: 'px', default: 2, scalesWithSize: true, why: 'Make it just large enough to cover the biggest speck; larger radii soften real detail too.' },
      { key: 'threshold', label: 'Threshold', kind: 'number', min: 0, max: 255, step: 1, unit: 'levels', default: 10, why: 'Only pixels this different from their surroundings are replaced. Raise it until texture comes back but the dust stays gone.' },
    ],
    describe: (p) => `${fmt(num(p, 'radius'))} px, ${fmt(num(p, 'threshold'))}`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ r: intParam(p, 'radius', 2, 1, 32), thr: clampNum(p, 'threshold', 10, 0, 255) }),
    identity: (s: State) => s.thr >= 255,
    reach: (s: State) => medianReach(s.r),
    expandsAlpha: () => true,
    passes: (s: State) => [...medianPasses('src', 'med', s.r), replacePass(s)],
  },
};
