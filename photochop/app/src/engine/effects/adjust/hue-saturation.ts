// Hue, saturation and lightness: a master shift plus one shift per colour range (reds, yellows,
// greens, cyans, blues, magentas). Range weights come from hueRangeWeight (full within 15 degrees
// of the range centre, fading to zero at 45, the six always summing to 1) times a chroma ramp, so
// greys are never touched by a range. Colourise replaces every hue with one colour instead.
// Keys: 'hue', 'saturation', 'lightness' (master) and '<range>Hue', '<range>Saturation',
// '<range>Lightness' with range in RANGE_KEYS; 'colourise', 'colouriseHue', 'colouriseSaturation',
// 'colouriseLightness'.
import type { EffectParamSpec } from '../../contract';
import { bool, num } from '../common';
import type { EffectModule, Params } from '../types';
import { HSL_GLSL, hslToRgb, hueRangeWeight, RANGE_GLSL, RANGE_KEYS, RANGE_LABELS, rgbToHsl, signed } from './colour';

interface S {
  mh: number; ms: number; ml: number;
  rh: Float32Array; rs: Float32Array; rl: Float32Array;
  col: boolean; ch: number; cs: number; cl: number;
}

function triple(prefix: string, group: string, whose: string): EffectParamSpec[] {
  const k = (s: string) => (prefix ? prefix + s : s.toLowerCase());
  // Colourise replaces every hue, so the shifts do nothing while it is on.
  const showWhen = { key: 'colourise', is: false };
  return [
    { key: k('Hue'), label: 'Hue', kind: 'angle', min: -180, max: 180, step: 1, unit: '°', default: 0, group, showWhen, why: `Rotates the colour of ${whose} around the colour wheel: turn a sky teal, or fix a skin tone that leans too red.` },
    { key: k('Saturation'), label: 'Saturation', kind: 'number', min: -100, max: 100, step: 1, default: 0, group, showWhen, why: `Raise it to make ${whose} more intense; lower it to calm them down (-100 makes them grey).` },
    { key: k('Lightness'), label: 'Lightness', kind: 'number', min: -100, max: 100, step: 1, default: 0, group, showWhen, why: `Brightens ${whose} towards white or darkens them towards black, for example to deepen a blue sky.` },
  ];
}

/** Lightness step shared by both paths: towards white for positive, towards black for negative. */
export function lighten(v: number, dl: number): number {
  return dl >= 0 ? v + (1 - v) * dl : v * (1 + dl);
}

const hsl = new Float64Array(3);

