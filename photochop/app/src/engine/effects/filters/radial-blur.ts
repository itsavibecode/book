// Radial blur: spin (samples along circles around a centre) or zoom (samples along rays from it).
// Rotations about one centre compose by adding angles and zooms by multiplying scales, so, like
// motion blur, 4^n evenly spaced samples are built from n passes of 4 taps with growing spacing.
// Quality sets how far apart the samples may be at the farthest corner.
//
// When the streaks get long, most of the picture is blurred far more than a pixel, so it is
// computed at 1/2 or 1/4 resolution; a full-resolution copy is computed only inside the small disc
// around the centre where the streaks are short, and the two are blended between 1x and 3x the
// reduction factor of streak length. Both paths run the same passes.
import { num } from '../common';
import type { EffectEnv, EffectModule, Params, Pass } from '../types';
import { clampNum, DEG, downPass, fmt, img, pick, sampleBl, smoothstep, upPass } from './_shared';
import { idxOf } from './unsharp-mask';

type Mode = 'spin' | 'zoom';
type Quality = 'draft' | 'good' | 'best';
interface State { mode: Mode; amount: number; cx: number; cy: number; quality: Quality; docW: number; docH: number }
/** Where a chain of passes runs: centre and limit radius in that chain's (scaled) pixels. */
interface Geom { cx: number; cy: number; scale: number; lim: number }

/** Largest gap between neighbouring samples at the farthest corner, per quality. */
const GAP: Record<Quality, number> = { draft: 6, good: 2, best: 0.75 };
const SPIN_DEG = 0.4;   // degrees of arc per amount point (100 = 40 degrees)
const ZOOM_LOG = 0.005; // log-scale span per amount point (100 = scales e^-0.25 .. e^0.25)
/** Streaks longer than this (at the farthest corner) use the two-resolution scheme. */
const SPLIT_FROM = 16;

const t4 = new Float64Array(4);

/** One pass: 4 rotated (spin) or scaled (zoom) samples about the centre; zero beyond g.lim. */
function radialPass(input: string, output: string, mode: Mode, delta: number, g: Geom): Pass {
  const k = new Float64Array(8);
  for (let j = 0; j < 4; j++) {
    const v = (j - 1.5) * delta;
    if (mode === 'spin') { k[j] = Math.cos(v); k[j + 4] = Math.sin(v); }
    else { k[j] = Math.exp(v); k[j + 4] = 0; }
  }
  const ca = new Float32Array(k.subarray(0, 4)), sa = new Float32Array(k.subarray(4)), lim2 = g.lim * g.lim;
  return {
    name: output, inputs: [input], scale: g.scale,
    glsl: `uniform vec2 u_c;
uniform vec4 u_cos;
uniform vec4 u_sin;
uniform float u_lim2;
vec4 tap(vec2 d, float c, float s) { return ${input}_bl(u_c + vec2(c * d.x - s * d.y, s * d.x + c * d.y)); }
vec4 run(ivec2 p) {
  vec2 d = vec2(p) + 0.5 - u_c;
  if (dot(d, d) > u_lim2) return vec4(0.0);
  return 0.25 * (tap(d, u_cos.x, u_sin.x) + tap(d, u_cos.y, u_sin.y) + tap(d, u_cos.z, u_sin.z) + tap(d, u_cos.w, u_sin.w));
}`,
    uniforms(u) { u.v2('u_c', g.cx, g.cy); u.v4('u_cos', ca[0], ca[1], ca[2], ca[3]); u.v4('u_sin', sa[0], sa[1], sa[2], sa[3]); u.f('u_lim2', lim2); },
    cpu(out, inp) {
      const src = img(inp, input), od = out.data, t = t4, d = src.data, sw = src.w, sh = src.h;
      for (let y = 0; y < out.h; y++) {
        const dy = y + out.y + 0.5 - g.cy;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const dx = x + out.x + 0.5 - g.cx;
          if (dx * dx + dy * dy > lim2) continue;
          let r = 0, gg = 0, b = 0, a = 0;
          for (let j = 0; j < 4; j++) {
            const c = ca[j], sn = sa[j];
            const qx = g.cx + c * dx - sn * dy, qy = g.cy + sn * dx + c * dy;
            // Inlined bilinear for the common all-inside case (same maths as sampleBl).
            const fx = qx - 0.5 - src.x, fy = qy - 0.5 - src.y, ix = Math.floor(fx), iy = Math.floor(fy);
            if (ix >= 0 && iy >= 0 && ix + 1 < sw && iy + 1 < sh) {
              const tx = fx - ix, ty = fy - iy, i0 = (iy * sw + ix) * 4, i1 = i0 + sw * 4;
              const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
              r += d[i0] * w00 + d[i0 + 4] * w10 + d[i1] * w01 + d[i1 + 4] * w11;
              gg += d[i0 + 1] * w00 + d[i0 + 5] * w10 + d[i1 + 1] * w01 + d[i1 + 5] * w11;
              b += d[i0 + 2] * w00 + d[i0 + 6] * w10 + d[i1 + 2] * w01 + d[i1 + 6] * w11;
              a += d[i0 + 3] * w00 + d[i0 + 7] * w10 + d[i1 + 3] * w01 + d[i1 + 7] * w11;
              continue;
            }
            sampleBl(src, qx, qy, t);
            r += t[0]; gg += t[1]; b += t[2]; a += t[3];
          }
          od[o] = r * 0.25; od[o + 1] = gg * 0.25; od[o + 2] = b * 0.25; od[o + 3] = a * 0.25;
        }
      }
    },
  };
}

