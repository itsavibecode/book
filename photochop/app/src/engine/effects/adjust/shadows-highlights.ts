// Shadows and highlights: a local correction. pre() blurs the luminance twice (one radius per
// half) into 'shm' (r = shadow-side local mean, g = highlight-side local mean, alpha-weighted so
// transparent pixels do not darken edges). A pixel is lifted when its NEIGHBOURHOOD is dark and
// pulled down when its neighbourhood is bright, so a dark detail inside a bright area keeps its
// contrast. Shadows: c' = 1 - (1 - c)^(1 + 3 a w); highlights: c' = c^(1 + 3 a w), with w the
// squared distance of the local mean into the tonal width. Black and white stay fixed.
import { blurReach, gaussianPasses } from '../blur';
import { at } from '../img';
import { num } from '../common';
import type { AdjustCtx, EffectModule, Img, Params, Pass } from '../types';

interface S { sa: number; st: number; sr: number; ha: number; ht: number; hr: number }

/** Weights [shadow, highlight] for local means ms, mh and tonal widths (fractions). */
export function shWeights(ms: number, mh: number, st: number, ht: number): [number, number] {
  let ws = st > 0 ? 1 - ms / st : 0;
  ws = ws < 0 ? 0 : ws;
  let wh = ht > 0 ? 1 - (1 - mh) / ht : 0;
  wh = wh < 0 ? 0 : wh;
  return [ws * ws, wh * wh];
}

/** Luminance of the (premultiplied) input as a premultiplied grey: blurring it gives an alpha-weighted mean. */
function lumaPass(): Pass {
  return {
    name: 'shl', inputs: ['src'],
    glsl: 'vec4 run(ivec2 p) { vec4 s = unpremul(src(p)); return vec4(vec3(lum(s.rgb) * s.a), s.a); }',
    cpu(out, inp) {
      const s = inp.src as Img, d = out.data, sd = s.data;
      // Overlap of the output region with the source (outside it the output stays transparent).
      const x0 = Math.max(out.x, s.x), x1 = Math.min(out.x + out.w, s.x + s.w);
      const y0 = Math.max(out.y, s.y), y1 = Math.min(out.y + out.h, s.y + s.h);
      for (let y = y0; y < y1; y++) {
        let i = ((y - s.y) * s.w + (x0 - s.x)) * 4, o = ((y - out.y) * out.w + (x0 - out.x)) * 4;
        for (let x = x0; x < x1; x++, i += 4, o += 4) {
          const a = sd[i + 3];
          if (a === 0) continue;
          const k = 1 / a;
          const l = Math.min(1, sd[i] * k) * 0.3 + Math.min(1, sd[i + 1] * k) * 0.59 + Math.min(1, sd[i + 2] * k) * 0.11;
          const v = l * a;
          d[o] = v; d[o + 1] = v; d[o + 2] = v; d[o + 3] = a;
        }
      }
    },
  };
}

/** r = straight mean of 'shS', g = straight mean of 'shH', a = 255. */
function combinePass(hName: string): Pass {
  return {
    name: 'shm', inputs: hName === 'shS' ? ['shS'] : ['shS', hName],
    glsl: `vec4 run(ivec2 p) { return vec4(unpremul(shS(p)).r, unpremul(${hName}(p)).r, 0.0, 1.0); }`,
    cpu(out, inp) {
      const a = inp.shS as Img, b = inp[hName] as Img, d = out.data;
      const same = (m: Img) => m.x === out.x && m.y === out.y && m.w === out.w && m.h === out.h;
      if (same(a) && same(b)) {
        const ad = a.data, bd = b.data;
        for (let o = 0; o < d.length; o += 4) {
          const aa = ad[o + 3], ba = bd[o + 3];
          d[o] = aa > 0 ? Math.min(1, ad[o] / aa) * 255 : 0;
          d[o + 1] = ba > 0 ? Math.min(1, bd[o] / ba) * 255 : 0;
          d[o + 3] = 255;
        }
        return;
      }
      for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
        const o = (y * out.w + x) * 4;
        const i = at(a, x + out.x, y + out.y), j = at(b, x + out.x, y + out.y);
        const aa = i < 0 ? 0 : a.data[i + 3], ba = j < 0 ? 0 : b.data[j + 3];
        d[o] = aa > 0 ? Math.min(1, a.data[i] / aa) * 255 : 0;
        d[o + 1] = ba > 0 ? Math.min(1, b.data[j] / ba) * 255 : 0;
        d[o + 3] = 255;
      }
    },
  };
}

