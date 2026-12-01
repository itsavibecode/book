// Lens blur: a disc-shaped (bokeh) kernel instead of a Gaussian, with optional highlight boost so
// bright points bloom into discs as they do through a real aperture. The disc is a hard circle
// whose half-width per row comes from a table (no sqrt in the shader, so both paths pick the same
// pixels); the CPU sums each row span with prefix sums. Radii above 8 px run at reduced resolution.
// Highlight boost blurs the bright part of the picture separately and adds it back amplified, so
// lights bloom past white without costing the rest of the blur any precision.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { clampNum, downPass, fmt, img, reduceFactor, smoothstep, upPass } from './_shared';

interface State { radius: number; boost: number; threshold: number }

const DISC_LIMIT = 8;
const MAX_BOOST = 3;

export function discWidths(R: number): Float32Array {
  const n = Math.floor(R), w = new Float32Array(2 * DISC_LIMIT + 1);
  for (let dy = -n; dy <= n; dy++) w[dy + DISC_LIMIT] = Math.floor(Math.sqrt(Math.max(0, R * R - dy * dy)));
  return w;
}

let prefix = new Int32Array(0);

function discPass(input: string, output: string, R: number, scale: number): Pass {
  const n = Math.floor(R), widths = discWidths(R);
  let count = 0;
  for (let dy = -n; dy <= n; dy++) count += 2 * widths[dy + DISC_LIMIT] + 1;
  return {
    name: output, inputs: [input], scale,
    glsl: `uniform int u_n;
uniform float u_w[${2 * DISC_LIMIT + 1}];
uniform float u_count;
vec4 run(ivec2 p) {
  vec4 acc = vec4(0.0);
  for (int dy = -u_n; dy <= u_n; dy++) {
    int w = int(u_w[dy + ${DISC_LIMIT}]);
    for (int dx = -w; dx <= w; dx++) acc += ${input}(p + ivec2(dx, dy));
  }
  return acc / u_count;
}`,
    uniforms(u) { u.i('u_n', n); u.fv('u_w', widths); u.f('u_count', count); },
    cpu(out, inp) {
      const s = img(inp, input), d = s.data, od = out.data, sw = s.w, pw = sw + 1;
      // prefix[(row * pw + k) * 4 + c] = sum of the first k pixels of the row.
      const need = s.h * pw * 4;
      if (prefix.length < need) prefix = new Int32Array(need);
      const P = prefix;
      for (let y = 0; y < s.h; y++) {
        let base = y * pw * 4;
        P[base] = 0; P[base + 1] = 0; P[base + 2] = 0; P[base + 3] = 0;
        for (let x = 0, i = y * sw * 4; x < sw; x++, i += 4, base += 4) {
          P[base + 4] = P[base] + d[i]; P[base + 5] = P[base + 1] + d[i + 1];
          P[base + 6] = P[base + 2] + d[i + 2]; P[base + 7] = P[base + 3] + d[i + 3];
        }
      }
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const cx = x + out.x - s.x, cy = y + out.y - s.y;
          let r = 0, g = 0, b = 0, a = 0;
          for (let dy = -n; dy <= n; dy++) {
            const sy = cy + dy;
            if (sy < 0 || sy >= s.h) continue;
            const w = widths[dy + DISC_LIMIT];
            const lo = Math.max(0, cx - w), hi = Math.min(sw, cx + w + 1);
            if (hi <= lo) continue;
            const i1 = (sy * pw + hi) * 4, i0 = (sy * pw + lo) * 4;
            r += P[i1] - P[i0]; g += P[i1 + 1] - P[i0 + 1]; b += P[i1 + 2] - P[i0 + 2]; a += P[i1 + 3] - P[i0 + 3];
          }
          od[o] = r / count; od[o + 1] = g / count; od[o + 2] = b / count; od[o + 3] = a / count;
        }
      }
    },
  };
}

/**
 * The highlight excess: each pixel times how far its brightness is above the threshold (0..1).
 * It is blurred separately and added back times the gain, so the plain blur keeps full 8-bit
 * precision and only highlights carry the boost.
 */
