// Shared maths of Outer glow and Inner glow (not an effect itself).
//
// Intensity g (0..1) per pixel:
//   softer   outer: the content alpha grown by size x spread, blurred with sigma = size x (1 - spread) / 2
//            inner: 1 - (the alpha shrunk by size x choke, blurred the same way), from the edge
//   precise  the exact distance field: g falls linearly from 1 at `spread` px to 0 at `size` px
//   centre   (inner only) 1 - g: the glow fills the middle and fades towards the edge
// Range reshapes g as g ^ (range / 50): 50 percent is linear, lower pushes the glow further out,
// higher pulls it towards the edge. Colour fill: colour with alpha g. Gradient fill: the gradient
// at t = 1 - g (its left end at the edge), its alpha times g. Outer glow is knocked out by the
// layer (1 - alpha), inner glow is limited to it (alpha).
import { blurReach } from '../blur';
import { ditherAt, gradientColours, gradientGlsl, gradientUniforms, stopColourAt } from '../gradient';
import type { FieldImg, Img, Params, Pass } from '../types';
import type { BlendMode, GradientDef, RGBA } from '../../types';
import { blendMode, color, num } from '../common';
import { alphaAt, clampNum, distAt, gradientParam, rgba01, str } from './shared';

export interface GlowState {
  inner: boolean;
  precise: boolean;
  centre: boolean;
  mode: BlendMode;
  rgba: RGBA;
  gradient: GradientDef | null;
  size: number;
  /** Spread (outer) or choke (inner) in px. */
  hard: number;
  sigma: number;
  range: number;
}

export const GLOW_COLOUR: RGBA = [255, 255, 190, 255];
export const GLOW_GRADIENT: GradientDef = {
  type: 'linear', angle: 0, scale: 1, reverse: false, dither: false,
  stops: [{ pos: 0, color: [255, 255, 190, 255] }, { pos: 1, color: [255, 255, 190, 0] }],
};

export function prepareGlow(p: Params, inner: boolean): GlowState {
  const size = Math.max(0, num(p, 'size', 5));
  const frac = Math.min(100, Math.max(0, num(p, inner ? 'choke' : 'spread', 0))) / 100;
  return {
    inner,
    precise: str(p, 'technique', ['softer', 'precise'], 'softer') === 'precise',
    centre: inner && str(p, 'source', ['edge', 'centre'], 'edge') === 'centre',
    mode: blendMode(p, 'mode', 'screen'),
    rgba: color(p, 'color', GLOW_COLOUR),
    gradient: str(p, 'fillType', ['colour', 'gradient'], 'colour') === 'gradient' ? gradientParam(p, 'gradient', GLOW_GRADIENT) : null,
    size,
    hard: size * frac,
    sigma: (size * (1 - frac)) / 2,
    range: Math.min(100, Math.max(1, num(p, 'range', 50))) / 50,
  };
}

export function glowIdentity(s: GlowState): boolean {
  return s.gradient ? s.gradient.stops.every((st) => st.color[3] === 0) : s.rgba[3] === 0;
}

/** Reach of the picture (outer) or of the CPU region the blur needs (inner). */
export function glowReach(s: GlowState): number {
  if (s.precise) return s.inner ? 1 : Math.ceil(s.size + 2);
  return Math.ceil(s.hard + blurReach(s.sigma) + 2);
}

/** Final pass: reads 'src' and 'blurred' (softer) or 'dist' (precise), plus 'ramp' for gradients. */
export function glowPass(s: GlowState): Pass {
  const grad = s.gradient;
  const sc = grad ? gradientColours(grad) : null;
  const [r, g, b, ca] = rgba01(s.rgba);
  const tmp = new Float64Array(4);
  const span = Math.max(s.size - s.hard, 1e-3);
  const intensity = s.precise
    ? s.inner
      ? 'float e = d.x > 0.0 ? clamp((u_size - (d.x - 0.5)) / u_span, 0.0, 1.0) : 1.0;'
      : 'float e = max(clamp((u_size - (d.y - 0.5)) / u_span, 0.0, 1.0), a);'
    : s.inner ? 'float e = 1.0 - blurred(p).a;' : 'float e = blurred(p).a;';
  return {
    name: s.inner ? 'innerGlow' : 'outerGlow',
    inputs: ['src', s.precise ? 'dist' : 'blurred'],
    glsl: `${grad ? gradientGlsl() : ''}
uniform float u_size;
uniform float u_span;
uniform float u_range;
uniform vec4 u_rgba;
vec4 run(ivec2 p) {
  float a = src(p).a;
  float k = ${s.inner ? 'a' : '1.0 - a'};
  if (k <= 0.0) return vec4(0.0);
  ${s.precise ? 'vec4 d = dist(p);' : ''}
  ${intensity}
  float g = clamp(${s.centre ? '1.0 - e' : 'e'}, 0.0, 1.0);
  g = g > 0.0 ? pow(g, u_range) : 0.0;
  ${grad
    ? 'vec4 c = gradColour(1.0 - g, p);\n  return vec4(c.rgb, c.a * g * k);'
    : 'return vec4(u_rgba.rgb, u_rgba.a * g * k);'}
}`,
    uniforms(u) {
      u.f('u_size', s.size); u.f('u_span', span); u.f('u_range', s.range);
      u.v4('u_rgba', r, g, b, ca);
      if (grad) gradientUniforms(grad, u);
    },
    cpu(out, inp) {
      const src = inp.src as Img, bl = inp.blurred as Img | undefined, dist = inp.dist as FieldImg | undefined;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, a = alphaAt(src, gx, gy);
          const k = s.inner ? a : 1 - a;
          if (k <= 0) continue;
          let e: number;
          if (dist) {
            if (s.inner) {
              const dIn = distAt(dist, gx, gy, 0);
              e = dIn > 0 ? clampNum((s.size - (dIn - 0.5)) / span, 0, 1) : 1;
            } else {
              e = Math.max(clampNum((s.size - (distAt(dist, gx, gy, 1) - 0.5)) / span, 0, 1), a);
            }
          } else {
            const ba = bl ? alphaAt(bl, gx, gy) : 0;
            e = s.inner ? 1 - ba : ba;
          }
          const g0 = clampNum(s.centre ? 1 - e : e, 0, 1), gv = g0 > 0 ? Math.pow(g0, s.range) : 0;
          if (sc) {
            stopColourAt(sc, 1 - gv, tmp);
            const n = grad && grad.dither ? ditherAt(gx, gy) : 0;
            out.data[o] = tmp[0] + n; out.data[o + 1] = tmp[1] + n; out.data[o + 2] = tmp[2] + n;
            out.data[o + 3] = (tmp[3] + n) * gv * k;
          } else {
            out.data[o] = s.rgba[0]; out.data[o + 1] = s.rgba[1]; out.data[o + 2] = s.rgba[2];
            out.data[o + 3] = ca * gv * k * 255;
          }
        }
      }
    },
  };
}