/** n passes building 4^n samples over `span` (radians or log scale) whose farthest streak is `travel` px. */
function chain(input: string, output: string, mode: Mode, span: number, travel: number, gap: number, g: Geom): Pass[] {
  const n = Math.min(7, Math.max(1, Math.ceil(Math.log(travel / gap + 1) / Math.log(4))));
  const delta = span / (4 ** n - 1), out: Pass[] = [];
  let prev = input;
  for (let k = 0; k < n; k++) {
    const name = k === n - 1 ? output : `${output}_${k}`;
    out.push(radialPass(prev, name, mode, delta * 4 ** k, g));
    prev = name;
  }
  return out;
}

/** high inside rIn, low beyond rOut, smoothly blended in between. */
function blendPass(cx: number, cy: number, rIn: number, rOut: number): Pass {
  return {
    name: 'radial', inputs: ['high', 'low'],
    glsl: `uniform vec2 u_c;
uniform vec2 u_band;
vec4 run(ivec2 p) {
  float t = smoothstep(u_band.x, u_band.y, length(vec2(p) + 0.5 - u_c));
  return mix(high(p), low(p), t);
}`,
    uniforms(u) { u.v2('u_c', cx, cy); u.v2('u_band', rIn, rOut); },
    cpu(out, inp) {
      const H = img(inp, 'high'), L = img(inp, 'low'), od = out.data;
      for (let y = 0; y < out.h; y++) {
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const t = smoothstep(rIn, rOut, Math.hypot(x + out.x + 0.5 - cx, y + out.y + 0.5 - cy));
          const i = idxOf(H, x + out.x, y + out.y), j = idxOf(L, x + out.x, y + out.y);
          for (let c = 0; c < 4; c++) {
            const a = i < 0 ? 0 : H.data[i + c], b = j < 0 ? 0 : L.data[j + c];
            od[o + c] = a + (b - a) * t;
          }
        }
      }
    },
  };
}

function radialPasses(s: State): Pass[] {
  const span = s.mode === 'spin' ? s.amount * SPIN_DEG * DEG : s.amount * ZOOM_LOG;
  const far = Math.max(Math.hypot(s.cx, s.cy), Math.hypot(s.docW - s.cx, s.cy), Math.hypot(s.cx, s.docH - s.cy), Math.hypot(s.docW - s.cx, s.docH - s.cy));
  // Streak length per pixel of radius.
  const k = s.mode === 'spin' ? span : Math.exp(span / 2) - Math.exp(-span / 2);
  const gap = GAP[s.quality], travel = k * far, everywhere = far + 2;
  if (travel <= SPLIT_FROM) return chain('src', 'radial', s.mode, span, travel, gap, { cx: s.cx, cy: s.cy, scale: 1, lim: everywhere });
  const f = travel > 64 ? 4 : 2, rIn = f / k, rOut = (3 * f) / k;
  const lim = rOut * (s.mode === 'zoom' ? Math.exp(span) : 1) + 2;
  return [
    ...chain('src', 'high', s.mode, span, Math.min(travel, k * lim), gap, { cx: s.cx, cy: s.cy, scale: 1, lim }),
    downPass('src', 'small', f),
    ...chain('small', 'lowSmall', s.mode, span, travel / f, gap, { cx: s.cx / f, cy: s.cy / f, scale: f, lim: everywhere / f + 2 }),
    upPass('lowSmall', 'low', f),
    blendPass(s.cx, s.cy, rIn, rOut),
  ];
}

export const radialBlur: EffectModule = {
  def: {
    type: 'radialBlur', kind: 'filter', name: 'Radial blur', category: 'Blur',
    summary: 'Spins the layer around a point, or zooms it towards the point, like a twisted or zoomed lens during exposure.',
    params: [
      { key: 'mode', label: 'Method', kind: 'select', default: 'spin', options: [['spin', 'Spin'], ['zoom', 'Zoom']], why: 'Spin blurs along circles (a turning wheel); zoom blurs along rays (rushing towards the camera).' },
      { key: 'amount', label: 'Amount', kind: 'number', min: 0, max: 100, step: 1, default: 10, why: 'How far the samples travel. Small amounts suggest motion; large ones turn the edges into streaks.' },
      { key: 'centerX', label: 'Centre x', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 50, why: 'Horizontal position of the still point, as a share of the document width.' },
      { key: 'centerY', label: 'Centre y', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 50, why: 'Vertical position of the still point, as a share of the document height.' },
      {
        key: 'quality', label: 'Quality', kind: 'select', default: 'good', options: [['draft', 'Draft'], ['good', 'Good'], ['best', 'Best']],
        why: 'Draft is fastest but can show ghost copies far from the centre; Best keeps long streaks smooth.',
      },
    ],
    describe: (p) => `${p.mode === 'zoom' ? 'Zoom' : 'Spin'}, ${fmt(num(p, 'amount'))}`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params, env: EffectEnv): State => ({
      mode: pick(p, 'mode', ['spin', 'zoom'] as const, 'spin'),
      amount: clampNum(p, 'amount', 10, 0, 100),
      cx: (clampNum(p, 'centerX', 50, 0, 100) / 100) * env.docW,
      cy: (clampNum(p, 'centerY', 50, 0, 100) / 100) * env.docH,
      quality: pick(p, 'quality', ['draft', 'good', 'best'] as const, 'good'),
      docW: env.docW, docH: env.docH,
    }),
    identity: (s: State) => s.amount <= 0,
    reach: () => Infinity,
    expandsAlpha: () => true,
    passes: (s: State) => radialPasses(s),
  },
};
