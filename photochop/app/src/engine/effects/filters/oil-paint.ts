// Oil paint: a mode filter. Neighbours in a square window are sorted into brightness levels,
// each weighted by its alpha; the pixel takes the average colour of the busiest level, which
// flattens areas into brush-like patches while edges stay put. Bins and weights are exact
// integers on both paths (bin = (77 r + 151 g + 28 b) x levels / (256 a) on premultiplied bytes;
// ties go to the lowest level). The CPU slides the histogram along each row. Alpha is kept.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { fmt, img, intParam } from './_shared';

interface State { r: number; levels: number }

const MAX_LEVELS = 64;
const cnt = new Int32Array(MAX_LEVELS), sums = new Int32Array(MAX_LEVELS * 3);
let bins = new Int8Array(0);

/** Brightness level of a premultiplied pixel (a > 0). */
export function oilBin(r: number, g: number, b: number, a: number, levels: number): number {
  return Math.min(levels - 1, Math.floor(((77 * r + 151 * g + 28 * b) * levels) / (256 * a)));
}

function oilPass(s: State): Pass {
  return {
    name: 'oil', inputs: ['src'],
    glsl: `uniform int u_r;
uniform int u_levels;
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  int cnt[${MAX_LEVELS}];
  vec3 sums[${MAX_LEVELS}];
  for (int i = 0; i < ${MAX_LEVELS}; i++) { cnt[i] = 0; sums[i] = vec3(0.0); }
  for (int dy = -u_r; dy <= u_r; dy++) for (int dx = -u_r; dx <= u_r; dx++) {
    ivec4 v = ivec4(src(p + ivec2(dx, dy)) * 255.0 + 0.5);
    if (v.a == 0) continue;
    int bin = min(u_levels - 1, ((77 * v.r + 151 * v.g + 28 * v.b) * u_levels) / (256 * v.a));
    cnt[bin] += v.a;
    sums[bin] += vec3(v.rgb);
  }
  int best = 0;
  for (int i = 1; i < ${MAX_LEVELS}; i++) if (i < u_levels && cnt[i] > cnt[best]) best = i;
  vec3 o = clamp(sums[best] / float(cnt[best]), 0.0, 1.0);
  return vec4(o * c.a, c.a);
}`,
    uniforms(u) { u.i('u_r', s.r); u.i('u_levels', s.levels); },
    cpu(out, inp) {
      const S = img(inp, 'src'), d = S.data, od = out.data, r = s.r, L = s.levels;
      // Every input pixel's level, once (-1 = transparent, never counted).
      const n = S.w * S.h;
      if (bins.length < n) bins = new Int8Array(n);
      for (let p = 0, i = 0; p < n; p++, i += 4) bins[p] = d[i + 3] === 0 ? -1 : oilBin(d[i], d[i + 1], d[i + 2], d[i + 3], L);
      const add = (x: number, y: number, k: number): void => {
        if (x < 0 || y < 0 || x >= S.w || y >= S.h) return;
        const p = y * S.w + x, bin = bins[p];
        if (bin < 0) return;
        const i = p * 4, a = d[i + 3];
        cnt[bin] += k * a;
        sums[bin * 3] += k * d[i]; sums[bin * 3 + 1] += k * d[i + 1]; sums[bin * 3 + 2] += k * d[i + 2];
      };
      for (let y = 0; y < out.h; y++) {
        const cy = y + out.y - S.y, cx0 = out.x - S.x;
        cnt.fill(0, 0, L); sums.fill(0, 0, L * 3);
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) add(cx0 + dx, cy + dy, 1);
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const cx = cx0 + x;
          if (x > 0) for (let dy = -r; dy <= r; dy++) { add(cx - r - 1, cy + dy, -1); add(cx + r, cy + dy, 1); }
          if (cx < 0 || cy < 0 || cx >= S.w || cy >= S.h) continue;
          const a = d[(cy * S.w + cx) * 4 + 3];
          if (a === 0) continue;
          let best = 0;
          for (let i = 1; i < L; i++) if (cnt[i] > cnt[best]) best = i;
          const n = cnt[best], k = a / 255;
          od[o] = Math.min(1, sums[best * 3] / n) * k * 255;
          od[o + 1] = Math.min(1, sums[best * 3 + 1] / n) * k * 255;
          od[o + 2] = Math.min(1, sums[best * 3 + 2] / n) * k * 255;
          od[o + 3] = a;
        }
      }
    },
  };
}

export const oilPaint: EffectModule = {
  def: {
    type: 'oilPaint', kind: 'filter', name: 'Oil paint', category: 'Stylise',
    summary: 'Flattens detail into dabs of colour while keeping edges, like a quick oil sketch.',
    params: [
      { key: 'radius', label: 'Brush size', kind: 'number', min: 1, max: 10, step: 1, unit: 'px', default: 3, scalesWithSize: true, why: 'Size of each dab. Larger brushes lose more detail and look more painted.' },
      { key: 'levels', label: 'Levels', kind: 'number', min: 4, max: 64, step: 1, default: 20, why: 'How many brightness steps the paint is sorted into. Fewer levels give bolder, flatter patches.' },
    ],
    describe: (p) => `${fmt(num(p, 'radius'))} px, ${fmt(num(p, 'levels'))} levels`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ r: intParam(p, 'radius', 3, 1, 10), levels: intParam(p, 'levels', 20, 4, MAX_LEVELS) }),
    reach: (s: State) => s.r,
    expandsAlpha: () => false,
    passes: (s: State) => [oilPass(s)],
  },
};
