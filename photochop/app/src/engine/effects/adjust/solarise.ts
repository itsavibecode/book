// Solarise: every channel value above the threshold is inverted, like a print briefly exposed to
// light while developing. The test is "8-bit code above the threshold" (v * 255 > t + 0.5), so
// float32 and float64 agree on every 8-bit input.
import { num } from '../common';
import type { EffectModule, Params } from '../types';

interface S { cut: number }

export const solarise: EffectModule = {
  def: {
    type: 'solarise',
    kind: 'adjust',
    name: 'Solarise',
    category: 'Colour',
    summary: 'Inverts the bright tones only, for a surreal darkroom look.',
    params: [
      { key: 'threshold', label: 'Threshold', kind: 'number', min: 0, max: 255, step: 1, default: 128, why: 'Lower it to invert more of the picture (stronger, darker result); raise it to touch only the highlights. 255 leaves the picture alone.' },
    ],
    describe: (p) => `${Math.round(num(p, 'threshold', 128))}`,
  },
  impl: {
    kind: 'adjust',
    prepare: (p: Params): S => ({ cut: (Math.round(num(p, 'threshold', 128)) + 0.5) / 255 }),
    identity: (s: S) => s.cut >= 1,
    cpu(px: Float32Array, n: number, s: S) {
      for (let i = 0; i < n * 4; i += 4) {
        for (let c = 0; c < 3; c++) if (px[i + c] > s.cut) px[i + c] = 1 - px[i + c];
      }
    },
    glsl: /* glsl */ `
uniform float $cut;
vec3 $apply(vec3 c, float a, ivec2 p) { return mix(c, 1.0 - c, vec3(greaterThan(c, vec3($cut)))); }
`,
    uniforms(s: S, u) { u.f('$cut', s.cut); },
  },
};