export const shadowsHighlights: EffectModule = {
  def: {
    type: 'shadowsHighlights',
    kind: 'adjust',
    name: 'Shadows and highlights',
    category: 'Tone',
    summary: 'Opens up dark areas and recovers bright ones locally, for backlit subjects and high-contrast scenes.',
    params: [
      { key: 'shadowAmount', label: 'Amount', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 35, group: 'Shadows', why: 'Raise it until a backlit face or a dark foreground shows detail; too much looks flat and grey.' },
      { key: 'shadowTone', label: 'Tonal width', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 50, group: 'Shadows', why: 'Lower it to lift only the deepest shadows; raise it to brighten the lower midtones as well.' },
      { key: 'shadowRadius', label: 'Radius', kind: 'number', min: 0, max: 500, step: 1, unit: 'px', default: 30, scalesWithSize: true, group: 'Shadows', why: 'Size of the area that decides what counts as a shadow: about the size of the subject avoids halos; small radii look gritty.' },
      { key: 'highlightAmount', label: 'Amount', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 0, group: 'Highlights', why: 'Raise it to bring back a bright sky or a shiny forehead without darkening the rest.' },
      { key: 'highlightTone', label: 'Tonal width', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 50, group: 'Highlights', why: 'Lower it to touch only the brightest parts; raise it to calm the upper midtones too.' },
      { key: 'highlightRadius', label: 'Radius', kind: 'number', min: 0, max: 500, step: 1, unit: 'px', default: 30, scalesWithSize: true, group: 'Highlights', why: 'Size of the area that decides what counts as a highlight: larger keeps local contrast, smaller can halo.' },
    ],
    describe: (p) => `shadows ${num(p, 'shadowAmount', 35)}%, highlights ${num(p, 'highlightAmount')}%`,
  },
  impl: {
    kind: 'adjust',
    prepare: (p: Params): S => ({
      sa: num(p, 'shadowAmount', 35) / 100, st: num(p, 'shadowTone', 50) / 100, sr: num(p, 'shadowRadius', 30),
      ha: num(p, 'highlightAmount') / 100, ht: num(p, 'highlightTone', 50) / 100, hr: num(p, 'highlightRadius', 30),
    }),
    identity: (s: S) => (s.sa === 0 || s.st === 0) && (s.ha === 0 || s.ht === 0),
    reach: (s: S) => blurReach(Math.max(s.sr, s.hr) / 2),
    pre(s: S) {
      const same = s.sr === s.hr;
      return [
        lumaPass(),
        ...gaussianPasses('shl', 'shS', s.sr / 2),
        ...(same ? [] : gaussianPasses('shl', 'shH', s.hr / 2)),
        combinePass(same ? 'shS' : 'shH'),
      ];
    },
    cpu(px: Float32Array, n: number, s: S, ctx: AdjustCtx) {
      const m = ctx.inputs.shm as Img;
      const ks = 3 * s.sa, kh = 3 * s.ha;
      for (let k = 0, i = 0; k < n; k++, i += 4) {
        const j = at(m, ctx.x + k, ctx.y);
        const ms = j < 0 ? 0 : m.data[j] / 255, mh = j < 0 ? 0 : m.data[j + 1] / 255;
        let ws = s.st > 0 ? 1 - ms / s.st : 0;
        ws = ws < 0 ? 0 : ws;
        let wh = s.ht > 0 ? 1 - (1 - mh) / s.ht : 0;
        wh = wh < 0 ? 0 : wh;
        const es = 1 + ks * ws * ws, eh = 1 + kh * wh * wh;
        // Exponent 1 is the identity: skip the pow (most pixels sit outside one of the two bands).
        if (es === 1 && eh === 1) continue;
        for (let c = 0; c < 3; c++) {
          let v = px[i + c];
          v = v < 0 ? 0 : v > 1 ? 1 : v;
          if (es !== 1) v = 1 - (1 - v) ** es;
          px[i + c] = eh !== 1 ? v ** eh : v;
        }
      }
    },
    glsl: /* glsl */ `
uniform vec4 $s;
uniform vec2 $k;
vec3 $apply(vec3 c, float a, ivec2 p) {
  vec4 m = $shm(p);
  float ws = $s.x > 0.0 ? max(0.0, 1.0 - m.r / $s.x) : 0.0;
  float wh = $s.y > 0.0 ? max(0.0, 1.0 - (1.0 - m.g) / $s.y) : 0.0;
  float es = 1.0 + $k.x * ws * ws, eh = 1.0 + $k.y * wh * wh;
  vec3 v = 1.0 - pow(max(1.0 - clamp(c, 0.0, 1.0), 0.0), vec3(es));
  return pow(max(v, 0.0), vec3(eh));
}
`,
    uniforms(s: S, u) { u.v4('$s', s.st, s.ht, 0, 0); u.v2('$k', 3 * s.sa, 3 * s.ha); },
  },
};
