// Reference style: Drop shadow. Shows every part of the style shape: a param-driven blend mode,
// the global light, the shared distance field (spread), the shared blur passes and a final pass
// that writes the straight-alpha picture the compositor draws under the layer.
//
// Maths: the layer's alpha is grown by `size x spread` (exact, from the distance field), blurred
// with sigma = size x (1 - spread) / 2, moved `distance` px away from the light, tinted with the
// colour (its alpha scales the result) and, with knockout on, removed where the layer itself is
// (visible when Fill is below 100 percent).
import { blurReach, gaussianPasses } from '../blur';
import { BLEND_OPTIONS, blendMode, bool, castOffset, color, lightAngle, num } from '../common';
import { STYLE_ORDER, type EffectEnv, type EffectModule, type FieldImg, type Img, type Params, type Pass } from '../types';
import type { BlendMode, RGBA } from '../../types';

interface State { mode: BlendMode; rgba: RGBA; dx: number; dy: number; choke: number; sigma: number; knockout: boolean; distance: number }

function prepare(p: Params, env: EffectEnv): State {
  const size = Math.max(0, num(p, 'size', 5)), spread = Math.min(100, Math.max(0, num(p, 'spread', 0))) / 100;
  const distance = Math.max(0, num(p, 'distance', 5));
  const { dx, dy } = castOffset(lightAngle(p, env), distance);
  return {
    mode: blendMode(p, 'mode', 'multiply'), rgba: color(p, 'color'), dx, dy, distance,
    choke: size * spread, sigma: (size * (1 - spread)) / 2, knockout: bool(p, 'knockout', true),
  };
}

/** Pass 1: the layer's alpha, grown by `choke` px (anti-aliased by half a pixel). */
function spreadPass(s: State): Pass {
  const useDist = s.choke > 0;
  return {
    name: 'grown', inputs: useDist ? ['src', 'dist'] : ['src'],
    glsl: `uniform float u_choke;
vec4 run(ivec2 p) {
  float a = src(p).a;
  ${useDist ? 'a = max(a, clamp(u_choke + 0.5 - dist(p).y, 0.0, 1.0));' : ''}
  return vec4(0.0, 0.0, 0.0, a);
}`,
    uniforms(u) { u.f('u_choke', s.choke); },
    cpu(out, inp) {
      const src = inp.src as Img, dist = inp.dist as FieldImg | undefined;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y, sy = gy - src.y, rowIn = sy >= 0 && sy < src.h;
        for (let x = 0, o = y * out.w * 4 + 3; x < out.w; x++, o += 4) {
          const gx = x + out.x, sx = gx - src.x;
          let a = rowIn && sx >= 0 && sx < src.w ? src.data[(sy * src.w + sx) * 4 + 3] / 255 : 0;
          if (dist) {
            const fx = gx - dist.x, fy = gy - dist.y;
            const d = fx < 0 || fy < 0 || fx >= dist.w || fy >= dist.h ? (dist.fill?.[1] ?? 0) : dist.data[(fy * dist.w + fx) * 2 + 1];
            a = Math.max(a, Math.min(1, Math.max(0, s.choke + 0.5 - d)));
          }
          out.data[o] = a * 255;
        }
      }
    },
  };
}

