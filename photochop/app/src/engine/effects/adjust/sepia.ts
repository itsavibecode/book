// Sepia: the classic sepia-tone matrix, mixed with the original by strength.
import { num } from '../common';
import type { EffectModule, Params } from '../types';

interface S { k: number }

/** Row-major 3 x 3 sepia matrix. */
export const SEPIA = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131] as const;

export const sepia: EffectModule = {
  def: {
    type: 'sepia',
    kind: 'adjust',
    name: 'Sepia',
    category: 'Colour',
    summary: 'Warm brown old-photograph toning.',
    params: [
      { key: 'strength', label: 'Strength', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 100, why: 'Lower it to keep some of the original colour under the brown tone, for a faded rather than antique look.' },
    ],
    describe: (p) => `${num(p, 'strength', 100)}%`,
  },
  impl: {
    kind: 'adjust',
    prepare: (p: Params): S => ({ k: num(p, 'strength', 100) / 100 }),
    identity: (s: S) => s.k === 0,
    cpu(px: Float32Array, n: number, s: S) {
      const k = s.k, M = SEPIA;
      for (let i = 0; i < n * 4; i += 4) {
        const r = px[i], g = px[i + 1], b = px[i + 2];
        px[i] = r + (M[0] * r + M[1] * g + M[2] * b - r) * k;
        px[i + 1] = g + (M[3] * r + M[4] * g + M[5] * b - g) * k;
        px[i + 2] = b + (M[6] * r + M[7] * g + M[8] * b - b) * k;
      }
    },
    glsl: /* glsl */ `
uniform float $k;
vec3 $apply(vec3 c, float a, ivec2 p) {
  vec3 s = vec3(dot(c, vec3(0.393, 0.769, 0.189)), dot(c, vec3(0.349, 0.686, 0.168)), dot(c, vec3(0.272, 0.534, 0.131)));
  return c + (s - c) * $k;
}
`,
    uniforms(s: S, u) { u.f('$k', s.k); },
  },
};
