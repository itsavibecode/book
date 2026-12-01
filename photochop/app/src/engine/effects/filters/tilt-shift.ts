// Tilt-shift: a sharp band across the picture with blur growing away from it, the miniature look.
// Two Gaussian blurs (half and full strength) are blended by the distance from the focus line:
// sharp inside the band, half blur through the first half of the feather, full blur beyond.
import { num } from '../common';
import { blurReach, gaussianPasses } from '../blur';
import type { EffectEnv, EffectModule, Params, Pass } from '../types';
import { clampNum, DEG, fmt, img, smoothstep } from './_shared';

interface State { px: number; py: number; nx: number; ny: number; half: number; feather: number; blur: number }

function mixPass(s: State): Pass {
  return {
    name: 'tilted', inputs: ['src', 'soft', 'blurred'],
    glsl: `uniform vec2 u_p0;
uniform vec2 u_n;
uniform float u_half;
uniform float u_feather;
vec4 run(ivec2 p) {
  float d = abs(dot(vec2(p) + 0.5 - u_p0, u_n));
  float t = smoothstep(0.0, 1.0, clamp((d - u_half) / u_feather, 0.0, 1.0));
  vec4 a = src(p), b = soft(p), c = blurred(p);
  return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, t * 2.0 - 1.0);
}`,
    uniforms(u) { u.v2('u_p0', s.px, s.py); u.v2('u_n', s.nx, s.ny); u.f('u_half', s.half); u.f('u_feather', s.feather); },
    cpu(out, inp) {
      const A = img(inp, 'src'), B = img(inp, 'soft'), C = img(inp, 'blurred'), od = out.data;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x;
          const d = Math.abs((gx + 0.5 - s.px) * s.nx + (gy + 0.5 - s.py) * s.ny);
          const t = smoothstep(0, 1, Math.min(1, Math.max(0, (d - s.half) / s.feather)));
          const ia = idx(A, gx, gy), ib = idx(B, gx, gy), ic = idx(C, gx, gy);
          for (let c = 0; c < 4; c++) {
            const va = ia < 0 ? 0 : A.data[ia + c], vb = ib < 0 ? 0 : B.data[ib + c], vc = ic < 0 ? 0 : C.data[ic + c];
            od[o + c] = t < 0.5 ? va + (vb - va) * t * 2 : vb + (vc - vb) * (t * 2 - 1);
          }
        }
      }
    },
  };
}

function idx(s: { x: number; y: number; w: number; h: number }, x: number, y: number): number {
  const lx = x - s.x, ly = y - s.y;
  return lx < 0 || ly < 0 || lx >= s.w || ly >= s.h ? -1 : (ly * s.w + lx) * 4;
}

export const tiltShift: EffectModule = {
  def: {
    type: 'tiltShift', kind: 'filter', name: 'Tilt-shift', category: 'Blur',
    summary: 'Keeps one band sharp and blurs away from it, so real scenes look like tiny models.',
    params: [
      { key: 'position', label: 'Focus position', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 50, why: 'Where the sharp band crosses the picture, from the top (0) to the bottom (100). Put it on your subject.' },
      { key: 'angle', label: 'Focus angle', kind: 'angle', min: -90, max: 90, step: 1, unit: '°', default: 0, why: 'Tilts the sharp band to follow a road, a shoreline or a table edge.' },
      { key: 'width', label: 'Focus width', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 20, why: 'How tall the sharp band is, as a share of the document height. Narrow bands exaggerate the miniature effect.' },
      { key: 'blur', label: 'Blur', kind: 'number', min: 0, max: 100, step: 0.5, unit: 'px', default: 12, scalesWithSize: true, why: 'Strength of the blur at the far edges. More blur reads as a smaller model.' },
      { key: 'feather', label: 'Feather', kind: 'number', min: 1, max: 100, step: 1, unit: '%', default: 30, why: 'How gradually the blur builds up outside the band. Low values give an abrupt edge.' },
    ],
    describe: (p) => `${fmt(num(p, 'blur'))} px at ${fmt(num(p, 'position'))}%`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params, env: EffectEnv): State => {
      const a = clampNum(p, 'angle', 0, -90, 90) * DEG;
      return {
        px: env.docW / 2, py: (clampNum(p, 'position', 50, 0, 100) / 100) * env.docH,
        nx: Math.sin(a), ny: Math.cos(a),
        half: (clampNum(p, 'width', 20, 0, 100) / 200) * env.docH,
        feather: Math.max(1, (clampNum(p, 'feather', 30, 1, 100) / 100) * env.docH),
        blur: clampNum(p, 'blur', 12, 0, 100),
      };
    },
    identity: (s: State) => s.blur <= 0.05,
    reach: (s: State) => blurReach(s.blur),
    expandsAlpha: () => true,
    passes: (s: State) => [...gaussianPasses('src', 'soft', s.blur / 2), ...gaussianPasses('src', 'blurred', s.blur), mixPass(s)],
  },
};
