// Black and white with a six-colour mixer (Photoshop's model). Each pixel splits into a grey part
// (min), a secondary colour (mid - min: yellow, cyan or magenta) and a primary (max - mid: red,
// green or blue); grey = min + (mid - min) * secondary weight + (max - mid) * primary weight.
// Pure red with Reds at 40% becomes 40% grey; greys never change. Optional tint: the grey becomes
// the lightness of an HSL colour with the tint's hue and saturation, mixed in by strength.
// Keys: 'reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas' (percent), 'tint', 'tintColour',
// 'tintStrength'.
import type { EffectParamSpec } from '../../contract';
import { bool, color, num } from '../common';
import type { EffectModule, Params } from '../types';
import { colourHs, HSL_GLSL, hex, hslToRgb, RANGE_KEYS, RANGE_LABELS } from './colour';

interface S { w: Float32Array; tint: boolean; th: number; ts: number; tk: number }

export const BW_DEFAULTS = [40, 60, 40, 60, 20, 80] as const;

/** Grey value for one pixel; w = weights for reds, yellows, greens, cyans, blues, magentas (fractions). */
export function blackWhiteGrey(r: number, g: number, b: number, w: ArrayLike<number>): number {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), md = r + g + b - mx - mn;
  let wp: number, ws: number;
  if (r >= g && r >= b) { wp = w[0]; ws = g >= b ? w[1] : w[5]; }
  else if (g >= b) { wp = w[2]; ws = r >= b ? w[1] : w[3]; }
  else { wp = w[4]; ws = r >= g ? w[5] : w[3]; }
  return mn + (md - mn) * ws + (mx - md) * wp;
}

const rgb = new Float64Array(3);

export const blackWhite: EffectModule = {
  def: {
    type: 'blackWhite',
    kind: 'adjust',
    name: 'Black and white',
    category: 'Colour',
    summary: 'Converts to black and white while you decide how bright each original colour becomes.',
    editor: 'blackWhite',
    params: [
      ...RANGE_KEYS.map((k, i): EffectParamSpec => ({
        key: k, label: RANGE_LABELS[i], kind: 'number', min: -200, max: 300, step: 1, unit: '%', default: BW_DEFAULTS[i], group: 'Mixer',
        why: `Raise it to make things that were ${k.slice(0, -1)} lighter in the black and white result, lower it to make them darker${k === 'blues' ? ' (low values darken a sky dramatically)' : k === 'reds' ? ' (high values smooth skin)' : ''}.`,
      })),
      { key: 'tint', label: 'Tint', kind: 'bool', default: false, group: 'Tint', why: 'Turn on to tone the result, like a sepia or selenium print.' },
      { key: 'tintColour', label: 'Tint colour', kind: 'color', default: [225, 211, 179, 255], group: 'Tint', showWhen: { key: 'tint', is: true }, why: 'Only its hue and saturation are used; the brightness comes from the black and white result.' },
      { key: 'tintStrength', label: 'Tint strength', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 100, group: 'Tint', showWhen: { key: 'tint', is: true }, why: 'Lower it for a gentler tone that sits between neutral grey and the full tint.' },
    ],
    describe: (p) => (bool(p, 'tint') ? `Tinted ${hex(color(p, 'tintColour', [225, 211, 179, 255]))}` : RANGE_KEYS.map((k, i) => num(p, k, BW_DEFAULTS[i])).join(' / ')),
  },
  impl: {
    kind: 'adjust',
    prepare(p: Params): S {
      const t = colourHs(color(p, 'tintColour', [225, 211, 179, 255]));
      return {
        w: Float32Array.from(RANGE_KEYS, (k, i) => num(p, k, BW_DEFAULTS[i]) / 100),
        tint: bool(p, 'tint'), th: t.h, ts: t.s, tk: num(p, 'tintStrength', 100) / 100,
      };
    },
    cpu(px: Float32Array, n: number, s: S) {
      for (let i = 0; i < n * 4; i += 4) {
        const v = blackWhiteGrey(px[i], px[i + 1], px[i + 2], s.w);
        if (s.tint && s.tk > 0) {
          hslToRgb(s.th, s.ts, v < 0 ? 0 : v > 1 ? 1 : v, rgb);
          px[i] = v + (rgb[0] - v) * s.tk; px[i + 1] = v + (rgb[1] - v) * s.tk; px[i + 2] = v + (rgb[2] - v) * s.tk;
        } else {
          px[i] = v; px[i + 1] = v; px[i + 2] = v;
        }
      }
    },
    glsl: HSL_GLSL + /* glsl */ `
uniform float $w[6];
uniform int $tint;
uniform vec3 $t;
vec3 $apply(vec3 c, float a, ivec2 p) {
  float r = c.r, g = c.g, b = c.b;
  float mx = max(r, max(g, b)), mn = min(r, min(g, b)), md = r + g + b - mx - mn;
  float wp, ws;
  if (r >= g && r >= b) { wp = $w[0]; ws = g >= b ? $w[1] : $w[5]; }
  else if (g >= b) { wp = $w[2]; ws = r >= b ? $w[1] : $w[3]; }
  else { wp = $w[4]; ws = r >= g ? $w[5] : $w[3]; }
  float v = mn + (md - mn) * ws + (mx - md) * wp;
  if ($tint == 1 && $t.z > 0.0) return vec3(v) + ($hsl2rgb($t.x, $t.y, clamp(v, 0.0, 1.0)) - vec3(v)) * $t.z;
  return vec3(v);
}
`,
    uniforms(s: S, u) { u.fv('$w', s.w); u.i('$tint', s.tint ? 1 : 0); u.v3('$t', s.th, s.ts, s.tk); },
  },
};