/** Last pass: the blurred alpha moved by the offset, tinted, knocked out by the layer. */
function shadowPass(s: State): Pass {
  return {
    name: 'shadow', inputs: ['blurred', 'src'],
    glsl: `uniform vec2 u_off;
uniform vec4 u_rgba;
uniform int u_knock;
vec4 run(ivec2 p) {
  float a = blurred_bl(vec2(p) + 0.5 - u_off).a * u_rgba.a;
  if (u_knock == 1) a *= 1.0 - src(p).a;
  return vec4(u_rgba.rgb, a);
}`,
    uniforms(u) {
      u.v2('u_off', s.dx, s.dy);
      u.v4('u_rgba', s.rgba[0] / 255, s.rgba[1] / 255, s.rgba[2] / 255, s.rgba[3] / 255);
      u.i('u_knock', s.knockout ? 1 : 0);
    },
    cpu(out, inp) {
      const bl = inp.blurred as Img, src = inp.src as Img, ca = s.rgba[3] / 255, bd = bl.data;
      // Bilinear alpha of the blurred picture at p + 0.5 - offset (same maths as blurred_bl in
      // GLSL). The fractional part of the offset is the same for every pixel, so it is hoisted.
      const fx0 = 0.5 - s.dx - 0.5, fy0 = 0.5 - s.dy - 0.5;
      const ix0 = Math.floor(fx0), iy0 = Math.floor(fy0), tx = fx0 - ix0, ty = fy0 - iy0;
      const alphaAt = (x: number, y: number) => {
        const lx = x - bl.x, ly = y - bl.y;
        return lx < 0 || ly < 0 || lx >= bl.w || ly >= bl.h ? 0 : bd[(ly * bl.w + lx) * 4 + 3];
      };
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y, by = gy + iy0, sy = gy - src.y, rowIn = sy >= 0 && sy < src.h;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, bx = gx + ix0;
          const a00 = alphaAt(bx, by), a10 = alphaAt(bx + 1, by), a01 = alphaAt(bx, by + 1), a11 = alphaAt(bx + 1, by + 1);
          const top = a00 + (a10 - a00) * tx, bot = a01 + (a11 - a01) * tx;
          let a = ((top + (bot - top) * ty) / 255) * ca;
          if (s.knockout && rowIn) {
            const sx = gx - src.x;
            if (sx >= 0 && sx < src.w) a *= 1 - src.data[(sy * src.w + sx) * 4 + 3] / 255;
          }
          out.data[o] = s.rgba[0]; out.data[o + 1] = s.rgba[1]; out.data[o + 2] = s.rgba[2]; out.data[o + 3] = a * 255;
        }
      }
    },
  };
}

export const dropShadow: EffectModule = {
  def: {
    type: 'dropShadow',
    kind: 'style',
    name: 'Drop shadow',
    category: 'Layer style',
    summary: 'A soft shadow behind the layer that lifts it off the background.',
    multiple: true,
    defaultAmount: 0.75,
    params: [
      { key: 'mode', label: 'Blend mode', kind: 'select', options: BLEND_OPTIONS, default: 'multiply', why: 'Multiply darkens what is behind without greying it; Normal paints the colour flat.' },
      { key: 'color', label: 'Colour', kind: 'color', default: [0, 0, 0, 255], why: 'A tinted shadow (deep blue, warm brown) looks more natural on coloured backgrounds than pure black.' },
      { key: 'useGlobalLight', label: 'Use global light', kind: 'bool', default: true, group: 'Light', why: 'Keeps every shadow, bevel and inner shadow in the document lit from the same side.' },
      { key: 'angle', label: 'Angle', kind: 'angle', min: -180, max: 180, step: 1, unit: 'deg', default: 120, group: 'Light', showWhen: { key: 'useGlobalLight', is: false }, why: 'Where the light comes from; the shadow falls the opposite way. Used when global light is off.' },
      { key: 'distance', label: 'Distance', kind: 'number', min: 0, max: 1000, step: 1, unit: 'px', default: 5, scalesWithSize: true, group: 'Structure', why: 'How far the shadow sits from the layer; more distance reads as the layer floating higher.' },
      { key: 'spread', label: 'Spread', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 0, group: 'Structure', why: 'Hardens the shadow by growing it before the blur; high values make a crisp offset copy.' },
      { key: 'size', label: 'Size', kind: 'number', min: 0, max: 250, step: 1, unit: 'px', default: 5, scalesWithSize: true, group: 'Structure', why: 'How soft the shadow edge is; large sizes suggest a diffuse light far away.' },
      { key: 'knockout', label: 'Layer knocks out shadow', kind: 'bool', default: true, group: 'Quality', why: 'Hides the shadow behind the layer, so it does not show through when Fill is lowered.' },
    ],
    describe: (p) => `${Number(p.distance)} px, ${Number(p.size)} px`,
  },
  impl: {
    kind: 'style',
    placement: 'under',
    order: STYLE_ORDER.dropShadow,
    prepare,
    identity: (s: State) => s.rgba[3] === 0,
    reach: (s: State) => Math.ceil(s.distance + s.choke + blurReach(s.sigma) + 2),
    usesDistance: (s: State) => s.choke > 0,
    blend: (s: State) => s.mode,
    passes: (s: State) => [spreadPass(s), ...gaussianPasses('grown', 'blurred', s.sigma), shadowPass(s)],
  },
};
