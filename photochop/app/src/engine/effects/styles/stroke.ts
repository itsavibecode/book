// Stroke: an outline of the layer's shape, outside, inside or centred on its edge, filled with a
// colour or a gradient. The edge is the shared exact distance field (alpha at 50 percent), so the
// outline is the same width all round and anti-aliased over one pixel on both paths.
//
// Coverage per pixel (d = dist, a = content alpha, w = size, inside = alpha >= 50 percent):
//   outside  inside px: (1 - a) x band(w, d.x)   outside px: band(w, d.y)
//   inside   inside px: band(w, d.x) x a         outside px: 0
//   centre   inside px: band(w / 2, d.x)         outside px: band(w / 2, d.y)
// with band(w, d) = clamp(w + 0.5 - d, 0, 1). The (1 - a) term fills the stroke in behind soft
// content near the edge so no seam of backdrop shows between the outline and the layer.
import { blendMode, bool, color, num } from '../common';
import { gradientGlsl, gradientPainter, gradientUniforms } from '../gradient';
import { STYLE_ORDER, type EffectEnv, type EffectModule, type FieldImg, type Img, type Params, type Pass } from '../types';
import type { BlendMode, GradientDef, RGBA } from '../../types';
import {
  alphaAt, BLACK_TO_WHITE, clampNum, distAt, fillParams, gradientBox, gradientParam, modeParam, rgba01, str,
} from './shared';

const POSITIONS = ['outside', 'inside', 'centre'] as const;
type Position = typeof POSITIONS[number];

interface State { size: number; position: Position; mode: BlendMode; rgba: RGBA; gradient: GradientDef | null; align: boolean }

const POS_INDEX: Record<Position, number> = { outside: 0, inside: 1, centre: 2 };

/** Stroke coverage (0..1); exported for tests. */
export function strokeCover(position: Position, w: number, a: number, dIn: number, dOut: number): number {
  const inside = dIn > 0;
  if (position === 'outside') return inside ? (1 - a) * clampNum(w + 0.5 - dIn, 0, 1) : clampNum(w + 0.5 - dOut, 0, 1);
  if (position === 'inside') return inside ? clampNum(w + 0.5 - dIn, 0, 1) * a : 0;
  const h = w / 2;
  return clampNum(h + 0.5 - (inside ? dIn : dOut), 0, 1);
}

function strokePass(s: State, env: EffectEnv): Pass {
  const grad = s.gradient;
  const inputs = ['src', 'dist'];
  const [r, g, b, ca] = rgba01(s.rgba);
  const tmp = new Float64Array(4);
  // Align with layer: the stack's shared alpha bounds (env.layerBounds, usesBounds); else the document.
  const box = gradientBox(s.align, env);
  return {
    name: 'stroke', inputs,
    glsl: `${grad ? gradientGlsl() : ''}
uniform float u_w;
uniform int u_pos;
uniform vec4 u_rgba;
uniform vec4 u_box;
float strokeCover(float a, vec2 d) {
  bool inside = d.x > 0.0;
  if (u_pos == 0) return inside ? (1.0 - a) * clamp(u_w + 0.5 - d.x, 0.0, 1.0) : clamp(u_w + 0.5 - d.y, 0.0, 1.0);
  if (u_pos == 1) return inside ? clamp(u_w + 0.5 - d.x, 0.0, 1.0) * a : 0.0;
  return clamp(u_w * 0.5 + 0.5 - (inside ? d.x : d.y), 0.0, 1.0);
}
vec4 run(ivec2 p) {
  float cov = strokeCover(src(p).a, dist(p).xy);
  if (cov <= 0.0) return vec4(0.0);
  ${grad
    ? `vec4 c = gradColour(gradT(vec2(p) + 0.5, u_box), p);
  return vec4(c.rgb, c.a * cov);`
    : 'return vec4(u_rgba.rgb, u_rgba.a * cov);'}
}`,
    uniforms(u) {
      u.f('u_w', s.size);
      u.i('u_pos', POS_INDEX[s.position]);
      u.v4('u_rgba', r, g, b, ca);
      u.v4('u_box', box.x, box.y, box.w, box.h);
      if (grad) gradientUniforms(grad, u);
    },
    cpu(out, inp) {
      const src = inp.src as Img, dist = inp.dist as FieldImg;
      const paint = grad ? gradientPainter(grad, box) : null;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x;
          const cov = strokeCover(s.position, s.size, alphaAt(src, gx, gy), distAt(dist, gx, gy, 0), distAt(dist, gx, gy, 1));
          if (cov <= 0) continue;
          if (paint) {
            paint(gx, gy, tmp);
            out.data[o] = tmp[0]; out.data[o + 1] = tmp[1]; out.data[o + 2] = tmp[2]; out.data[o + 3] = tmp[3] * cov;
          } else {
            out.data[o] = s.rgba[0]; out.data[o + 1] = s.rgba[1]; out.data[o + 2] = s.rgba[2];
            out.data[o + 3] = ca * cov * 255;
          }
        }
      }
    },
  };
}

