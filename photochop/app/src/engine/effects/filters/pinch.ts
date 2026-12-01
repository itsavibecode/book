// Pinch: squeezes the middle of the layer inward (positive) or puffs it outward (negative) inside
// the largest circle centred on the document. Output at normalised distance r reads the input at
// r x sin(r pi / 2)^(-k) with k up to 0.6 (the whirl-and-pinch curve, kept short of the singular
// strength where the very centre would vanish). The rim stays fixed.
import { num } from '../common';
import type { EffectEnv, EffectModule, Params } from '../types';
import { clampNum, fmt, warpPass } from './_shared';

interface State { k: number; R: number; cx: number; cy: number }

const MAX_K = 0.6;

export const pinch: EffectModule = {
  def: {
    type: 'pinch', kind: 'filter', name: 'Pinch', category: 'Distort',
    summary: 'Pulls the middle of the layer inward or pushes it outward, like pressing on rubber.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: -100, max: 100, step: 1, unit: '%', default: 50, why: 'Positive squeezes the centre smaller; negative puffs it up. Small amounts slim or plump a feature.' },
    ],
    describe: (p) => `${fmt(num(p, 'amount'))}%`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params, env: EffectEnv): State => ({
      k: (clampNum(p, 'amount', 50, -100, 100) / 100) * MAX_K,
      R: Math.max(1, Math.min(env.docW, env.docH) / 2), cx: env.docW / 2, cy: env.docH / 2,
    }),
    identity: (s: State) => s.k === 0,
    reach: () => Infinity,
    expandsAlpha: () => true,
    passes: (s: State) => [warpPass('pinched', {
      glsl: `uniform vec2 u_c;
uniform float u_R;
uniform float u_k;
vec2 warp(vec2 q) {
  vec2 d = q - u_c;
  float r = length(d) / u_R;
  if (r >= 1.0 || r < 1e-4) return q;
  return u_c + d * pow(sin(r * 1.5707963267948966), -u_k);
}`,
      uniforms(u) { u.v2('u_c', s.cx, s.cy); u.f('u_R', s.R); u.f('u_k', s.k); },
      map(qx, qy, o) {
        const dx = qx - s.cx, dy = qy - s.cy, r = Math.hypot(dx, dy) / s.R;
        if (r >= 1 || r < 1e-4) { o[0] = qx; o[1] = qy; return; }
        const f = Math.sin((r * Math.PI) / 2) ** -s.k;
        o[0] = s.cx + dx * f; o[1] = s.cy + dy * f;
      },
    })],
  },
};
