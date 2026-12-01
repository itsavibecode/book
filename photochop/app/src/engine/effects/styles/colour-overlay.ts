// Colour overlay: the layer's shape filled with one colour, blended onto the layer. Coverage is
// the content's own alpha, so soft edges and holes stay as they are.
import { blendMode, color } from '../common';
import { STYLE_ORDER, type EffectModule, type Img, type Params, type Pass } from '../types';
import type { BlendMode, RGBA } from '../../types';
import { alphaAt, colourParam, modeParam, put, rgba01 } from './shared';

interface State { rgba: RGBA; mode: BlendMode }

function overlayPass(s: State): Pass {
  const [r, g, b, a] = rgba01(s.rgba);
  return {
    name: 'colourOverlay', inputs: ['src'],
    glsl: `uniform vec4 u_rgba;
vec4 run(ivec2 p) { return vec4(u_rgba.rgb, src(p).a * u_rgba.a); }`,
    uniforms(u) { u.v4('u_rgba', r, g, b, a); },
    cpu(out, inp) {
      const src = inp.src as Img;
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          put(out, o, s.rgba[0], s.rgba[1], s.rgba[2], alphaAt(src, x + out.x, y + out.y) * a);
        }
      }
    },
  };
}

export const colourOverlay: EffectModule = {
  def: {
    type: 'colourOverlay',
    kind: 'style',
    name: 'Colour overlay',
    category: 'Layer style',
    summary: 'Recolours the whole layer with one colour while keeping its shape.',
    params: [
      modeParam('normal', 'Normal paints the colour flat; Colour or Multiply tint the layer and keep its detail.'),
      colourParam([255, 0, 0, 255], 'The colour laid over the layer. Lower the opacity to let the original show through.'),
    ],
    describe: (p) => {
      const c = Array.isArray(p.color) ? (p.color as number[]) : [255, 0, 0, 255];
      return `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    },
  },
  impl: {
    kind: 'style',
    placement: 'over',
    order: STYLE_ORDER.colourOverlay,
    prepare: (p: Params): State => ({ rgba: color(p, 'color', [255, 0, 0, 255]), mode: blendMode(p, 'mode', 'normal') }),
    identity: (s: State) => s.rgba[3] === 0,
    reach: () => 0,
    blend: (s: State) => s.mode,
    passes: (s: State) => [overlayPass(s)],
  },
};
