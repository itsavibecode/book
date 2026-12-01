// Ripple: small crossed sine waves in both directions (rows shift by a wave of y, columns by a wave
// of x), like the surface of a pond. The amplitude is a share of the ripple size, so changing the
// size keeps the character of the ripples. Phases are reduced to one period before sin(), so GPUs
// with coarse sin() for large arguments still agree with the CPU.
import { num } from '../common';
import type { EffectModule, Params } from '../types';
import { clampNum, fmt, warpPass } from './_shared';

interface State { amp: number; size: number }

export const ripple: EffectModule = {
  def: {
    type: 'ripple', kind: 'filter', name: 'Ripple', category: 'Distort',
    summary: 'A pond-surface wobble in both directions; good for reflections in water.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: -100, max: 100, step: 1, unit: '%', default: 30, why: 'Strength of the ripples, as a share of a quarter of their size. Negative flips the direction of the wobble.' },
      { key: 'size', label: 'Ripple size', kind: 'number', min: 4, max: 200, step: 1, unit: 'px', default: 16, scalesWithSize: true, why: 'Distance between ripples. Small sizes look like rain on water, large ones like a swell.' },
    ],
    describe: (p) => `${fmt(num(p, 'amount'))}%, ${fmt(num(p, 'size'))} px`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => {
      const size = clampNum(p, 'size', 16, 4, 200);
      return { size, amp: (clampNum(p, 'amount', 30, -100, 100) / 100) * (size / 4) };
    },
    identity: (s: State) => s.amp === 0,
    reach: (s: State) => Math.ceil(Math.abs(s.amp)) + 2,
    expandsAlpha: () => true,
    passes: (s: State) => {
      const k = 1 / s.size, TAU = 2 * Math.PI;
      const sw = (v: number): number => Math.sin(TAU * (v * k - Math.floor(v * k)));
      return [warpPass('rippled', {
        glsl: `uniform float u_k;
uniform float u_amp;
vec2 warp(vec2 q) { return q + u_amp * sin(6.283185307179586 * fract(q.yx * u_k)); }`,
        uniforms(u) { u.f('u_k', k); u.f('u_amp', s.amp); },
        map(qx, qy, o) { o[0] = qx + s.amp * sw(qy); o[1] = qy + s.amp * sw(qx); },
      })];
    },
  },
};
