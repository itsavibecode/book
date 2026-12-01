// Spherise: wraps the layer around a ball (positive) or into a bowl (negative) inside a circle.
// Each output pixel at normalised distance r from the centre reads the input at rs: positive
// amounts mix towards (2 / pi) asin(r) (magnifies the middle, like a sphere's refraction),
// negative towards sin(r pi / 2) (shrinks it). Both keep the rim fixed, so the circle's edge
// joins the untouched surroundings.
import { num } from '../common';
import type { EffectEnv, EffectModule, Params } from '../types';
import { clampNum, fmt, warpPass } from './_shared';

interface State { amount: number; R: number; cx: number; cy: number }

/** Source distance for normalised distance r (0..1) at amount -1..1. */
export function spheriseRadius(r: number, amount: number): number {
  if (amount >= 0) return r + ((2 / Math.PI) * Math.asin(r) - r) * amount;
  return r + (Math.sin((r * Math.PI) / 2) - r) * -amount;
}

export const spherise: EffectModule = {
  def: {
    type: 'spherise', kind: 'filter', name: 'Spherise', category: 'Distort',
    summary: 'Bulges the layer out like a ball or sinks it in like a bowl, inside a circle.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: -100, max: 100, step: 1, unit: '%', default: 50, why: 'Positive bulges the middle towards you, negative pushes it away.' },
      { key: 'radius', label: 'Radius', kind: 'number', min: 1, max: 100, step: 1, unit: '%', default: 50, why: 'Size of the circle, as a share of the shorter document side.' },
      { key: 'centerX', label: 'Centre x', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 50, why: 'Horizontal position of the circle, as a share of the document width.' },
      { key: 'centerY', label: 'Centre y', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 50, why: 'Vertical position of the circle, as a share of the document height.' },
    ],
    describe: (p) => `${fmt(num(p, 'amount'))}%`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params, env: EffectEnv): State => ({
      amount: clampNum(p, 'amount', 50, -100, 100) / 100,
      R: Math.max(1, (clampNum(p, 'radius', 50, 1, 100) / 100) * Math.min(env.docW, env.docH)),
      cx: (clampNum(p, 'centerX', 50, 0, 100) / 100) * env.docW, cy: (clampNum(p, 'centerY', 50, 0, 100) / 100) * env.docH,
    }),
    identity: (s: State) => s.amount === 0,
    reach: () => Infinity,
    expandsAlpha: () => true,
    passes: (s: State) => [warpPass('spherised', {
      glsl: `uniform vec2 u_c;
uniform float u_R;
uniform float u_amt;
vec2 warp(vec2 q) {
  vec2 d = q - u_c;
  float r = length(d) / u_R;
  if (r >= 1.0 || r < 1e-6) return q;
  float rs = u_amt >= 0.0 ? r + (0.6366197723675814 * asin(r) - r) * u_amt : r + (sin(r * 1.5707963267948966) - r) * -u_amt;
  return u_c + d * (rs / r);
}`,
      uniforms(u) { u.v2('u_c', s.cx, s.cy); u.f('u_R', s.R); u.f('u_amt', s.amount); },
      map(qx, qy, o) {
        const dx = qx - s.cx, dy = qy - s.cy, r = Math.hypot(dx, dy) / s.R;
        if (r >= 1 || r < 1e-6) { o[0] = qx; o[1] = qy; return; }
        const k = spheriseRadius(r, s.amount) / r;
        o[0] = s.cx + dx * k; o[1] = s.cy + dy * k;
      },
    })],
  },
};