function excessPass(s: State): Pass {
  return {
    name: 'excess', inputs: ['src'],
    glsl: `uniform float u_t;
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  return c * smoothstep(u_t, 1.0, lum(clamp(c.rgb / c.a, 0.0, 1.0)));
}`,
    uniforms(u) { u.f('u_t', s.threshold); },
    cpu(out, inp) {
      const src = img(inp, 'src'), d = src.data, od = out.data;
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const lx = x + out.x - src.x, ly = y + out.y - src.y;
          if (lx < 0 || ly < 0 || lx >= src.w || ly >= src.h) continue;
          const i = (ly * src.w + lx) * 4, a = d[i + 3];
          if (a === 0) continue;
          const m = smoothstep(s.threshold, 1, Math.min(1, d[i] / a) * 0.3 + Math.min(1, d[i + 1] / a) * 0.59 + Math.min(1, d[i + 2] / a) * 0.11);
          od[o] = d[i] * m; od[o + 1] = d[i + 1] * m; od[o + 2] = d[i + 2] * m; od[o + 3] = a * m;
        }
      }
    },
  };
}

/** base + gain x blurred excess on the colour channels, alpha from the base, colour clamped to it. */
function addPass(gain: number, scale: number): Pass {
  return {
    name: 'lensed', inputs: ['base', 'glow'], scale,
    glsl: `uniform float u_gain;
vec4 run(ivec2 p) {
  vec4 b = base(p);
  return vec4(min(b.rgb + glow(p).rgb * u_gain, vec3(b.a)), b.a);
}`,
    uniforms(u) { u.f('u_gain', gain); },
    cpu(out, inp) {
      const B = img(inp, 'base'), G = img(inp, 'glow'), od = out.data;
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const i = idx(B, x + out.x, y + out.y), j = idx(G, x + out.x, y + out.y);
          if (i < 0) continue;
          const a = B.data[i + 3];
          for (let c = 0; c < 3; c++) od[o + c] = Math.min(B.data[i + c] + (j < 0 ? 0 : G.data[j + c]) * gain, a);
          od[o + 3] = a;
        }
      }
    },
  };
}

function idx(s: { x: number; y: number; w: number; h: number }, x: number, y: number): number {
  const lx = x - s.x, ly = y - s.y;
  return lx < 0 || ly < 0 || lx >= s.w || ly >= s.h ? -1 : (ly * s.w + lx) * 4;
}

function lensPasses(s: State): Pass[] {
  const f = reduceFactor(s.radius, DISC_LIMIT);
  const R = s.radius / f, gain = s.boost * MAX_BOOST;
  if (gain <= 0) {
    if (f === 1) return [discPass('src', 'lens', R, 1)];
    return [downPass('src', 'small', f), discPass('small', 'disc', R, f), upPass('disc', 'lens', f)];
  }
  if (f === 1) return [excessPass(s), discPass('src', 'base', R, 1), discPass('excess', 'glow', R, 1), addPass(gain, 1)];
  return [
    excessPass(s), downPass('src', 'small', f), downPass('excess', 'smallEx', f),
    discPass('small', 'base', R, f), discPass('smallEx', 'glow', R, f), addPass(gain, f), upPass('lensed', 'lens', f),
  ];
}
export const lensBlur: EffectModule = {
  def: {
    type: 'lensBlur', kind: 'filter', name: 'Lens blur', category: 'Blur',
    summary: 'Out-of-focus blur with round bokeh: bright points open into discs, like a wide aperture.',
    params: [
      {
        key: 'radius', label: 'Radius', kind: 'number', min: 0, max: 200, step: 1, unit: 'px', default: 10, scalesWithSize: true,
        why: 'Size of the aperture disc. Larger means further out of focus and bigger bokeh balls.',
      },
      { key: 'boost', label: 'Highlight boost', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 0, why: 'Brightens highlights before blurring so lights bloom into bright discs instead of fading into grey.' },
      { key: 'threshold', label: 'Highlight threshold', kind: 'number', min: 0, max: 255, step: 1, default: 200, why: 'Only pixels brighter than this count as highlights to boost. Lower it to make more of the picture sparkle.' },
    ],
    describe: (p) => `${fmt(num(p, 'radius'))} px${num(p, 'boost') > 0 ? `, boost ${fmt(num(p, 'boost'))}%` : ''}`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({
      radius: Math.round(clampNum(p, 'radius', 10, 0, 200)),
      boost: clampNum(p, 'boost', 0, 0, 100) / 100,
      threshold: Math.min(254, clampNum(p, 'threshold', 200, 0, 255)) / 255,
    }),
    identity: (s: State) => s.radius < 1,
    reach: (s: State) => s.radius + 3 * reduceFactor(s.radius, DISC_LIMIT) + 1,
    expandsAlpha: () => true,
    passes: (s: State) => lensPasses(s),
  },
};
