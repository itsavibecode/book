// Twirl: rotates the layer around a centre, most at the centre and fading smoothly to nothing at
// the radius (angle x (1 - r / R)^2). A rotation keeps the distance from the centre, so the inverse
// mapping is exact: each output pixel reads the input rotated back by its own angle.
import { num } from '../common';
import type { EffectEnv, EffectModule, Params } from '../types';
import { clampNum, DEG, fmt, warpPass } from './_shared';

interface State { angle: number; R: number; cx: number; cy: number }

export const twirl: EffectModule = {
  def: {
    type: 'twirl', kind: 'filter', name: 'Twirl', category: 'Distort',
    summary: 'Swirls the layer around a point, like water down a drain.',
    params: [
      { key: 'angle', label: 'Angle', kind: 'angle', min: -999, max: 999, step: 1, unit: '°', default: 90, why: 'How far the centre turns. Positive turns clockwise; several hundred degrees makes a spiral.' },
      { key: 'radius', label: 'Radius', kind: 'number', min: 1, max: 100, step: 1, unit: '%', default: 50, why: 'Size of the swirl, as a share of the shorter document side. Outside it nothing moves.' },
      { key: 'centerX', label: 'Centre x', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 50, why: 'Horizontal position of the swirl, as a share of the document width.' },
      { key: 'centerY', label: 'Centre y', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 50, why: 'Vertical position of the swirl, as a share of the document height.' },
    ],
    describe: (p) => `${fmt(num(p, 'angle'))}°`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params, env: EffectEnv): State => ({
      angle: clampNum(p, 'angle', 90, -999, 999) * DEG,
      R: Math.max(1, (clampNum(p, 'radius', 50, 1, 100) / 100) * Math.min(env.docW, env.docH)),
      cx: (clampNum(p, 'centerX', 50, 0, 100) / 100) * env.docW, cy: (clampNum(p, 'centerY', 50, 0, 100) / 100) * env.docH,
    }),
    identity: (s: State) => s.angle === 0,
    reach: () => Infinity,
    expandsAlpha: () => true,
    passes: (s: State) => [warpPass('twirled', {
      glsl: `uniform vec2 u_c;
uniform float u_R;
uniform float u_a;
vec2 warp(vec2 q) {
  vec2 d = q - u_c;
  float r = length(d);
  if (r >= u_R) return q;
  float t = 1.0 - r / u_R, a = -u_a * t * t, ca = cos(a), sa = sin(a);
  return u_c + vec2(ca * d.x - sa * d.y, sa * d.x + ca * d.y);
}`,
      uniforms(u) { u.v2('u_c', s.cx, s.cy); u.f('u_R', s.R); u.f('u_a', s.angle); },
      map(qx, qy, o) {
        const dx = qx - s.cx, dy = qy - s.cy, r = Math.hypot(dx, dy);
        if (r >= s.R) { o[0] = qx; o[1] = qy; return; }
        const t = 1 - r / s.R, a = -s.angle * t * t, ca = Math.cos(a), sa = Math.sin(a);
        o[0] = s.cx + ca * dx - sa * dy; o[1] = s.cy + sa * dx + ca * dy;
      },
    })],
  },
};
