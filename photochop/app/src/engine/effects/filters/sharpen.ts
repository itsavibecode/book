// Sharpen: pushes each pixel away from the mean of its four neighbours. Works on straight colour
// with an alpha-weighted mean, so transparent neighbours never darken an edge, and keeps alpha.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { clampNum, fmt, img, putStraight, STRAIGHT_GLSL } from './_shared';

interface State { k: number }

const NBX = [1, -1, 0, 0], NBY = [0, 0, 1, -1];

function sharpenPass(s: State): Pass {
  return {
    name: 'sharp', inputs: ['src'],
    glsl: `${STRAIGHT_GLSL}
uniform float u_k;
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  vec4 m = src(p + ivec2(1, 0)) + src(p + ivec2(-1, 0)) + src(p + ivec2(0, 1)) + src(p + ivec2(0, -1));
  vec3 sc = straight(c);
  vec3 o = clamp(sc + u_k * (sc - meanOr(m, sc)), 0.0, 1.0);
  return vec4(o * c.a, c.a);
}`,
    uniforms(u) { u.f('u_k', s.k); },
    cpu(out, inp) {
      const S = img(inp, 'src'), d = S.data, od = out.data;
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const lx = x + out.x - S.x, ly = y + out.y - S.y;
          if (lx < 0 || ly < 0 || lx >= S.w || ly >= S.h) continue;
          const i = (ly * S.w + lx) * 4, a = d[i + 3];
          if (a === 0) continue;
          let mr = 0, mg = 0, mb = 0, ma = 0;
          for (let k = 0; k < 4; k++) {
            const qx = lx + NBX[k], qy = ly + NBY[k];
            if (qx < 0 || qy < 0 || qx >= S.w || qy >= S.h) continue;
            const j = (qy * S.w + qx) * 4;
            mr += d[j]; mg += d[j + 1]; mb += d[j + 2]; ma += d[j + 3];
          }
          const sr = Math.min(1, d[i] / a), sg = Math.min(1, d[i + 1] / a), sb = Math.min(1, d[i + 2] / a);
          const br = ma > 0 ? Math.min(1, mr / ma) : sr, bg = ma > 0 ? Math.min(1, mg / ma) : sg, bb = ma > 0 ? Math.min(1, mb / ma) : sb;
          putStraight(od, o, sr + s.k * (sr - br), sg + s.k * (sg - bg), sb + s.k * (sb - bb), a);
        }
      }
    },
  };
}

export const sharpen: EffectModule = {
  def: {
    type: 'sharpen', kind: 'filter', name: 'Sharpen', category: 'Sharpen',
    summary: 'A quick crispness boost for slightly soft photos; for control use Unsharp mask.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: 0, max: 500, step: 1, unit: '%', default: 50, why: 'How strongly fine detail is exaggerated. Past about 150% edges start to look crunchy.' },
    ],
    describe: (p) => `${fmt(num(p, 'amount'))}%`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ k: clampNum(p, 'amount', 50, 0, 500) / 100 }),
    identity: (s: State) => s.k === 0,
    reach: () => 1,
    expandsAlpha: () => false,
    passes: (s: State) => [sharpenPass(s)],
  },
};
