// Satin: soft interior shading that follows the shape, like light on folded silk. Maths: the
// content alpha blurred with sigma = size / 2 is sampled twice, `distance` px either side along
// the angle; the satin is the absolute difference of the two (inverted when Invert is on),
// limited to the layer's alpha. Satin has its own angle (Photoshop does not tie it to the light).
import { blurReach, gaussianPasses } from '../blur';
import { blendMode, bool, castOffset, color, num } from '../common';
import { STYLE_ORDER, type EffectModule, type Img, type Params, type Pass } from '../types';
import type { BlendMode, RGBA } from '../../types';
import { alphaAt, alphaBl, colourParam, modeParam, rgba01 } from './shared';

interface State { mode: BlendMode; rgba: RGBA; dx: number; dy: number; distance: number; sigma: number; invert: boolean }

function prepare(p: Params): State {
  const distance = Math.max(0, num(p, 'distance', 11)), size = Math.max(0, num(p, 'size', 14));
  const { dx, dy } = castOffset(num(p, 'angle', 19), distance);
  return { mode: blendMode(p, 'mode', 'multiply'), rgba: color(p, 'color'), dx, dy, distance, sigma: size / 2, invert: bool(p, 'invert', true) };
}

function satinPass(s: State): Pass {
  const [r, g, b, ca] = rgba01(s.rgba);
  return {
    name: 'satin', inputs: ['src', 'blurred'],
    glsl: `uniform vec2 u_off;
uniform vec4 u_rgba;
uniform int u_inv;
vec4 run(ivec2 p) {
  float a = src(p).a;
  if (a <= 0.0) return vec4(0.0);
  vec2 q = vec2(p) + 0.5;
  float v = abs(blurred_bl(q - u_off).a - blurred_bl(q + u_off).a);
  if (u_inv == 1) v = 1.0 - v;
  return vec4(u_rgba.rgb, v * a * u_rgba.a);
}`,
    uniforms(u) { u.v2('u_off', s.dx, s.dy); u.v4('u_rgba', r, g, b, ca); u.i('u_inv', s.invert ? 1 : 0); },
    cpu(out, inp) {
      const src = inp.src as Img, bl = inp.blurred as Img;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, a = alphaAt(src, gx, gy);
          if (a <= 0) continue;
          const qx = gx + 0.5, qy = gy + 0.5;
          let v = Math.abs(alphaBl(bl, qx - s.dx, qy - s.dy) - alphaBl(bl, qx + s.dx, qy + s.dy));
          if (s.invert) v = 1 - v;
          out.data[o] = s.rgba[0]; out.data[o + 1] = s.rgba[1]; out.data[o + 2] = s.rgba[2];
          out.data[o + 3] = v * a * ca * 255;
        }
      }
    },
  };
}

export const satin: EffectModule = {
  def: {
    type: 'satin',
    kind: 'style',
    name: 'Satin',
    category: 'Layer style',
    summary: 'Soft shading inside the shape that follows its contours, for a glossy or metallic finish.',
    defaultAmount: 0.5,
    params: [
      modeParam('multiply', 'Multiply darkens into a sheen; Screen with a light colour gives a highlight instead.'),
      colourParam([0, 0, 0, 255], 'Colour of the sheen. Black reads as shading, a light tint as reflected light.'),
      { key: 'angle', label: 'Angle', kind: 'angle', min: -180, max: 180, step: 1, unit: 'deg', default: 19, group: 'Structure', why: 'Direction the two shading copies are pulled apart; turn it to move the sheen across the shape.' },
      { key: 'distance', label: 'Distance', kind: 'number', min: 1, max: 250, step: 1, unit: 'px', default: 11, scalesWithSize: true, group: 'Structure', why: 'How far apart the copies sit; larger distances give wider bands of shading.' },
      { key: 'size', label: 'Size', kind: 'number', min: 0, max: 250, step: 1, unit: 'px', default: 14, scalesWithSize: true, group: 'Structure', why: 'Softness of the shading; small sizes give sharp, liquid-looking bands.' },
      { key: 'invert', label: 'Invert', kind: 'bool', default: true, group: 'Structure', why: 'Swaps shaded and clear areas: on shades the body and leaves the folds clear.' },
    ],
    describe: (p) => `${Math.round(num(p, 'distance', 11))} px, ${Math.round(num(p, 'size', 14))} px`,
  },
  impl: {
    kind: 'style',
    placement: 'over',
    order: STYLE_ORDER.satin,
    prepare,
    identity: (s: State) => s.rgba[3] === 0,
    // Draws inside only; the CPU region must hold the blurred shape both offsets read from.
    reach: (s: State) => Math.ceil(s.distance + blurReach(s.sigma) + 2),
    blend: (s: State) => s.mode,
    passes: (s: State) => [...gaussianPasses('src', 'blurred', s.sigma), satinPass(s)],
  },
};
