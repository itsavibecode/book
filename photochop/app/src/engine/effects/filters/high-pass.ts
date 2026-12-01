// High pass: keeps only detail finer than the radius, on a mid-grey base (0.5 + picture - blur).
// Used under an overlay or soft light blend to sharpen, or inverted to soften skin. Alpha is kept;
// the blur's straight colour is its alpha-weighted mean, so layer edges do not pick up dark rims.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { smoothPasses, smoothReach } from './_smooth';
import { clampNum, fmt, img, putStraight, STRAIGHT_GLSL } from './_shared';
import { idxOf } from './unsharp-mask';

interface State { sigma: number }

function highPass(): Pass {
  return {
    name: 'high', inputs: ['src', 'blur'],
    glsl: `${STRAIGHT_GLSL}
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  vec3 sc = straight(c);
  return vec4(clamp(sc - meanOr(blur(p), sc) + 0.5, 0.0, 1.0) * c.a, c.a);
}`,
    cpu(out, inp) {
      const S = img(inp, 'src'), B = img(inp, 'blur'), d = S.data, b = B.data, od = out.data;
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const i = idxOf(S, x + out.x, y + out.y);
          if (i < 0 || d[i + 3] === 0) continue;
          const a = d[i + 3];
          const sr = Math.min(1, d[i] / a), sg = Math.min(1, d[i + 1] / a), sb = Math.min(1, d[i + 2] / a);
          const j = idxOf(B, x + out.x, y + out.y), ba = j < 0 ? 0 : b[j + 3];
          const br = ba > 0 ? Math.min(1, b[j] / ba) : sr, bg = ba > 0 ? Math.min(1, b[j + 1] / ba) : sg, bb = ba > 0 ? Math.min(1, b[j + 2] / ba) : sb;
          putStraight(od, o, sr - br + 0.5, sg - bg + 0.5, sb - bb + 0.5, a);
        }
      }
    },
  };
}

export const highPassFilter: EffectModule = {
  def: {
    type: 'highPass', kind: 'filter', name: 'High pass', category: 'Sharpen',
    summary: 'Keeps only edges and fine detail on grey; blend it in Overlay or Soft light to sharpen without touching colour.',
    params: [
      {
        key: 'radius', label: 'Radius', kind: 'number', min: 0.1, max: 250, step: 0.1, unit: 'px', default: 10, scalesWithSize: true,
        why: 'Detail smaller than this survives. A few pixels keeps fine texture; tens of pixels keeps whole shapes for local contrast.',
      },
    ],
    describe: (p) => `${fmt(num(p, 'radius'))} px`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ sigma: clampNum(p, 'radius', 10, 0.1, 250) }),
    reach: (s: State) => smoothReach(s.sigma),
    // Output stays inside the layer's alpha, but the reduced-resolution blur inside reads past the
    // layer's bounds; true makes the CPU compute that margin too (see the note to the foundation).
    expandsAlpha: () => true,
    passes: (s: State) => [...smoothPasses('src', 'blur', s.sigma), highPass()],
  },
};
