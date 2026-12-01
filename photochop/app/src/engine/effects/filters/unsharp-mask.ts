// Unsharp mask: adds back the difference between the picture and a Gaussian-blurred copy. The
// blur's straight colour is its alpha-weighted mean (premultiplied sum / alpha sum), so transparent
// surroundings never darken an edge. Threshold skips low-contrast detail (noise, skin texture)
// with a two-level soft ramp, so float rounding can never flip a pixel between on and off.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { smoothPasses, smoothReach } from './_smooth';
import { clampNum, fmt, img, putStraight, smoothstep, STRAIGHT_GLSL } from './_shared';

interface State { k: number; sigma: number; thr: number }

/** Shared by unsharp mask and high pass: the pixel index of (x, y) in an Img or -1. */
export function idxOf(s: { x: number; y: number; w: number; h: number }, x: number, y: number): number {
  const lx = x - s.x, ly = y - s.y;
  return lx < 0 || ly < 0 || lx >= s.w || ly >= s.h ? -1 : (ly * s.w + lx) * 4;
}

function combinePass(s: State): Pass {
  return {
    name: 'usm', inputs: ['src', 'blur'],
    glsl: `${STRAIGHT_GLSL}
uniform float u_k;
uniform float u_thr;
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  vec3 sc = straight(c);
  vec3 diff = sc - meanOr(blur(p), sc);
  float gate = u_thr > 0.0 ? smoothstep(u_thr - 1.0, u_thr + 1.0, abs(lum(diff)) * 255.0) : 1.0;
  return vec4(clamp(sc + u_k * gate * diff, 0.0, 1.0) * c.a, c.a);
}`,
    uniforms(u) { u.f('u_k', s.k); u.f('u_thr', s.thr); },
    cpu(out, inp) {
      const S = img(inp, 'src'), B = img(inp, 'blur'), d = S.data, b = B.data, od = out.data;
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const i = idxOf(S, x + out.x, y + out.y);
          if (i < 0 || d[i + 3] === 0) continue;
          const a = d[i + 3];
          const sr = Math.min(1, d[i] / a), sg = Math.min(1, d[i + 1] / a), sb = Math.min(1, d[i + 2] / a);
          const j = idxOf(B, x + out.x, y + out.y), ba = j < 0 ? 0 : b[j + 3];
          const dr = sr - (ba > 0 ? Math.min(1, b[j] / ba) : sr);
          const dg = sg - (ba > 0 ? Math.min(1, b[j + 1] / ba) : sg);
          const db = sb - (ba > 0 ? Math.min(1, b[j + 2] / ba) : sb);
          const gate = s.thr > 0 ? smoothstep(s.thr - 1, s.thr + 1, Math.abs(dr * 0.3 + dg * 0.59 + db * 0.11) * 255) : 1;
          const k = s.k * gate;
          putStraight(od, o, sr + k * dr, sg + k * dg, sb + k * db, a);
        }
      }
    },
  };
}

export const unsharpMask: EffectModule = {
  def: {
    type: 'unsharpMask', kind: 'filter', name: 'Unsharp mask', category: 'Sharpen',
    summary: 'The standard way to sharpen a photo: boosts edge contrast with full control over size and strength.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: 1, max: 500, step: 1, unit: '%', default: 100, why: 'How much extra contrast edges get. Print usually wants more than screen.' },
      {
        key: 'radius', label: 'Radius', kind: 'number', min: 0.1, max: 250, step: 0.1, unit: 'px', default: 2, scalesWithSize: true,
        why: 'Width of the halo around edges. Small radii sharpen fine texture; large radii add punch to big shapes (local contrast).',
      },
      { key: 'threshold', label: 'Threshold', kind: 'number', min: 0, max: 255, step: 1, unit: 'levels', default: 0, why: 'Leaves differences smaller than this alone, so smooth skin and sky noise are not sharpened.' },
    ],
    describe: (p) => `${fmt(num(p, 'amount'))}%, ${fmt(num(p, 'radius'))} px, ${fmt(num(p, 'threshold'))}`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({
      k: clampNum(p, 'amount', 100, 1, 500) / 100,
      sigma: clampNum(p, 'radius', 2, 0.1, 250),
      thr: clampNum(p, 'threshold', 0, 0, 255),
    }),
    reach: (s: State) => smoothReach(s.sigma),
    // Output stays inside the layer's alpha, but the reduced-resolution blur inside reads past the
    // layer's bounds; true makes the CPU compute that margin too (see the note to the foundation).
    expandsAlpha: () => true,
    passes: (s: State) => [...smoothPasses('src', 'blur', s.sigma), combinePass(s)],
  },
};
