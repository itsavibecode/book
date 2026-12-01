// Threshold: white where the luminance (0.3 r + 0.59 g + 0.11 b, the app's lum weights) is at or
// above the level, black below. The comparison sits 0.005 below the level (in 0..255 units):
// luminance of 8-bit values is a multiple of 0.01, so both paths agree even on exact ties.
import { num } from '../common';
import type { EffectModule, Params } from '../types';

interface S { level: number }

export const threshold: EffectModule = {
  def: {
    type: 'threshold',
    kind: 'adjust',
    name: 'Threshold',
    category: 'Colour',
    summary: 'Turns the picture into pure black and white, for line art, stencils or scanned text.',
    params: [
      { key: 'level', label: 'Level', kind: 'number', min: 1, max: 255, step: 1, default: 128, why: 'Raise it to turn more of the picture black (thicker lines, darker text); lower it to keep only the darkest parts black.' },
    ],
    describe: (p) => `${Math.round(num(p, 'level', 128))}`,
  },
  impl: {
    kind: 'adjust',
    prepare: (p: Params): S => ({ level: Math.round(num(p, 'level', 128)) - 0.005 }),
    cpu(px: Float32Array, n: number, s: S) {
      for (let i = 0; i < n * 4; i += 4) {
        const l = (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) * 255;
        const v = l >= s.level ? 1 : 0;
        px[i] = v; px[i + 1] = v; px[i + 2] = v;
      }
    },
    glsl: /* glsl */ `
uniform float $level;
vec3 $apply(vec3 c, float a, ivec2 p) { return vec3(lum(c) * 255.0 >= $level ? 1.0 : 0.0); }
`,
    uniforms(s: S, u) { u.f('$level', s.level); },
  },
};
