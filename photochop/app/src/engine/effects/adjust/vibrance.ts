// Vibrance and saturation. Both push each channel away from (or towards) the pixel's luminance.
// Saturation scales every pixel alike; vibrance scales muted pixels most (by (1 - chroma)^2 when
// raising, (1 - chroma) when lowering), so already vivid colours do not clip.
import { num } from '../common';
import type { EffectModule, Params } from '../types';
import { signed } from './colour';

interface S { vib: number; sat: number }

/** The factor applied to (c - lum) for a pixel of the given chroma (max - min). */
export function vibranceFactor(chroma: number, vib: number, sat: number): number {
  const m = 1 - chroma;
  return (1 + sat) * (1 + (vib >= 0 ? vib * m * m : vib * m));
}

export const vibrance: EffectModule = {
  def: {
    type: 'vibrance',
    kind: 'adjust',
    name: 'Vibrance',
    category: 'Colour',
    summary: 'Makes colours richer without overdoing the ones that are already strong.',
    params: [
      { key: 'vibrance', label: 'Vibrance', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Raise it to bring dull colours to life while vivid ones stay put; lower it for a muted look that keeps a little colour.' },
      { key: 'saturation', label: 'Saturation', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Moves every colour equally: -100 is greyscale, positive values push all colours and can clip bright ones.' },
    ],
    describe: (p) => `${signed(num(p, 'vibrance'))}, ${signed(num(p, 'saturation'))}`,
  },
  impl: {
    kind: 'adjust',
    prepare: (p: Params): S => ({ vib: num(p, 'vibrance') / 100, sat: num(p, 'saturation') / 100 }),
    identity: (s: S) => s.vib === 0 && s.sat === 0,
    cpu(px: Float32Array, n: number, s: S) {
      for (let i = 0; i < n * 4; i += 4) {
        const r = px[i], g = px[i + 1], b = px[i + 2];
        const l = r * 0.3 + g * 0.59 + b * 0.11;
        const ch = Math.max(r, g, b) - Math.min(r, g, b);
        const m = 1 - ch;
        const f = (1 + s.sat) * (1 + (s.vib >= 0 ? s.vib * m * m : s.vib * m));
        px[i] = l + (r - l) * f; px[i + 1] = l + (g - l) * f; px[i + 2] = l + (b - l) * f;
      }
    },
    glsl: /* glsl */ `
uniform float $vib;
uniform float $sat;
vec3 $apply(vec3 c, float a, ivec2 p) {
  float l = lum(c);
  float m = 1.0 - (max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)));
  float f = (1.0 + $sat) * (1.0 + ($vib >= 0.0 ? $vib * m * m : $vib * m));
  return vec3(l) + (c - vec3(l)) * f;
}
`,
    uniforms(s: S, u) { u.f('$vib', s.vib); u.f('$sat', s.sat); },
  },
};
