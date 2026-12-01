// Photo filter: a coloured gel in front of the lens. The colour multiplies the picture (a real
// filter only removes light), mixed in by density; Preserve luminosity then scales the result
// back to the original luminance so only the colour changes.
import { bool, color, num } from '../common';
import type { RGBA } from '../../types';
import type { EffectModule, Params } from '../types';
import { hex } from './colour';

interface S { f: [number, number, number]; d: number; keep: boolean }

export const PHOTO_FILTERS: Record<string, RGBA> = {
  warming85: [236, 138, 0, 255],
  cooling80: [0, 109, 204, 255],
  sunset: [255, 90, 20, 255],
  underwater: [0, 180, 200, 255],
  sepia: [172, 122, 51, 255],
};

const OPTIONS: Array<[string, string]> = [
  ['warming85', 'Warming (85)'], ['cooling80', 'Cooling (80)'], ['sunset', 'Sunset'], ['underwater', 'Underwater'], ['sepia', 'Sepia'], ['custom', 'Custom colour'],
];

export const photoFilter: EffectModule = {
  def: {
    type: 'photoFilter',
    kind: 'adjust',
    name: 'Photo filter',
    category: 'Colour',
    summary: 'Warms or cools the whole picture like a coloured filter on the lens.',
    params: [
      { key: 'filter', label: 'Filter', kind: 'select', options: OPTIONS, default: 'warming85', why: 'Warming fixes a blue daylight or shade cast; Cooling fixes orange indoor light; the others are moods. Custom uses the colour below.' },
      { key: 'colour', label: 'Colour', kind: 'color', default: [236, 138, 0, 255], showWhen: { key: 'filter', is: 'custom' }, why: 'Only used with Custom colour: pick the tint you want to wash over the picture.' },
      { key: 'density', label: 'Density', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 25, why: 'How strong the filter is: a little corrects a cast, a lot makes an obvious colour mood.' },
      { key: 'preserveLuminosity', label: 'Preserve luminosity', kind: 'bool', default: true, why: 'Keep it on so the filter only changes colour; turn it off to let the filter darken the picture as a real gel would.' },
    ],
    describe(p) {
      const f = typeof p.filter === 'string' ? p.filter : 'warming85';
      const name = f === 'custom' ? hex(color(p, 'colour')) : OPTIONS.find(([k]) => k === f)?.[1] ?? '';
      return `${name}, ${num(p, 'density', 25)}%`;
    },
  },
  impl: {
    kind: 'adjust',
    prepare(p: Params): S {
      const key = typeof p.filter === 'string' ? p.filter : 'warming85';
      const c = key === 'custom' ? color(p, 'colour', [236, 138, 0, 255]) : PHOTO_FILTERS[key] ?? PHOTO_FILTERS.warming85;
      return { f: [c[0] / 255, c[1] / 255, c[2] / 255], d: num(p, 'density', 25) / 100, keep: bool(p, 'preserveLuminosity', true) };
    },
    identity: (s: S) => s.d === 0,
    cpu(px: Float32Array, n: number, s: S) {
      const [fr, fg, fb] = s.f, d = s.d;
      for (let i = 0; i < n * 4; i += 4) {
        const r = px[i], g = px[i + 1], b = px[i + 2];
        let r1 = r + (r * fr - r) * d, g1 = g + (g * fg - g) * d, b1 = b + (b * fb - b) * d;
        if (s.keep) {
          const l1 = r1 * 0.3 + g1 * 0.59 + b1 * 0.11;
          if (l1 > 0) {
            const k = (r * 0.3 + g * 0.59 + b * 0.11) / l1;
            r1 *= k; g1 *= k; b1 *= k;
          }
        }
        px[i] = r1; px[i + 1] = g1; px[i + 2] = b1;
      }
    },
    glsl: /* glsl */ `
uniform vec3 $f;
uniform float $d;
uniform int $keep;
vec3 $apply(vec3 c, float a, ivec2 p) {
  vec3 o = c + (c * $f - c) * $d;
  if ($keep == 1) {
    float l1 = lum(o);
    if (l1 > 0.0) o *= lum(c) / l1;
  }
  return o;
}
`,
    uniforms(s: S, u) { u.v3('$f', s.f[0], s.f[1], s.f[2]); u.f('$d', s.d); u.i('$keep', s.keep ? 1 : 0); },
  },
};
