// Greyscale: one grey value per pixel from a choice of weights. 'luminosity' uses the app's lum
// weights (0.3, 0.59, 0.11, as Photoshop's luminosity blend); 'rec709' the HD video weights;
// 'average' the plain mean; 'desaturate' (max + min) / 2, Photoshop's Desaturate command.
import type { EffectModule, Params } from '../types';

interface S { w: [number, number, number]; desat: boolean }

const WEIGHTS: Record<string, [number, number, number]> = {
  luminosity: [0.3, 0.59, 0.11],
  rec709: [0.2126, 0.7152, 0.0722],
  average: [1 / 3, 1 / 3, 1 / 3],
  desaturate: [0, 0, 0],
};

const LABELS: Array<[string, string]> = [
  ['luminosity', 'Luminosity'], ['rec709', 'Rec. 709'], ['average', 'Average'], ['desaturate', 'Desaturate'],
];

export const greyscale: EffectModule = {
  def: {
    type: 'greyscale',
    kind: 'adjust',
    name: 'Greyscale',
    category: 'Colour',
    summary: 'Removes all colour in one step. Use Black and white instead when you want to choose how each colour turns grey.',
    params: [
      { key: 'method', label: 'Method', kind: 'select', options: LABELS, default: 'luminosity', why: 'Luminosity matches how bright colours look to the eye; Rec. 709 matches HD video; Average and Desaturate are flatter and make blues and reds look the same.' },
    ],
    describe: (p) => LABELS.find(([k]) => k === p.method)?.[1] ?? 'Luminosity',
  },
  impl: {
    kind: 'adjust',
    prepare(p: Params): S {
      const m = typeof p.method === 'string' && p.method in WEIGHTS ? p.method : 'luminosity';
      return { w: WEIGHTS[m], desat: m === 'desaturate' };
    },
    cpu(px: Float32Array, n: number, s: S) {
      const [wr, wg, wb] = s.w;
      for (let i = 0; i < n * 4; i += 4) {
        const r = px[i], g = px[i + 1], b = px[i + 2];
        const v = s.desat ? (Math.max(r, g, b) + Math.min(r, g, b)) * 0.5 : r * wr + g * wg + b * wb;
        px[i] = v; px[i + 1] = v; px[i + 2] = v;
      }
    },
    glsl: /* glsl */ `
uniform vec3 $w;
uniform int $desat;
vec3 $apply(vec3 c, float a, ivec2 p) {
  float v = $desat == 1 ? (max(c.r, max(c.g, c.b)) + min(c.r, min(c.g, c.b))) * 0.5 : dot(c, $w);
  return vec3(v);
}
`,
    uniforms(s: S, u) { u.v3('$w', s.w[0], s.w[1], s.w[2]); u.i('$desat', s.desat ? 1 : 0); },
  },
};
