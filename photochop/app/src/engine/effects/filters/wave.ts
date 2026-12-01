// Wave: shifts rows sideways (horizontal) and / or columns up and down (vertical) by a periodic
// wave of the other coordinate: sine, triangle or square. The square wave is decided in exact
// integer arithmetic on the pixel row / column, so both paths tear on exactly the same lines.
import { num } from '../common';
import type { EffectModule, Params } from '../types';
import { clampNum, fmt, intParam, pick, warpPass } from './_shared';

type Kind = 'sine' | 'triangle' | 'square';
interface State { L: number; amp: number; h: boolean; v: boolean; kind: Kind }

const KIND_ID: Record<Kind, number> = { sine: 0, triangle: 1, square: 2 };

/** Wave value -1..1 at pixel index i (centre i + 0.5) for wavelength L. */
export function waveAt(i: number, L: number, kind: Kind): number {
  if (kind === 'square') return (2 * i + 1) % (2 * L) < L ? 1 : -1;
  const t = (i + 0.5) / L;
  if (kind === 'sine') return Math.sin(2 * Math.PI * (t - Math.floor(t)));
  const f = t - 0.25 - Math.floor(t - 0.25);
  return 4 * Math.abs(f - 0.5) - 1;
}

export const wave: EffectModule = {
  def: {
    type: 'wave', kind: 'filter', name: 'Wave', category: 'Distort',
    summary: 'Ripples the layer with regular waves, from gentle water to hard glitch tears.',
    params: [
      { key: 'wavelength', label: 'Wavelength', kind: 'number', min: 2, max: 1000, step: 1, unit: 'px', default: 60, scalesWithSize: true, why: 'Distance from one crest to the next. Short wavelengths look like heat shimmer, long ones like a flag.' },
      { key: 'amplitude', label: 'Amplitude', kind: 'number', min: 0, max: 200, step: 0.5, unit: 'px', default: 10, scalesWithSize: true, why: 'How far pixels are pushed at the crest. Keep it under a quarter of the wavelength to stay readable.' },
      { key: 'horizontal', label: 'Horizontal', kind: 'bool', default: true, why: 'Shifts rows left and right, so vertical lines turn wavy.' },
      { key: 'vertical', label: 'Vertical', kind: 'bool', default: false, why: 'Shifts columns up and down, so horizontal lines turn wavy. Both together give a wobbly grid.' },
      { key: 'type', label: 'Wave type', kind: 'select', default: 'sine', options: [['sine', 'Sine'], ['triangle', 'Triangle'], ['square', 'Square']], why: 'Sine is smooth like water, triangle gives zigzags, square slices the layer into offset strips.' },
    ],
    describe: (p) => `${fmt(num(p, 'amplitude'))} px every ${fmt(num(p, 'wavelength'))} px`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({
      L: intParam(p, 'wavelength', 60, 2, 1000), amp: clampNum(p, 'amplitude', 10, 0, 200),
      h: p.horizontal !== false, v: p.vertical === true, kind: pick(p, 'type', ['sine', 'triangle', 'square'] as const, 'sine'),
    }),
    identity: (s: State) => s.amp === 0 || (!s.h && !s.v),
    reach: (s: State) => Math.ceil(s.amp) + 2,
    expandsAlpha: () => true,
    passes: (s: State) => [warpPass('waved', {
      glsl: `uniform int u_L;
uniform float u_amp;
uniform int u_kind;
uniform vec2 u_on;
float wv(int i) {
  if (u_kind == 2) return (2 * i + 1) % (2 * u_L) < u_L ? 1.0 : -1.0;
  float t = (float(i) + 0.5) / float(u_L);
  if (u_kind == 0) return sin(6.283185307179586 * fract(t));
  return 4.0 * abs(fract(t - 0.25) - 0.5) - 1.0;
}
vec2 warp(vec2 q) {
  ivec2 i = ivec2(floor(q));
  return q - u_amp * u_on * vec2(wv(i.y), wv(i.x));
}`,
      uniforms(u) { u.i('u_L', s.L); u.f('u_amp', s.amp); u.i('u_kind', KIND_ID[s.kind]); u.v2('u_on', s.h ? 1 : 0, s.v ? 1 : 0); },
      map(qx, qy, o) {
        const ix = Math.floor(qx), iy = Math.floor(qy);
        o[0] = qx - (s.h ? s.amp * waveAt(iy, s.L, s.kind) : 0);
        o[1] = qy - (s.v ? s.amp * waveAt(ix, s.L, s.kind) : 0);
      },
    })],
  },
};
