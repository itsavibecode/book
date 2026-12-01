// Smart sharpen: unsharp-mask style detail boost with two safeguards. Halo suppression clamps the
// result to the colour range of the 3 x 3 neighbourhood (plus a small margin), so strong edges
// get crisper without the bright and dark outlines of plain sharpening. Reduce noise fades the
// boost out for tiny differences, so grain is not sharpened along with detail.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { smoothPasses, smoothReach } from './_smooth';
import { clampNum, fmt, img, putStraight, smoothstep, STRAIGHT_GLSL } from './_shared';
import { idxOf } from './unsharp-mask';

interface State { k: number; sigma: number; noise: number }

const MARGIN = 0.04;
const lo = new Float64Array(3), hi = new Float64Array(3);

function smartPass(s: State): Pass {
  return {
    name: 'smart', inputs: ['src', 'blur'],
    glsl: `${STRAIGHT_GLSL}
uniform float u_k;
uniform float u_noise;
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  vec3 sc = straight(c);
  vec3 lo = sc, hi = sc;
  for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    vec4 q = src(p + ivec2(dx, dy));
    if (q.a <= 0.0) continue;
    vec3 sq = straight(q);
    lo = min(lo, sq); hi = max(hi, sq);
  }
  vec3 diff = sc - meanOr(blur(p), sc);
  float gate = u_noise > 0.0 ? smoothstep(0.0, u_noise, abs(lum(diff))) : 1.0;
  vec3 o = clamp(sc + u_k * gate * diff, lo - ${MARGIN}, hi + ${MARGIN});
  return vec4(clamp(o, 0.0, 1.0) * c.a, c.a);
}`,
    uniforms(u) { u.f('u_k', s.k); u.f('u_noise', s.noise); },
    cpu(out, inp) {
      const S = img(inp, 'src'), B = img(inp, 'blur'), d = S.data, b = B.data, od = out.data;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, i = idxOf(S, gx, gy);
          if (i < 0 || d[i + 3] === 0) continue;
          const a = d[i + 3];
          const sr = Math.min(1, d[i] / a), sg = Math.min(1, d[i + 1] / a), sb = Math.min(1, d[i + 2] / a);
          lo[0] = hi[0] = sr; lo[1] = hi[1] = sg; lo[2] = hi[2] = sb;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const j = idxOf(S, gx + dx, gy + dy);
            if (j < 0 || d[j + 3] === 0) continue;
            const qa = d[j + 3];
            for (let c = 0; c < 3; c++) {
              const v = Math.min(1, d[j + c] / qa);
              if (v < lo[c]) lo[c] = v;
              if (v > hi[c]) hi[c] = v;
            }
          }
          const j = idxOf(B, gx, gy), ba = j < 0 ? 0 : b[j + 3];
          const dr = sr - (ba > 0 ? Math.min(1, b[j] / ba) : sr);
          const dg = sg - (ba > 0 ? Math.min(1, b[j + 1] / ba) : sg);
          const db = sb - (ba > 0 ? Math.min(1, b[j + 2] / ba) : sb);
          const gate = s.noise > 0 ? smoothstep(0, s.noise, Math.abs(dr * 0.3 + dg * 0.59 + db * 0.11)) : 1;
          const k = s.k * gate;
          const r = Math.min(hi[0] + MARGIN, Math.max(lo[0] - MARGIN, sr + k * dr));
          const g = Math.min(hi[1] + MARGIN, Math.max(lo[1] - MARGIN, sg + k * dg));
          const bl = Math.min(hi[2] + MARGIN, Math.max(lo[2] - MARGIN, sb + k * db));
          putStraight(od, o, r, g, bl, a);
        }
      }
    },
  };
}

export const smartSharpen: EffectModule = {
  def: {
    type: 'smartSharpen', kind: 'filter', name: 'Smart sharpen', category: 'Sharpen',
    summary: 'Sharpens strongly without glowing halos at edges and without sharpening the noise.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: 0, max: 500, step: 1, unit: '%', default: 150, why: 'How much detail is boosted. The halo guard lets you go higher than with Unsharp mask.' },
      {
        key: 'radius', label: 'Radius', kind: 'number', min: 0.1, max: 64, step: 0.1, unit: 'px', default: 1.5, scalesWithSize: true,
        why: 'Size of the detail being sharpened. Match it to the softness of the photo: about 1 px for slight focus blur.',
      },
      { key: 'noise', label: 'Reduce noise', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 10, why: 'Ignores tiny differences so sensor grain stays quiet while real edges sharpen.' },
    ],
    describe: (p) => `${fmt(num(p, 'amount'))}%, ${fmt(num(p, 'radius'))} px`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({
      k: clampNum(p, 'amount', 150, 0, 500) / 100,
      sigma: clampNum(p, 'radius', 1.5, 0.1, 64),
      noise: (clampNum(p, 'noise', 10, 0, 100) / 100) * 0.08,
    }),
    identity: (s: State) => s.k === 0,
    reach: (s: State) => smoothReach(s.sigma) + 1,
    // Output stays inside the layer's alpha, but the reduced-resolution blur inside reads past the
    // layer's bounds; true makes the CPU compute that margin too (see the note to the foundation).
    expandsAlpha: () => true,
    passes: (s: State) => [...smoothPasses('src', 'blur', s.sigma), smartPass(s)],
  },
};
