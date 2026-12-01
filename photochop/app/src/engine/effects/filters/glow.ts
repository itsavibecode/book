// Glow: soft bloom. Pixels brighter than the threshold are kept (fading in above it), blurred,
// scaled by strength and screened back over the layer. Screen works directly on premultiplied
// values (alpha included), so the bloom can spread past the layer's edge without dark rims.
import { num } from '../common';
import { blurReach, gaussianPasses } from '../blur';
import type { EffectModule, Params, Pass } from '../types';
import { clampNum, fmt, img, smoothstep } from './_shared';
import { idxOf } from './unsharp-mask';

interface State { thr: number; radius: number; strength: number }

function brightPass(s: State): Pass {
  return {
    name: 'bright', inputs: ['src'],
    glsl: `uniform float u_thr;
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  float m = smoothstep(u_thr, min(1.0, u_thr + 0.15), lum(clamp(c.rgb / c.a, 0.0, 1.0)));
  return c * m;
}`,
    uniforms(u) { u.f('u_thr', s.thr); },
    cpu(out, inp) {
      const S = img(inp, 'src'), d = S.data, od = out.data, hi = Math.min(1, s.thr + 0.15);
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const i = idxOf(S, x + out.x, y + out.y);
          if (i < 0 || d[i + 3] === 0) continue;
          const a = d[i + 3];
          const m = smoothstep(s.thr, hi, Math.min(1, d[i] / a) * 0.3 + Math.min(1, d[i + 1] / a) * 0.59 + Math.min(1, d[i + 2] / a) * 0.11);
          od[o] = d[i] * m; od[o + 1] = d[i + 1] * m; od[o + 2] = d[i + 2] * m; od[o + 3] = a * m;
        }
      }
    },
  };
}

function screenPass(s: State): Pass {
  return {
    name: 'glow', inputs: ['src', 'bloom'],
    glsl: `uniform float u_k;
vec4 run(ivec2 p) {
  vec4 c = src(p), g = min(bloom(p) * u_k, vec4(1.0));
  g.rgb = min(g.rgb, vec3(g.a));
  return c + g - c * g;
}`,
    uniforms(u) { u.f('u_k', s.strength); },
    cpu(out, inp) {
      const S = img(inp, 'src'), B = img(inp, 'bloom'), od = out.data;
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const i = idxOf(S, x + out.x, y + out.y), j = idxOf(B, x + out.x, y + out.y);
          const ga = j < 0 ? 0 : Math.min(1, (B.data[j + 3] / 255) * s.strength);
          for (let c = 0; c < 4; c++) {
            const v = i < 0 ? 0 : S.data[i + c] / 255;
            let g = j < 0 ? 0 : Math.min(1, (B.data[j + c] / 255) * s.strength);
            if (c < 3) g = Math.min(g, ga);
            od[o + c] = (v + g - v * g) * 255;
          }
        }
      }
    },
  };
}

export const glow: EffectModule = {
  def: {
    type: 'glow', kind: 'filter', name: 'Glow', category: 'Stylise',
    summary: 'Makes highlights bloom softly, like light through a misty lens or a dreamy film still.',
    params: [
      { key: 'threshold', label: 'Threshold', kind: 'number', min: 0, max: 254, step: 1, default: 160, why: 'Only areas brighter than this glow. Lower it for an all-over haze, raise it so only lights shine.' },
      { key: 'radius', label: 'Radius', kind: 'number', min: 1, max: 250, step: 1, unit: 'px', default: 20, scalesWithSize: true, why: 'How far the glow spreads around bright areas.' },
      { key: 'strength', label: 'Strength', kind: 'number', min: 0, max: 300, step: 1, unit: '%', default: 100, why: 'Brightness of the glow. Over 100% pushes the bloom towards white.' },
    ],
    describe: (p) => `${fmt(num(p, 'radius'))} px, ${fmt(num(p, 'strength'))}%`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({
      thr: clampNum(p, 'threshold', 160, 0, 254) / 255, radius: clampNum(p, 'radius', 20, 1, 250), strength: clampNum(p, 'strength', 100, 0, 300) / 100,
    }),
    identity: (s: State) => s.strength === 0,
    reach: (s: State) => blurReach(s.radius),
    expandsAlpha: () => true,
    passes: (s: State) => [brightPass(s), ...gaussianPasses('bright', 'bloom', s.radius), screenPass(s)],
  },
};
