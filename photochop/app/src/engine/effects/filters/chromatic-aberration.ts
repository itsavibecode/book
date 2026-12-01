// Chromatic aberration: red and blue sampled at opposite offsets (green stays), along one direction
// (lateral) or outward from the document centre growing towards the corners (radial), as a cheap
// lens does. Bilinear premultiplied samples; the alpha is the largest of the three, so colour
// fringes can spill just past the layer's edge.
import { num } from '../common';
import type { EffectEnv, EffectModule, Params, Pass } from '../types';
import { clampNum, DEG, fmt, img, pick, sampleBl } from './_shared';

type Mode = 'lateral' | 'radial';
interface State { amount: number; mode: Mode; dx: number; dy: number; cx: number; cy: number; inv: number }

const tr = new Float64Array(4), tg = new Float64Array(4), tb = new Float64Array(4);

function caPass(s: State): Pass {
  return {
    name: 'fringed', inputs: ['src'],
    glsl: `uniform int u_radial;
uniform vec2 u_d;
uniform vec2 u_c;
uniform float u_inv;
vec4 run(ivec2 p) {
  vec2 q = vec2(p) + 0.5;
  vec2 o = u_radial == 1 ? (q - u_c) * u_inv : u_d;
  vec4 r = src_bl(q - o), g = src_bl(q), b = src_bl(q + o);
  return vec4(r.r, g.g, b.b, max(r.a, max(g.a, b.a)));
}`,
    uniforms(u) { u.i('u_radial', s.mode === 'radial' ? 1 : 0); u.v2('u_d', s.dx, s.dy); u.v2('u_c', s.cx, s.cy); u.f('u_inv', s.inv); },
    cpu(out, inp) {
      const S = img(inp, 'src'), od = out.data, radial = s.mode === 'radial';
      for (let y = 0; y < out.h; y++) {
        const qy = y + out.y + 0.5;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const qx = x + out.x + 0.5;
          const ox = radial ? (qx - s.cx) * s.inv : s.dx, oy = radial ? (qy - s.cy) * s.inv : s.dy;
          sampleBl(S, qx - ox, qy - oy, tr); sampleBl(S, qx, qy, tg); sampleBl(S, qx + ox, qy + oy, tb);
          od[o] = tr[0]; od[o + 1] = tg[1]; od[o + 2] = tb[2]; od[o + 3] = Math.max(tr[3], tg[3], tb[3]);
        }
      }
    },
  };
}

export const chromaticAberration: EffectModule = {
  def: {
    type: 'chromaticAberration', kind: 'filter', name: 'Chromatic aberration', category: 'Stylise',
    summary: 'Splits red and blue apart at the edges, like a cheap lens or a glitchy video still.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: -30, max: 30, step: 0.5, unit: 'px', default: 4, scalesWithSize: true, why: 'How far red and blue separate (at the corners for radial). Negative swaps which side gets red.' },
      { key: 'mode', label: 'Direction', kind: 'select', default: 'lateral', options: [['lateral', 'Along an angle'], ['radial', 'From the centre']], why: 'Along an angle shifts the whole layer one way, like a glitch; from the centre grows towards the corners, like a real lens.' },
      { key: 'angle', label: 'Angle', kind: 'angle', min: -180, max: 180, step: 1, unit: '°', default: 0, showWhen: { key: 'mode', is: 'lateral' }, why: 'Direction of the split when shifting along an angle. 0 separates left and right.' },
    ],
    describe: (p) => `${fmt(num(p, 'amount'))} px, ${p.mode === 'radial' ? 'radial' : `${fmt(num(p, 'angle'))}°`}`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params, env: EffectEnv): State => {
      const amount = clampNum(p, 'amount', 4, -30, 30), a = clampNum(p, 'angle', 0, -180, 180) * DEG;
      const cx = env.docW / 2, cy = env.docH / 2;
      return { amount, mode: pick(p, 'mode', ['lateral', 'radial'] as const, 'lateral'), dx: Math.cos(a) * amount, dy: -Math.sin(a) * amount, cx, cy, inv: amount / Math.max(1, Math.hypot(cx, cy)) };
    },
    identity: (s: State) => s.amount === 0,
    reach: (s: State) => Math.ceil(Math.abs(s.amount)) + 2,
    expandsAlpha: () => true,
    passes: (s: State) => [caPass(s)],
  },
};
