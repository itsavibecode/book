// Gradient map: each pixel's luminance picks a colour along a gradient (dark = the start). The
// gradient arrives as a 256-entry ramp (aux 'ramp', reverse already applied by ramp.ts) and is
// read with linear interpolation between entries. The ramp's alpha mixes the mapped colour with
// the original. With the gradient's dither on, a seeded hash adds +-0.5/255 before the 8-bit
// write (identical bits on both paths) to break up banding. Duotone reuses this code.
import type { GradientDef, RGBA } from '../../types';
import { hash01 } from '../glsl';
import type { AdjustCtx, EffectModule, Img, Params } from '../types';

export interface RampState { gradient: GradientDef; dither: boolean }

export const DITHER_SEED = 1729;

export function twoStopGradient(a: RGBA, b: RGBA): GradientDef {
  return {
    type: 'linear', angle: 90, scale: 1, reverse: false, dither: false,
    stops: [{ pos: 0, color: [a[0], a[1], a[2], 255] }, { pos: 1, color: [b[0], b[1], b[2], 255] }],
  };
}

export const DEFAULT_MAP_GRADIENT: GradientDef = twoStopGradient([0, 0, 0, 255], [255, 255, 255, 255]);

export function readGradient(v: unknown, fallback: GradientDef): GradientDef {
  if (!v || typeof v !== 'object' || !Array.isArray((v as GradientDef).stops) || (v as GradientDef).stops.length === 0) return fallback;
  return v as GradientDef;
}

/** CPU half shared by gradient map and duotone. */
export function rampCpu(px: Float32Array, n: number, s: RampState, ctx: AdjustCtx): void {
  const ramp = (ctx.inputs.ramp as Img).data;
  for (let k = 0, i = 0; k < n; k++, i += 4) {
    let l = px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
    l = l < 0 ? 0 : l > 1 ? 1 : l;
    const t = l * 255;
    const i0 = Math.min(Math.floor(t), 254), f = t - i0, a = i0 * 4, b = a + 4;
    const al = (ramp[a + 3] + (ramp[b + 3] - ramp[a + 3]) * f) / 255;
    const d = s.dither ? (hash01(ctx.x + k, ctx.y, DITHER_SEED) - 0.5) / 255 : 0;
    for (let c = 0; c < 3; c++) {
      const m = (ramp[a + c] + (ramp[b + c] - ramp[a + c]) * f) / 255;
      px[i + c] = px[i + c] + (m - px[i + c]) * al + d;
    }
  }
}

export const RAMP_GLSL = /* glsl */ `
uniform int $dither;
vec3 $apply(vec3 c, float a, ivec2 p) {
  float t = clamp(lum(c), 0.0, 1.0) * 255.0;
  int i0 = min(int(floor(t)), 254);
  float f = t - float(i0);
  vec4 m = mix($ramp(ivec2(i0, 0)), $ramp(ivec2(i0 + 1, 0)), f);
  float d = $dither == 1 ? (hash01(p, ${DITHER_SEED}u) - 0.5) / 255.0 : 0.0;
  return c + (m.rgb - c) * m.a + vec3(d);
}
`;

export const gradientMap: EffectModule = {
  def: {
    type: 'gradientMap',
    kind: 'adjust',
    name: 'Gradient map',
    category: 'Colour',
    summary: 'Recolours the picture by brightness: shadows take the gradient\'s first colour, highlights its last.',
    editor: 'gradientMap',
    params: [
      { key: 'gradient', label: 'Gradient', kind: 'gradient', default: DEFAULT_MAP_GRADIENT, why: 'The left end colours the shadows and the right end the highlights; reverse it for a negative-like look, and turn on dither if smooth skies show bands.' },
    ],
    describe(p) {
      const g = readGradient(p.gradient, DEFAULT_MAP_GRADIENT);
      return `${g.stops.length} colours${g.reverse ? ', reversed' : ''}`;
    },
  },
  impl: {
    kind: 'adjust',
    prepare(p: Params): RampState {
      const g = readGradient(p.gradient, DEFAULT_MAP_GRADIENT);
      return { gradient: g, dither: !!g.dither };
    },
    aux: (s: RampState) => [{ name: 'ramp', kind: 'ramp', gradient: s.gradient }],
    cpu: rampCpu,
    glsl: RAMP_GLSL,
    uniforms(s: RampState, u) { u.i('$dither', s.dither ? 1 : 0); },
  },
};
