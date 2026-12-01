// Colour balance: shifts red / cyan, green / magenta and blue / yellow separately in the shadows,
// midtones and highlights. Tonal weights follow the HSL lightness with smooth overlapping bands
// (the GIMP formulation); Preserve luminosity adds back the luminance the shift changed.
// Keys: '<range><Axis>' with range shadows | midtones | highlights and axis CyanRed |
// MagentaGreen | YellowBlue, e.g. 'shadowsCyanRed', 'highlightsYellowBlue'.
import type { EffectParamSpec } from '../../contract';
import { bool, num } from '../common';
import type { EffectModule, Params } from '../types';
import { signed } from './colour';

interface S { sh: [number, number, number]; mid: [number, number, number]; hi: [number, number, number]; keep: boolean }

export const BALANCE_RANGES = ['shadows', 'midtones', 'highlights'] as const;
export const BALANCE_AXES = ['CyanRed', 'MagentaGreen', 'YellowBlue'] as const;

/** Weights of the three tonal ranges at HSL lightness l (each 0..0.7). */
export function balanceWeights(l: number): [number, number, number] {
  const a = 0.25, b = 0.333, k = 0.7;
  const c = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  return [c((l - b) / -a + 0.5) * k, c((l - b) / a + 0.5) * c((l + b - 1) / -a + 0.5) * k, c((l + b - 1) / a + 0.5) * k];
}

function specs(range: (typeof BALANCE_RANGES)[number]): EffectParamSpec[] {
  const group = range[0].toUpperCase() + range.slice(1);
  const pairs: Record<string, [string, string]> = { CyanRed: ['Cyan', 'Red'], MagentaGreen: ['Magenta', 'Green'], YellowBlue: ['Yellow', 'Blue'] };
  return BALANCE_AXES.map((axis) => {
    const [lo, hi] = pairs[axis];
    return {
      key: range + axis, label: `${lo} to ${hi.toLowerCase()}`, kind: 'number', min: -100, max: 100, step: 1, default: 0, group,
      why: `Move towards ${hi.toLowerCase()} to cancel a ${lo.toLowerCase()} cast in the ${range} (or add warmth or mood there); towards ${lo.toLowerCase()} for the opposite.`,
    };
  });
}

const triple = (p: Params, range: string): [number, number, number] =>
  [num(p, `${range}CyanRed`) / 100, num(p, `${range}MagentaGreen`) / 100, num(p, `${range}YellowBlue`) / 100];

export const colourBalance: EffectModule = {
  def: {
    type: 'colourBalance',
    kind: 'adjust',
    name: 'Colour balance',
    category: 'Colour',
    summary: 'Removes a colour cast or adds a colour mood, separately in the shadows, midtones and highlights.',
    editor: 'colourBalance',
    params: [
      ...specs('shadows'), ...specs('midtones'), ...specs('highlights'),
      { key: 'preserveLuminosity', label: 'Preserve luminosity', kind: 'bool', default: true, why: 'Keep it on so the picture stays as bright as before and only the colour shifts.' },
    ],
    describe(p) {
      const m = triple(p, 'midtones');
      return m.map((v) => signed(Math.round(v * 100))).join(' / ');
    },
  },
  impl: {
    kind: 'adjust',
    prepare: (p: Params): S => ({ sh: triple(p, 'shadows'), mid: triple(p, 'midtones'), hi: triple(p, 'highlights'), keep: bool(p, 'preserveLuminosity', true) }),
    identity: (s: S) => [...s.sh, ...s.mid, ...s.hi].every((v) => v === 0),
    cpu(px: Float32Array, n: number, s: S) {
      const { sh, mid, hi } = s;
      const a = 0.25, b = 0.333, k = 0.7;
      for (let i = 0; i < n * 4; i += 4) {
        const r = px[i], g = px[i + 1], bl = px[i + 2];
        const l = (Math.max(r, g, bl) + Math.min(r, g, bl)) * 0.5;
        let t = (l - b) / -a + 0.5;
        const ws = (t < 0 ? 0 : t > 1 ? 1 : t) * k;
        t = (l - b) / a + 0.5;
        let u = (l + b - 1) / -a + 0.5;
        const wm = (t < 0 ? 0 : t > 1 ? 1 : t) * (u < 0 ? 0 : u > 1 ? 1 : u) * k;
        u = (l + b - 1) / a + 0.5;
        const wh = (u < 0 ? 0 : u > 1 ? 1 : u) * k;
        let r1 = r + sh[0] * ws + mid[0] * wm + hi[0] * wh;
        let g1 = g + sh[1] * ws + mid[1] * wm + hi[1] * wh;
        let b1 = bl + sh[2] * ws + mid[2] * wm + hi[2] * wh;
        if (s.keep) {
          const d = (r * 0.3 + g * 0.59 + bl * 0.11) - (r1 * 0.3 + g1 * 0.59 + b1 * 0.11);
          r1 += d; g1 += d; b1 += d;
        }
        px[i] = r1; px[i + 1] = g1; px[i + 2] = b1;
      }
    },
    glsl: /* glsl */ `
uniform vec3 $sh;
uniform vec3 $mid;
uniform vec3 $hi;
uniform int $keep;
vec3 $apply(vec3 c, float a, ivec2 p) {
  float l = (max(c.r, max(c.g, c.b)) + min(c.r, min(c.g, c.b))) * 0.5;
  float ws = clamp((l - 0.333) / -0.25 + 0.5, 0.0, 1.0) * 0.7;
  float wm = clamp((l - 0.333) / 0.25 + 0.5, 0.0, 1.0) * clamp((l + 0.333 - 1.0) / -0.25 + 0.5, 0.0, 1.0) * 0.7;
  float wh = clamp((l + 0.333 - 1.0) / 0.25 + 0.5, 0.0, 1.0) * 0.7;
  vec3 o = c + $sh * ws + $mid * wm + $hi * wh;
  if ($keep == 1) o += vec3(lum(c) - lum(o));
  return o;
}
`,
    uniforms(s: S, u) {
      u.v3('$sh', s.sh[0], s.sh[1], s.sh[2]); u.v3('$mid', s.mid[0], s.mid[1], s.mid[2]); u.v3('$hi', s.hi[0], s.hi[1], s.hi[2]);
      u.i('$keep', s.keep ? 1 : 0);
    },
  },
};