export const hueSaturation: EffectModule = {
  def: {
    type: 'hueSaturation',
    kind: 'adjust',
    name: 'Hue, saturation and lightness',
    category: 'Colour',
    summary: 'Shifts, intensifies or mutes colours, overall or one colour range at a time; Colourise tints the whole picture.',
    editor: 'hueSat',
    params: [
      ...triple('', 'Master', 'every colour'),
      ...RANGE_KEYS.flatMap((r, i) => triple(r, RANGE_LABELS[i], `the ${r}`)),
      { key: 'colourise', label: 'Colourise', kind: 'bool', default: false, group: 'Colourise', why: 'Turn on to tint the whole picture one colour (like a toned print); the range sliders are then ignored.' },
      { key: 'colouriseHue', label: 'Hue', kind: 'angle', min: 0, max: 360, step: 1, unit: '°', default: 0, group: 'Colourise', showWhen: { key: 'colourise', is: true }, why: 'The tint colour: 30 for sepia browns, 200 for cool blues.' },
      { key: 'colouriseSaturation', label: 'Saturation', kind: 'number', min: 0, max: 100, step: 1, default: 25, group: 'Colourise', showWhen: { key: 'colourise', is: true }, why: 'How strong the tint is; low values give a subtle toned black and white.' },
      { key: 'colouriseLightness', label: 'Lightness', kind: 'number', min: -100, max: 100, step: 1, default: 0, group: 'Colourise', showWhen: { key: 'colourise', is: true }, why: 'Brightens or darkens the tinted picture.' },
    ],
    describe(p) {
      if (bool(p, 'colourise')) return `Colourise ${num(p, 'colouriseHue')}°, ${num(p, 'colouriseSaturation', 25)}`;
      const ranges = RANGE_KEYS.filter((r) => num(p, `${r}Hue`) || num(p, `${r}Saturation`) || num(p, `${r}Lightness`)).length;
      return `${signed(num(p, 'hue'))}°, ${signed(num(p, 'saturation'))}, ${signed(num(p, 'lightness'))}${ranges ? `, ${ranges} range${ranges > 1 ? 's' : ''}` : ''}`;
    },
  },
  impl: {
    kind: 'adjust',
    prepare(p: Params): S {
      const arr = (s: string, d: number) => Float32Array.from(RANGE_KEYS, (r) => num(p, r + s) / d);
      return {
        mh: num(p, 'hue') / 360, ms: num(p, 'saturation') / 100, ml: num(p, 'lightness') / 100,
        rh: arr('Hue', 360), rs: arr('Saturation', 100), rl: arr('Lightness', 100),
        col: bool(p, 'colourise'), ch: num(p, 'colouriseHue') / 360, cs: num(p, 'colouriseSaturation', 25) / 100, cl: num(p, 'colouriseLightness') / 100,
      };
    },
    identity: (s: S) => !s.col && s.mh === 0 && s.ms === 0 && s.ml === 0 && [...s.rh, ...s.rs, ...s.rl].every((v) => v === 0),
    cpu(px: Float32Array, n: number, s: S) {
      for (let i = 0; i < n * 4; i += 4) {
        const r = px[i], g = px[i + 1], b = px[i + 2];
        rgbToHsl(r, g, b, hsl);
        let dl: number;
        if (s.col) {
          hslToRgb(s.ch, s.cs, hsl[2], px, i);
          dl = s.cl;
        } else {
          const cw = Math.min(1, (Math.max(r, g, b) - Math.min(r, g, b)) * 10);
          const hd = hsl[0] * 360;
          let dh = s.mh, ds = s.ms;
          dl = s.ml;
          for (let k = 0; k < 6; k++) {
            const w = hueRangeWeight(hd, k) * cw;
            dh += w * s.rh[k]; ds += w * s.rs[k]; dl += w * s.rl[k];
          }
          ds = ds < -1 ? -1 : ds > 1 ? 1 : ds;
          dl = dl < -1 ? -1 : dl > 1 ? 1 : dl;
          let sat = hsl[1] * (1 + ds);
          sat = sat > 1 ? 1 : sat;
          hslToRgb(hsl[0] + dh, sat, hsl[2], px, i);
        }
        px[i] = lighten(px[i], dl); px[i + 1] = lighten(px[i + 1], dl); px[i + 2] = lighten(px[i + 2], dl);
      }
    },
    glsl: HSL_GLSL + RANGE_GLSL + /* glsl */ `
uniform float $mh;
uniform float $ms;
uniform float $ml;
uniform float $rh[6];
uniform float $rs[6];
uniform float $rl[6];
uniform int $col;
uniform vec3 $cc;
vec3 $light(vec3 o, float dl) { return dl >= 0.0 ? o + (1.0 - o) * dl : o * (1.0 + dl); }
vec3 $apply(vec3 c, float a, ivec2 p) {
  vec3 h = $rgb2hsl(c);
  if ($col == 1) return $light($hsl2rgb($cc.x, $cc.y, h.z), $cc.z);
  float cw = min(1.0, (max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b))) * 10.0);
  float hd = h.x * 360.0;
  float dh = $mh, ds = $ms, dl = $ml;
  for (int k = 0; k < 6; k++) {
    float w = $rangeW(hd, float(k) * 60.0) * cw;
    dh += w * $rh[k]; ds += w * $rs[k]; dl += w * $rl[k];
  }
  ds = clamp(ds, -1.0, 1.0);
  dl = clamp(dl, -1.0, 1.0);
  return $light($hsl2rgb(h.x + dh, min(1.0, h.y * (1.0 + ds)), h.z), dl);
}
`,
    uniforms(s: S, u) {
      u.f('$mh', s.mh); u.f('$ms', s.ms); u.f('$ml', s.ml);
      u.fv('$rh', s.rh); u.fv('$rs', s.rs); u.fv('$rl', s.rl);
      u.i('$col', s.col ? 1 : 0); u.v3('$cc', s.ch, s.cs, s.cl);
    },
  },
};
