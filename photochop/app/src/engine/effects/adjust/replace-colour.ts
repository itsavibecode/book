// Replace colour: pixels near a source colour get a hue, saturation and lightness shift. The mask
// is 1 - distance / fuzziness, with the distance Euclidean in 0..255 RGB units, so Fuzziness 40
// catches colours up to 40 steps away with a soft edge.
import { color, num } from '../common';
import type { EffectModule, Params } from '../types';
import { HSL_GLSL, hex, hslToRgb, rgbToHsl, signed } from './colour';
import { lighten } from './hue-saturation';

interface S { src: [number, number, number]; fuzz: number; dh: number; ds: number; dl: number }

/** Mask weight of a pixel (0..1 floats) against the source colour (0..1), fuzziness in 0..255 units. */
export function replaceWeight(r: number, g: number, b: number, src: ArrayLike<number>, fuzz: number): number {
  const dr = (r - src[0]) * 255, dg = (g - src[1]) * 255, db = (b - src[2]) * 255;
  const w = 1 - Math.sqrt(dr * dr + dg * dg + db * db) / fuzz;
  return w < 0 ? 0 : w;
}

const hsl = new Float64Array(3);

export const replaceColour: EffectModule = {
  def: {
    type: 'replaceColour',
    kind: 'adjust',
    name: 'Replace colour',
    category: 'Colour',
    summary: 'Changes one colour wherever it appears: a red car to blue, a green wall to grey.',
    params: [
      { key: 'source', label: 'Source colour', kind: 'color', default: [255, 0, 0, 255], why: 'The colour to change; pick it from the picture for the best match.' },
      { key: 'fuzziness', label: 'Fuzziness', kind: 'number', min: 1, max: 200, step: 1, default: 40, why: 'Raise it until the whole object changes, including its shading; lower it if neighbouring colours change too.' },
      { key: 'hue', label: 'Hue', kind: 'angle', min: -180, max: 180, step: 1, unit: '°', default: 0, why: 'Turns the matched colour into a different one around the colour wheel.' },
      { key: 'saturation', label: 'Saturation', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Makes the matched colour more intense, or greyer for a muted replacement.' },
      { key: 'lightness', label: 'Lightness', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Brightens or darkens only the matched colour.' },
    ],
    describe: (p) => `${hex(color(p, 'source', [255, 0, 0, 255]))}, ${signed(num(p, 'hue'))}°, ${signed(num(p, 'saturation'))}, ${signed(num(p, 'lightness'))}`,
  },
  impl: {
    kind: 'adjust',
    prepare(p: Params): S {
      const c = color(p, 'source', [255, 0, 0, 255]);
      return {
        src: [c[0] / 255, c[1] / 255, c[2] / 255], fuzz: Math.max(1, num(p, 'fuzziness', 40)),
        dh: num(p, 'hue') / 360, ds: num(p, 'saturation') / 100, dl: num(p, 'lightness') / 100,
      };
    },
    identity: (s: S) => s.dh === 0 && s.ds === 0 && s.dl === 0,
    cpu(px: Float32Array, n: number, s: S) {
      for (let i = 0; i < n * 4; i += 4) {
        const r = px[i], g = px[i + 1], b = px[i + 2];
        const w = replaceWeight(r, g, b, s.src, s.fuzz);
        if (w <= 0) continue;
        rgbToHsl(r, g, b, hsl);
        let sat = hsl[1] * (1 + s.ds);
        sat = sat > 1 ? 1 : sat;
        hslToRgb(hsl[0] + s.dh, sat, hsl[2], px, i);
        px[i] = r + (lighten(px[i], s.dl) - r) * w;
        px[i + 1] = g + (lighten(px[i + 1], s.dl) - g) * w;
        px[i + 2] = b + (lighten(px[i + 2], s.dl) - b) * w;
      }
    },
    glsl: HSL_GLSL + /* glsl */ `
uniform vec3 $src;
uniform float $fuzz;
uniform vec3 $d;
vec3 $apply(vec3 c, float a, ivec2 p) {
  float w = max(0.0, 1.0 - length((c - $src) * 255.0) / $fuzz);
  if (w <= 0.0) return c;
  vec3 h = $rgb2hsl(c);
  vec3 o = $hsl2rgb(h.x + $d.x, min(1.0, h.y * (1.0 + $d.y)), h.z);
  o = $d.z >= 0.0 ? o + (1.0 - o) * $d.z : o * (1.0 + $d.z);
  return c + (o - c) * w;
}
`,
    uniforms(s: S, u) { u.v3('$src', s.src[0], s.src[1], s.src[2]); u.f('$fuzz', s.fuzz); u.v3('$d', s.dh, s.ds, s.dl); },
  },
};
