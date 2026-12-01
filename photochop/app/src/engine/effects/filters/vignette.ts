// Vignette: darkens (negative amount, towards the chosen colour) or lightens (positive, towards
// white) the edges of the document. The shape is an ellipse fitted to the document that roundness
// pushes towards a circle (positive) or a rounded rectangle (negative); midpoint sets where the
// fall-off starts and feather how long it takes. Applied to straight colour; alpha is kept.
import { color as colorParam, num } from '../common';
import type { EffectEnv, EffectModule, Params, Pass } from '../types';
import { clampNum, fmt, img, putStraight, smoothstep } from './_shared';

interface State { amount: number; inner: number; outer: number; ax: number; ay: number; e: number; cx: number; cy: number; target: [number, number, number] }

/** Vignette strength 0..1 at document position (qx, qy). Pure; shared by both paths' maths. */
export function vignetteMask(qx: number, qy: number, s: State): number {
  const u = Math.max(1e-6, Math.abs(qx - s.cx) / s.ax), v = Math.max(1e-6, Math.abs(qy - s.cy) / s.ay);
  const d = (u ** s.e + v ** s.e) ** (1 / s.e);
  return smoothstep(s.inner, s.outer, d);
}

function vignettePass(s: State): Pass {
  const k = Math.abs(s.amount);
  return {
    name: 'vignette', inputs: ['src'],
    glsl: `uniform vec2 u_c;
uniform vec2 u_ax;
uniform float u_e;
uniform vec2 u_band;
uniform float u_k;
uniform vec3 u_target;
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  vec2 uv = max(abs(vec2(p) + 0.5 - u_c) / u_ax, vec2(1e-6));
  float d = pow(pow(uv.x, u_e) + pow(uv.y, u_e), 1.0 / u_e);
  float m = smoothstep(u_band.x, u_band.y, d) * u_k;
  vec3 s = clamp(c.rgb / c.a, 0.0, 1.0);
  return vec4(clamp(mix(s, u_target, m), 0.0, 1.0) * c.a, c.a);
}`,
    uniforms(u) {
      u.v2('u_c', s.cx, s.cy); u.v2('u_ax', s.ax, s.ay); u.f('u_e', s.e); u.v2('u_band', s.inner, s.outer); u.f('u_k', k);
      u.v3('u_target', s.target[0], s.target[1], s.target[2]);
    },
    cpu(out, inp) {
      const S = img(inp, 'src'), d = S.data, od = out.data, [tr, tg, tb] = s.target;
      for (let y = 0; y < out.h; y++) {
        const ly = y + out.y - S.y;
        if (ly < 0 || ly >= S.h) continue;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const lx = x + out.x - S.x;
          if (lx < 0 || lx >= S.w) continue;
          const i = (ly * S.w + lx) * 4, a = d[i + 3];
          if (a === 0) continue;
          const m = vignetteMask(x + out.x + 0.5, y + out.y + 0.5, s) * k;
          const r = Math.min(1, d[i] / a), g = Math.min(1, d[i + 1] / a), b = Math.min(1, d[i + 2] / a);
          putStraight(od, o, r + (tr - r) * m, g + (tg - g) * m, b + (tb - b) * m, a);
        }
      }
    },
  };
}

export function prepareVignette(p: Params, env: EffectEnv): State {
  const amount = clampNum(p, 'amount', -50, -100, 100) / 100;
  const round = clampNum(p, 'roundness', 0, -100, 100) / 100;
  const hx = env.docW / 2, hy = env.docH / 2, rc = Math.sqrt(hx * hy);
  const t = Math.max(0, round);
  const inner = 0.3 + clampNum(p, 'midpoint', 50, 0, 100) / 100;
  const col = colorParam(p, 'color', [0, 0, 0, 255]);
  return {
    amount, inner, outer: inner + 0.05 + clampNum(p, 'feather', 50, 0, 100) / 100,
    ax: hx + (rc - hx) * t, ay: hy + (rc - hy) * t, e: 2 + Math.max(0, -round) * 6,
    cx: hx, cy: hy,
    target: amount < 0 ? [col[0] / 255, col[1] / 255, col[2] / 255] : [1, 1, 1],
  };
}

export const vignette: EffectModule = {
  def: {
    type: 'vignette', kind: 'filter', name: 'Vignette', category: 'Stylise',
    summary: 'Darkens or lightens the edges to pull the eye to the centre.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: -100, max: 100, step: 1, unit: '%', default: -50, why: 'Negative darkens the edges (the classic look); positive lightens them, for an airy, high-key feel.' },
      { key: 'midpoint', label: 'Midpoint', kind: 'number', min: 0, max: 100, step: 1, default: 50, why: 'How far from the centre the effect starts. Low values reach into the subject; high values touch only the corners.' },
      { key: 'roundness', label: 'Roundness', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Positive makes the shape a circle, negative a rounded rectangle that hugs the frame.' },
      { key: 'feather', label: 'Feather', kind: 'number', min: 0, max: 100, step: 1, default: 50, why: 'How gradual the transition is. Soft feathering is invisible; a hard edge looks like a porthole.' },
      { key: 'color', label: 'Colour', kind: 'color', default: [0, 0, 0, 255], why: 'The colour the edges darken towards. Black is natural; a deep brown or blue tints the mood. Lightening always fades to white.' },
    ],
    describe: (p) => `${fmt(num(p, 'amount'))}%`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params, env: EffectEnv): State => prepareVignette(p, env),
    identity: (s: State) => s.amount === 0,
    reach: () => 0,
    expandsAlpha: () => false,
    passes: (s: State) => [vignettePass(s)],
  },
};
