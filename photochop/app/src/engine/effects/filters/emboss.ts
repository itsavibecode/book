// Emboss: reads brightness as height and lights it from one side, giving grey relief: 0.5 plus the
// brightness difference across the pixel along the light direction. Samples are bilinear, so any
// angle and fractional heights work; the luminance is of premultiplied colour, so the layer's own
// outline embosses too. Alpha is kept.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { clampNum, DEG, fmt, img, sampleBl } from './_shared';

interface State { dx: number; dy: number; k: number }

const t4 = new Float64Array(4);

function embossPass(s: State): Pass {
  return {
    name: 'relief', inputs: ['src'],
    glsl: `uniform vec2 u_d;
uniform float u_k;
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  vec2 q = vec2(p) + 0.5;
  float hi = lum(src_bl(q - u_d).rgb), lo = lum(src_bl(q + u_d).rgb);
  float v = clamp(0.5 + u_k * (hi - lo), 0.0, 1.0);
  return vec4(vec3(v) * c.a, c.a);
}`,
    uniforms(u) { u.v2('u_d', s.dx, s.dy); u.f('u_k', s.k); },
    cpu(out, inp) {
      const S = img(inp, 'src'), d = S.data, od = out.data;
      for (let y = 0; y < out.h; y++) {
        const ly = y + out.y - S.y;
        if (ly < 0 || ly >= S.h) continue;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const lx = x + out.x - S.x;
          if (lx < 0 || lx >= S.w) continue;
          const a = d[(ly * S.w + lx) * 4 + 3];
          if (a === 0) continue;
          const qx = x + out.x + 0.5, qy = y + out.y + 0.5;
          sampleBl(S, qx - s.dx, qy - s.dy, t4);
          const hi = (t4[0] * 0.3 + t4[1] * 0.59 + t4[2] * 0.11) / 255;
          sampleBl(S, qx + s.dx, qy + s.dy, t4);
          const lo = (t4[0] * 0.3 + t4[1] * 0.59 + t4[2] * 0.11) / 255;
          const v = Math.min(1, Math.max(0, 0.5 + s.k * (hi - lo)));
          od[o] = od[o + 1] = od[o + 2] = v * a; od[o + 3] = a;
        }
      }
    },
  };
}

export const emboss: EffectModule = {
  def: {
    type: 'emboss', kind: 'filter', name: 'Emboss', category: 'Stylise',
    summary: 'Turns the layer into grey raised relief, as if stamped into metal or paper.',
    params: [
      { key: 'angle', label: 'Angle', kind: 'angle', min: -180, max: 180, step: 1, unit: '°', default: 135, why: 'Direction the light comes from. Light from the top left (135) reads as raised; from below it can look sunken.' },
      { key: 'height', label: 'Height', kind: 'number', min: 1, max: 10, step: 0.5, unit: 'px', default: 3, scalesWithSize: true, why: 'How far apart the compared pixels are: higher values give thicker, deeper-looking edges.' },
      { key: 'amount', label: 'Amount', kind: 'number', min: 1, max: 500, step: 1, unit: '%', default: 100, why: 'Contrast of the relief. Low values give a subtle stamp, high values a hard engraved look.' },
    ],
    describe: (p) => `${fmt(num(p, 'angle'))}°, ${fmt(num(p, 'height'))} px, ${fmt(num(p, 'amount'))}%`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => {
      const a = clampNum(p, 'angle', 135, -180, 180) * DEG, h = clampNum(p, 'height', 3, 1, 10) / 2;
      return { dx: Math.cos(a) * h, dy: -Math.sin(a) * h, k: clampNum(p, 'amount', 100, 1, 500) / 100 };
    },
    reach: (s: State) => Math.ceil(Math.hypot(s.dx, s.dy)) + 1,
    expandsAlpha: () => false,
    passes: (s: State) => [embossPass(s)],
  },
};
