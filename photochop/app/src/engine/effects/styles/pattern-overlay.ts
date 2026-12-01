// Pattern overlay: a pattern asset tiled over the layer's shape, at a scale and angle, anchored at
// the document origin so the texture stays put when the layer moves (like a fill layer).
import { blendMode, num } from '../common';
import { patternGlsl, patternMap, patternUniforms, samplePattern, type PatternMap, type PatternSrc } from '../pattern';
import { STYLE_ORDER, type EffectEnv, type EffectModule, type Img, type Params, type Pass } from '../types';
import type { BlendMode } from '../../types';
import { alphaAt, modeParam } from './shared';

interface State { asset: string; scale: number; angle: number; map: PatternMap; mode: BlendMode }

function overlayPass(s: State): Pass {
  const tmp = new Float64Array(4);
  return {
    name: 'patternOverlay', inputs: ['src', 'pat'],
    glsl: `${patternGlsl()}
vec4 run(ivec2 p) {
  float a = src(p).a;
  if (a <= 0.0) return vec4(0.0);
  vec4 c = patternAt(vec2(p) + 0.5);
  return vec4(c.rgb, c.a * a);
}`,
    uniforms(u) { patternUniforms(s.map, u); },
    cpu(out, inp) {
      const src = inp.src as Img, pat = inp.pat as Img;
      const ps: PatternSrc = { data: pat.data, w: pat.w, h: pat.h };
      if (ps.w <= 0 || ps.h <= 0) return;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, a = alphaAt(src, gx, gy);
          if (a <= 0) continue;
          samplePattern(ps, s.map, gx + 0.5, gy + 0.5, tmp);
          out.data[o] = tmp[0]; out.data[o + 1] = tmp[1]; out.data[o + 2] = tmp[2]; out.data[o + 3] = tmp[3] * a;
        }
      }
    },
  };
}

function assetId(p: Params): string {
  const v = p.pattern;
  return v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { asset?: unknown }).asset === 'string' ? (v as { asset: string }).asset : '';
}

export const patternOverlay: EffectModule = {
  def: {
    type: 'patternOverlay',
    kind: 'style',
    name: 'Pattern overlay',
    category: 'Layer style',
    summary: 'Tiles a pattern over the layer: paper grain, fabric, stripes or any texture you add.',
    params: [
      modeParam('normal', 'Normal shows the pattern as it is; Multiply or Overlay add its texture to the layer\'s own colours.'),
      { key: 'pattern', label: 'Pattern', kind: 'asset', assetKind: 'pattern', default: { asset: '' }, why: 'The tile to repeat. Add your own from any image, or pick a built-in one.' },
      { key: 'scale', label: 'Scale', kind: 'number', min: 1, max: 1000, step: 1, unit: '%', default: 100, scalesWithSize: true, why: 'Size of each tile. At 100 percent one tile pixel is one image pixel, the sharpest setting.' },
      { key: 'angle', label: 'Angle', kind: 'angle', min: -180, max: 180, step: 1, unit: 'deg', default: 0, why: 'Turns the pattern, for diagonal stripes or a weave that does not line up with the canvas edges.' },
    ],
    describe: (p) => `${Math.round(num(p, 'scale', 100))}%`,
  },
  impl: {
    kind: 'style',
    placement: 'over',
    order: STYLE_ORDER.patternOverlay,
    prepare: (p: Params, env: EffectEnv): State => {
      const id = assetId(p), asset = env.assets.get(id);
      const scale = Math.min(1000, Math.max(1, num(p, 'scale', 100))), angle = num(p, 'angle', 0);
      return { asset: asset && asset.kind === 'pattern' ? id : '', scale, angle, map: patternMap(scale / 100, angle), mode: blendMode(p, 'mode', 'normal') };
    },
    identity: (s: State) => s.asset === '',
    reach: () => 0,
    blend: (s: State) => s.mode,
    aux: (s: State) => [{ name: 'pat', kind: 'asset', id: s.asset }],
    passes: (s: State) => [overlayPass(s)],
  },
};
