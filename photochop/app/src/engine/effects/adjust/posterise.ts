// Posterise: each channel snapped to `levels` evenly spaced values. Step edges carry a 1e-4
// margin so an 8-bit value that lands exactly on an edge rounds the same way in float32 (GL) and
// float64 (CPU); real 8-bit values are at least 1/255 from an edge otherwise.
import { num } from '../common';
import type { EffectModule, Params } from '../types';

interface S { levels: number }

export function posteriseValue(v: number, levels: number): number {
  const k = Math.min(levels - 1, Math.floor(v * levels + 1e-4));
  return k / (levels - 1);
}

export const posterise: EffectModule = {
  def: {
    type: 'posterise',
    kind: 'adjust',
    name: 'Posterise',
    category: 'Colour',
    summary: 'Reduces each colour channel to a few flat bands, for a screen-print or poster look.',
    params: [
      { key: 'levels', label: 'Levels', kind: 'number', min: 2, max: 255, step: 1, default: 4, why: 'Fewer levels give bolder, flatter bands; more keep detail and only hint at the effect.' },
    ],
    describe: (p) => `${Math.round(num(p, 'levels', 4))} levels`,
  },
  impl: {
    kind: 'adjust',
    prepare: (p: Params): S => ({ levels: Math.max(2, Math.min(255, Math.round(num(p, 'levels', 4)))) }),
    cpu(px: Float32Array, n: number, s: S) {
      const L = s.levels, d = L - 1;
      for (let i = 0; i < n * 4; i += 4) {
        for (let c = 0; c < 3; c++) {
          const k = Math.floor(px[i + c] * L + 1e-4);
          px[i + c] = (k > d ? d : k) / d;
        }
      }
    },
    glsl: /* glsl */ `
uniform float $levels;
vec3 $apply(vec3 c, float a, ivec2 p) {
  vec3 k = min(vec3($levels - 1.0), floor(c * $levels + 1e-4));
  return k / ($levels - 1.0);
}
`,
    uniforms(s: S, u) { u.f('$levels', s.levels); },
  },
};
