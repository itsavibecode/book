// Surface blur: edge-preserving smoothing. Each neighbour counts in proportion to how close its
// colour is to the centre's (weight 1 - difference / (2.5 x threshold), as Photoshop documents),
// so flat areas smooth out while edges stay crisp. Run as a horizontal then a vertical pass (the
// usual separable approximation of the square window). Transparent pixels stay transparent.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { clampNum, fmt, img, intParam } from './_shared';

interface State { r: number; thr: number }

let straightBuf = new Float32Array(0);

/** Weighted mean of 2r + 1 taps along one axis; weights from the straight colour difference. */
export function surfacePass(input: string, output: string, r: number, thr: number, horizontal: boolean): Pass {
  const dir = horizontal ? 'ivec2(k, 0)' : 'ivec2(0, k)';
  const inv = 1 / (2.5 * thr);
  return {
    name: output, inputs: [input],
    glsl: `uniform int u_r;
uniform float u_inv;
vec4 run(ivec2 p) {
  vec4 c = ${input}(p);
  if (c.a <= 0.0) return vec4(0.0);
  vec3 s = clamp(c.rgb / c.a, 0.0, 1.0);
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int k = -u_r; k <= u_r; k++) {
    vec4 q = ${input}(p + ${dir});
    if (q.a <= 0.0) continue;
    vec3 d = abs(clamp(q.rgb / q.a, 0.0, 1.0) - s);
    float w = max(0.0, 1.0 - max(d.r, max(d.g, d.b)) * u_inv);
    acc += q * w;
    wsum += w;
  }
  return acc / wsum;
}`,
    uniforms(u) { u.i('u_r', r); u.f('u_inv', inv); },
    cpu(out, inp) {
      const S = img(inp, input), d = S.data, od = out.data;
      const sx = horizontal ? 4 : S.w * 4;
      // Straight colour of every input pixel, once (the tap loop then only subtracts).
      const n = S.w * S.h;
      if (straightBuf.length < n * 3) straightBuf = new Float32Array(n * 3);
      const st = straightBuf;
      for (let p = 0, i = 0; p < n; p++, i += 4) {
        const a = d[i + 3];
        if (a === 0) continue;
        st[p * 3] = Math.min(1, d[i] / a); st[p * 3 + 1] = Math.min(1, d[i + 1] / a); st[p * 3 + 2] = Math.min(1, d[i + 2] / a);
      }
      const ss = horizontal ? 3 : S.w * 3;
      for (let y = 0; y < out.h; y++) {
        const ly = y + out.y - S.y;
        if (ly < 0 || ly >= S.h) continue;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const lx = x + out.x - S.x;
          if (lx < 0 || lx >= S.w) continue;
          const i = (ly * S.w + lx) * 4, a = d[i + 3];
          if (a === 0) continue;
          const ci = (ly * S.w + lx) * 3, cr = st[ci], cg = st[ci + 1], cb = st[ci + 2];
          const pos = horizontal ? lx : ly, lim = horizontal ? S.w : S.h;
          let ar = 0, ag = 0, ab = 0, aa = 0, ws = 0;
          for (let k = Math.max(-r, -pos); k <= Math.min(r, lim - 1 - pos); k++) {
            const j = i + k * sx, qa = d[j + 3];
            if (qa === 0) continue;
            const q3 = ci + k * ss;
            const dr = Math.abs(st[q3] - cr), dg = Math.abs(st[q3 + 1] - cg), db = Math.abs(st[q3 + 2] - cb);
            const w = Math.max(0, 1 - Math.max(dr, dg, db) * inv);
            ar += d[j] * w; ag += d[j + 1] * w; ab += d[j + 2] * w; aa += qa * w;
            ws += w;
          }
          od[o] = ar / ws; od[o + 1] = ag / ws; od[o + 2] = ab / ws; od[o + 3] = aa / ws;
        }
      }
    },
  };
}

export const surfaceBlur: EffectModule = {
  def: {
    type: 'surfaceBlur', kind: 'filter', name: 'Surface blur', category: 'Blur',
    summary: 'Smooths skin, skies and flat surfaces while keeping edges sharp.',
    params: [
      { key: 'radius', label: 'Radius', kind: 'number', min: 1, max: 40, step: 1, unit: 'px', default: 5, scalesWithSize: true, why: 'How far each pixel looks for similar neighbours. Larger radii smooth broader areas.' },
      { key: 'threshold', label: 'Threshold', kind: 'number', min: 2, max: 255, step: 1, unit: 'levels', default: 15, why: 'How different a neighbour may be and still be averaged in. Raise it to smooth more, lower it to protect fine edges.' },
    ],
    describe: (p) => `${fmt(num(p, 'radius'))} px, ${fmt(num(p, 'threshold'))}`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ r: intParam(p, 'radius', 5, 1, 40), thr: clampNum(p, 'threshold', 15, 2, 255) / 255 }),
    reach: (s: State) => s.r,
    expandsAlpha: () => false,
    passes: (s: State) => [surfacePass('src', 'surface_h', s.r, s.thr, true), surfacePass('surface_h', 'surface', s.r, s.thr, false)],
  },
};
