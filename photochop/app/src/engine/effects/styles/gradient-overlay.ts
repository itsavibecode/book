// Gradient overlay: a GradientDef (linear, radial, angle, reflected, diamond; angle, scale,
// reverse, dither) laid over the layer's shape. "Align with layer" fits the gradient to the
// bounds of the layer's visible pixels (after its effects); off, it spans the document.
import { blendMode, bool } from '../common';
import { gradientGlsl, gradientPainter, gradientUniforms } from '../gradient';
import { STYLE_ORDER, type EffectEnv, type EffectModule, type Img, type Params, type Pass } from '../types';
import type { BlendMode, GradientDef } from '../../types';
import { alphaAt, BLACK_TO_WHITE, gradientBox, gradientParam, modeParam } from './shared';

interface State { gradient: GradientDef; align: boolean; mode: BlendMode }

function overlayPass(s: State, env: EffectEnv): Pass {
  const g = s.gradient;
  const tmp = new Float64Array(4);
  // Align with layer: the stack's shared alpha bounds (env.layerBounds, usesBounds); else the document.
  const box = gradientBox(s.align, env);
  return {
    name: 'gradientOverlay', inputs: ['src'],
    glsl: `${gradientGlsl()}
uniform vec4 u_box;
vec4 run(ivec2 p) {
  float a = src(p).a;
  if (a <= 0.0) return vec4(0.0);
  vec4 c = gradColour(gradT(vec2(p) + 0.5, u_box), p);
  return vec4(c.rgb, c.a * a);
}`,
    uniforms(u) { gradientUniforms(g, u); u.v4('u_box', box.x, box.y, box.w, box.h); },
    cpu(out, inp) {
      const src = inp.src as Img;
      const paint = gradientPainter(g, box);
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, a = alphaAt(src, gx, gy);
          if (a <= 0) continue;
          paint(gx, gy, tmp);
          out.data[o] = tmp[0]; out.data[o + 1] = tmp[1]; out.data[o + 2] = tmp[2]; out.data[o + 3] = tmp[3] * a;
        }
      }
    },
  };
}

const TYPE_LABEL: Record<string, string> = { linear: 'Linear', radial: 'Radial', angle: 'Angle', reflected: 'Reflected', diamond: 'Diamond' };

export const gradientOverlay: EffectModule = {
  def: {
    type: 'gradientOverlay',
    kind: 'style',
    name: 'Gradient overlay',
    category: 'Layer style',
    summary: 'Lays a gradient over the layer: shading for buttons, colour washes, metallic text.',
    params: [
      modeParam('normal', 'Normal replaces the colour; Overlay or Soft light shade the layer and keep its detail.'),
      { key: 'gradient', label: 'Gradient', kind: 'gradient', default: BLACK_TO_WHITE, why: 'The colours, shape (linear, radial ...), angle and scale of the overlay. Dither hides banding in smooth, wide gradients.' },
      { key: 'alignWithLayer', label: 'Align with layer', kind: 'bool', default: true, why: 'On: the gradient fits the layer whatever its size. Off: it spans the canvas, so several layers share one continuous gradient.' },
    ],
    describe: (p) => {
      const g = p.gradient as GradientDef | undefined;
      return g && typeof g === 'object' ? `${TYPE_LABEL[g.type] ?? 'Linear'}, ${Math.round(Number(g.angle) || 0)} deg` : 'Linear';
    },
  },
  impl: {
    kind: 'style',
    placement: 'over',
    order: STYLE_ORDER.gradientOverlay,
    prepare: (p: Params): State => ({ gradient: gradientParam(p, 'gradient', BLACK_TO_WHITE), align: bool(p, 'alignWithLayer', true), mode: blendMode(p, 'mode', 'normal') }),
    identity: (s: State) => s.gradient.stops.length === 0 || s.gradient.stops.every((st) => st.color[3] === 0),
    reach: () => 0,
    blend: (s: State) => s.mode,
    usesBounds: (s: State) => s.align,
    passes: (s: State, env: EffectEnv) => [overlayPass(s, env)],
  },
};
