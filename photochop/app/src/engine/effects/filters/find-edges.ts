// Find edges: Sobel gradient magnitude, per colour channel or on luminance, normalised so a full
// black-to-white step reads 1. Inverted (the default) gives dark lines on white, like a pencil
// sketch. Works on premultiplied values so the layer's outline counts as an edge; alpha is kept.
import type { EffectModule, Params, Pass } from '../types';
import { img, pick, putStraight } from './_shared';

type Mode = 'colour' | 'luminance';
interface State { invert: boolean; mode: Mode }

const g = new Float64Array(8);
let plane = new Float32Array(0);

function sobelPass(s: State): Pass {
  return {
    name: 'edges', inputs: ['src'],
    glsl: `uniform int u_inv;
uniform int u_lum;
vec4 v(ivec2 p) { vec4 c = src(p); return u_lum == 1 ? vec4(lum(c.rgb)) : c; }
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  vec4 tl = v(p + ivec2(-1, -1)), t = v(p + ivec2(0, -1)), tr = v(p + ivec2(1, -1));
  vec4 l = v(p + ivec2(-1, 0)), r = v(p + ivec2(1, 0));
  vec4 bl = v(p + ivec2(-1, 1)), b = v(p + ivec2(0, 1)), br = v(p + ivec2(1, 1));
  vec4 gx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
  vec4 gy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);
  vec3 m = clamp(sqrt(gx.rgb * gx.rgb + gy.rgb * gy.rgb) / 4.0, 0.0, 1.0);
  if (u_inv == 1) m = 1.0 - m;
  return vec4(m * c.a, c.a);
}`,
    uniforms(u) { u.i('u_inv', s.invert ? 1 : 0); u.i('u_lum', s.mode === 'luminance' ? 1 : 0); },
    cpu(out, inp) {
      const S = img(inp, 'src'), d = S.data, od = out.data, lumMode = s.mode === 'luminance';
      // Values on a plane padded by one pixel of zeros (transparent), so the 3 x 3 needs no checks.
      const pw = out.w + 2, ph = out.h + 2, n = pw * ph * 3;
      if (plane.length < n) plane = new Float32Array(n);
      const P = plane;
      P.fill(0, 0, n);
      for (let y = 0; y < ph; y++) {
        const ly = y + out.y - 1 - S.y;
        if (ly < 0 || ly >= S.h) continue;
        for (let x = 0; x < pw; x++) {
          const lx = x + out.x - 1 - S.x;
          if (lx < 0 || lx >= S.w) continue;
          const i = (ly * S.w + lx) * 4, k = (y * pw + x) * 3;
          if (lumMode) P[k] = P[k + 1] = P[k + 2] = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255;
          else { P[k] = d[i] / 255; P[k + 1] = d[i + 1] / 255; P[k + 2] = d[i + 2] / 255; }
        }
      }
      const row = pw * 3;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y, ly = gy - S.y;
        if (ly < 0 || ly >= S.h) continue;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, lx = gx - S.x;
          if (lx < 0 || lx >= S.w) continue;
          const a = d[(ly * S.w + lx) * 4 + 3];
          if (a === 0) continue;
          const m0 = ((y + 1) * pw + x + 1) * 3;
          for (let c = 0; c < 3; c++) {
            const k = m0 + c;
            const tl = P[k - row - 3], t = P[k - row], tr = P[k - row + 3];
            const l = P[k - 3], r = P[k + 3];
            const bl = P[k + row - 3], b = P[k + row], br = P[k + row + 3];
            const ex = tr + 2 * r + br - (tl + 2 * l + bl), ey = bl + 2 * b + br - (tl + 2 * t + tr);
            const m = Math.min(1, Math.sqrt(ex * ex + ey * ey) / 4);
            g[c] = s.invert ? 1 - m : m;
          }
          putStraight(od, o, g[0], g[1], g[2], a);
        }
      }
    },
  };
}

export const findEdges: EffectModule = {
  def: {
    type: 'findEdges', kind: 'filter', name: 'Find edges', category: 'Stylise',
    summary: 'Traces the outlines in the picture; a quick line-drawing or colouring-book look.',
    params: [
      { key: 'invert', label: 'Dark lines on white', kind: 'bool', default: true, why: 'On gives pencil lines on paper; off gives glowing lines on black, like a neon sign.' },
      {
        key: 'mode', label: 'Detect on', kind: 'select', default: 'colour', options: [['colour', 'Colour'], ['luminance', 'Brightness']],
        why: 'Colour finds edges between different hues of the same brightness and draws coloured lines; brightness gives clean grey lines.',
      },
    ],
    describe: (p) => (p.mode === 'luminance' ? 'Brightness' : 'Colour'),
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ invert: p.invert !== false, mode: pick(p, 'mode', ['colour', 'luminance'] as const, 'colour') }),
    reach: () => 1,
    expandsAlpha: () => false,
    passes: (s: State) => [sobelPass(s)],
  },
};