const POS_LABEL: Record<Position, string> = { outside: 'outside', inside: 'inside', centre: 'centre' };

export const stroke: EffectModule = {
  def: {
    type: 'stroke',
    kind: 'style',
    name: 'Stroke',
    category: 'Layer style',
    summary: 'An outline round the layer\'s shape: stickers, outlined text, separating a cut-out from its background.',
    multiple: true,
    params: [
      { key: 'size', label: 'Size', kind: 'number', min: 1, max: 250, step: 1, unit: 'px', default: 3, scalesWithSize: true, group: 'Structure', why: 'Width of the outline. Stack two strokes of different sizes and colours for a double outline.' },
      { key: 'position', label: 'Position', kind: 'select', options: [['outside', 'Outside'], ['inside', 'Inside'], ['centre', 'Centre']], default: 'outside', group: 'Structure', why: 'Outside keeps every pixel of the layer visible; Inside keeps the outline within the layer\'s edge; Centre straddles it.' },
      modeParam('normal', 'Normal paints the outline flat; other modes let the layer or backdrop show through it.'),
      ...fillParams([255, 0, 0, 255], BLACK_TO_WHITE, 'Outline colour. Pick a colour that contrasts with what sits behind the layer.'),
      { key: 'alignWithLayer', label: 'Align with layer', kind: 'bool', default: true, showWhen: { key: 'fillType', is: 'gradient' }, why: 'For a gradient outline: on fits the gradient to the layer, off spans the canvas.' },
    ],
    describe: (p) => `${Math.round(num(p, 'size', 3))} px, ${POS_LABEL[(typeof p.position === 'string' && p.position in POS_LABEL ? p.position : 'outside') as Position]}`,
  },
  impl: {
    kind: 'style',
    placement: 'over',
    order: STYLE_ORDER.stroke,
    prepare: (p: Params): State => ({
      size: Math.max(0, num(p, 'size', 3)),
      position: str(p, 'position', POSITIONS, 'outside') as Position,
      mode: blendMode(p, 'mode', 'normal'),
      rgba: color(p, 'color', [255, 0, 0, 255]),
      gradient: str(p, 'fillType', ['colour', 'gradient'], 'colour') === 'gradient' ? gradientParam(p, 'gradient', BLACK_TO_WHITE) : null,
      align: bool(p, 'alignWithLayer', true),
    }),
    identity: (s: State) => s.size <= 0 || (s.gradient ? s.gradient.stops.every((st) => st.color[3] === 0) : s.rgba[3] === 0),
    reach: (s: State) => Math.ceil(s.position === 'outside' ? s.size + 1 : s.position === 'centre' ? s.size / 2 + 1 : 0),
    usesDistance: () => true,
    blend: (s: State) => s.mode,
    usesBounds: (s: State) => !!s.gradient && s.align,
    passes: (s: State, env: EffectEnv) => [strokePass(s, env)],
  },
};
