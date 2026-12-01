// Inner shadow: the shadow the layer's edge casts onto the layer itself, as if it were cut out of
// the surface. Maths (mirrors drop shadow): the content alpha, shrunk by size x choke (exact,
// from the distance field), is blurred with sigma = size x (1 - choke) / 2; the shadow is what
// that blurred shape does NOT cover once moved `distance` px away from the light, limited to the
// layer's own alpha. Everything outside the document counts as transparent on both paths.
import { blurReach, gaussianPasses } from '../blur';
import { blendMode, castOffset, color, lightAngle, num } from '../common';
import { STYLE_ORDER, type EffectEnv, type EffectModule, type Img, type Params, type Pass } from '../types';
import type { BlendMode, RGBA } from '../../types';
import { alphaAt, alphaBl, alphaPass, colourParam, lightParams, modeParam, rgba01 } from './shared';

interface State { mode: BlendMode; rgba: RGBA; dx: number; dy: number; choke: number; sigma: number; distance: number }

function prepare(p: Params, env: EffectEnv): State {
  const size = Math.max(0, num(p, 'size', 5)), choke = Math.min(100, Math.max(0, num(p, 'choke', 0))) / 100;
  const distance = Math.max(0, num(p, 'distance', 5));
  const { dx, dy } = castOffset(lightAngle(p, env), distance);
  return { mode: blendMode(p, 'mode', 'multiply'), rgba: color(p, 'color'), dx, dy, distance, choke: size * choke, sigma: (size * (1 - choke)) / 2 };
}

function shadowPass(s: State): Pass {
  const [r, g, b, ca] = rgba01(s.rgba);
  return {
    name: 'innerShadow', inputs: ['src', 'blurred'],
    glsl: `uniform vec2 u_off;
uniform vec4 u_rgba;
vec4 run(ivec2 p) {
  float a = src(p).a;
  if (a <= 0.0) return vec4(0.0);
  float lit = blurred_bl(vec2(p) + 0.5 - u_off).a;
  return vec4(u_rgba.rgb, (1.0 - lit) * a * u_rgba.a);
}`,
    uniforms(u) { u.v2('u_off', s.dx, s.dy); u.v4('u_rgba', r, g, b, ca); },
    cpu(out, inp) {
      const src = inp.src as Img, bl = inp.blurred as Img;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, a = alphaAt(src, gx, gy);
          if (a <= 0) continue;
          const lit = alphaBl(bl, gx + 0.5 - s.dx, gy + 0.5 - s.dy);
          out.data[o] = s.rgba[0]; out.data[o + 1] = s.rgba[1]; out.data[o + 2] = s.rgba[2];
          out.data[o + 3] = (1 - lit) * a * ca * 255;
        }
      }
    },
  };
}

export const innerShadow: EffectModule = {
  def: {
    type: 'innerShadow',
    kind: 'style',
    name: 'Inner shadow',
    category: 'Layer style',
    summary: 'A shadow inside the layer\'s edge, so it looks pressed into the surface or cut out of it.',
    multiple: true,
    defaultAmount: 0.75,
    params: [
      modeParam('multiply', 'Multiply darkens the layer without greying it; Normal paints the colour flat.'),
      colourParam([0, 0, 0, 255], 'A tinted shadow (deep blue, warm brown) looks more natural than pure black on coloured layers.'),
      ...lightParams(),
      { key: 'distance', label: 'Distance', kind: 'number', min: 0, max: 1000, step: 1, unit: 'px', default: 5, scalesWithSize: true, group: 'Structure', why: 'How far the shadow falls from the lit edge; more distance reads as a deeper cut.' },
      { key: 'choke', label: 'Choke', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 0, group: 'Structure', why: 'Hardens the shadow by thickening it before the blur; high values give a crisp inner rim.' },
      { key: 'size', label: 'Size', kind: 'number', min: 0, max: 250, step: 1, unit: 'px', default: 5, scalesWithSize: true, group: 'Structure', why: 'How soft the shadow is and how far it reaches into the layer.' },
    ],
    describe: (p) => `${Math.round(num(p, 'distance', 5))} px, ${Math.round(num(p, 'size', 5))} px`,
  },
  impl: {
    kind: 'style',
    placement: 'over',
    order: STYLE_ORDER.innerShadow,
    prepare,
    identity: (s: State) => s.rgba[3] === 0,
    // Draws inside only, but the CPU region must hold the blurred shape the offset reads from.
    reach: (s: State) => Math.ceil(s.distance + s.choke + blurReach(s.sigma) + 2),
    usesDistance: (s: State) => s.choke > 0,
    blend: (s: State) => s.mode,
    passes: (s: State) => [alphaPass('shrunk', 'shrink', s.choke), ...gaussianPasses('shrunk', 'blurred', s.sigma), shadowPass(s)],
  },
};
