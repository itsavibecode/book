// Lens correction: undoes barrel or pincushion distortion with a radial model (source radius =
// r x (1 - k r^2), r normalised to the half diagonal), corrects or adds a vignette, and scales the
// red and blue channels slightly to cancel colour fringing. Every channel is a bilinear sample of
// premultiplied colour, transparent outside the layer. "Scale to fill" zooms in just enough that
// the corners never read outside the picture.
import { num } from '../common';
import type { EffectEnv, EffectModule, Params, Pass } from '../types';
import { clampNum, fmt, img, sampleBl, smoothstep } from './_shared';

interface State {
  k: number; vig: number; mid: number; fr: number; fb: number; zoom: number; cx: number; cy: number; rc: number;
}

const DIST_K = 0.25;   // distortion 100 -> k = 0.25
const FRINGE = 0.005;  // fringe 100 -> 0.5 percent channel scale

/** Zoom that keeps the corners inside the picture (1 when nothing reads outside). */
export function fillZoom(k: number, fr: number, fb: number): number {
  const worst = (z: number) => (1 / z) * (1 - k / (z * z)) * (1 + Math.max(0, fr, fb));
  if (worst(1) <= 1) return 1;
  let lo = 1, hi = 4;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (worst(m) > 1) lo = m; else hi = m; }
  return hi;
}

const tr = new Float64Array(4), tg = new Float64Array(4), tb = new Float64Array(4);

function lensPass(s: State): Pass {
  return {
    name: 'corrected', inputs: ['src'],
    glsl: `uniform vec2 u_c;
uniform float u_rc;
uniform float u_k;
uniform float u_zoom;
uniform vec2 u_fringe;
uniform vec2 u_vig;
vec4 run(ivec2 p) {
  vec2 u = (vec2(p) + 0.5 - u_c) / u_rc;
  float r = length(u);
  vec2 uz = u / u_zoom;
  vec2 g = uz * (1.0 - u_k * dot(uz, uz));
  vec4 cr = src_bl(u_c + g * (1.0 + u_fringe.x) * u_rc);
  vec4 cg = src_bl(u_c + g * u_rc);
  vec4 cb = src_bl(u_c + g * (1.0 + u_fringe.y) * u_rc);
  float a = max(cr.a, max(cg.a, cb.a));
  float gain = 1.0 + u_vig.x * smoothstep(u_vig.y, 1.0, r);
  return vec4(min(vec3(cr.r, cg.g, cb.b) * gain, vec3(a)), a);
}`,
    uniforms(u) {
      u.v2('u_c', s.cx, s.cy); u.f('u_rc', s.rc); u.f('u_k', s.k); u.f('u_zoom', s.zoom);
      u.v2('u_fringe', s.fr, s.fb); u.v2('u_vig', s.vig, s.mid);
    },
    cpu(out, inp) {
      const S = img(inp, 'src'), od = out.data;
      for (let y = 0; y < out.h; y++) {
        const uy = (y + out.y + 0.5 - s.cy) / s.rc;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const ux = (x + out.x + 0.5 - s.cx) / s.rc, r = Math.hypot(ux, uy);
          const zx = ux / s.zoom, zy = uy / s.zoom, f = 1 - s.k * (zx * zx + zy * zy);
          const gx = zx * f, gy = zy * f;
          sampleBl(S, s.cx + gx * (1 + s.fr) * s.rc, s.cy + gy * (1 + s.fr) * s.rc, tr);
          sampleBl(S, s.cx + gx * s.rc, s.cy + gy * s.rc, tg);
          sampleBl(S, s.cx + gx * (1 + s.fb) * s.rc, s.cy + gy * (1 + s.fb) * s.rc, tb);
          const a = Math.max(tr[3], tg[3], tb[3]), gain = 1 + s.vig * smoothstep(s.mid, 1, r);
          od[o] = Math.min(tr[0] * gain, a); od[o + 1] = Math.min(tg[1] * gain, a); od[o + 2] = Math.min(tb[2] * gain, a); od[o + 3] = a;
        }
      }
    },
  };
}

export const lensCorrection: EffectModule = {
  def: {
    type: 'lensCorrection', kind: 'filter', name: 'Lens correction', category: 'Distort',
    summary: 'Straightens bowed lines, evens out dark corners and removes colour fringes from wide-angle shots.',
    params: [
      { key: 'distortion', label: 'Remove distortion', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Positive straightens lines that bow outward (barrel, wide angles); negative fixes lines that bow inward (pincushion, zooms).' },
      { key: 'vignette', label: 'Vignette', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Positive brightens dark lens corners; negative darkens them on purpose.' },
      { key: 'midpoint', label: 'Vignette midpoint', kind: 'number', min: 0, max: 100, step: 1, default: 50, why: 'How far from the centre the vignette correction begins. Lower values reach further in.' },
      { key: 'fringeRed', label: 'Red fringe', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Scales the red channel slightly to line it up with green; use it on red or cyan edges near the corners.' },
      { key: 'fringeBlue', label: 'Blue fringe', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Scales the blue channel slightly to line it up with green; use it on blue or yellow edges near the corners.' },
      { key: 'scale', label: 'Scale', kind: 'number', min: 50, max: 150, step: 1, unit: '%', default: 100, why: 'Zooms the corrected picture. Zoom in to crop away empty corners, out to see everything.' },
      { key: 'fill', label: 'Scale to fill', kind: 'bool', default: false, why: 'Zooms in automatically just enough that no transparent corners appear after correcting pincushion distortion.' },
    ],
    describe: (p) => `${fmt(num(p, 'distortion'))}, vignette ${fmt(num(p, 'vignette'))}`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params, env: EffectEnv): State => {
      const k = (clampNum(p, 'distortion', 0, -100, 100) / 100) * DIST_K;
      const fr = (clampNum(p, 'fringeRed', 0, -100, 100) / 100) * FRINGE, fb = (clampNum(p, 'fringeBlue', 0, -100, 100) / 100) * FRINGE;
      const manual = clampNum(p, 'scale', 100, 50, 150) / 100, fill = p.fill === true;
      const zoom = manual * (fill ? fillZoom(k, fr, fb) : 1);
      const cx = env.docW / 2, cy = env.docH / 2;
      return { k, vig: clampNum(p, 'vignette', 0, -100, 100) / 100, mid: (clampNum(p, 'midpoint', 50, 0, 100) / 100) * 0.95, fr, fb, zoom, cx, cy, rc: Math.max(1, Math.hypot(cx, cy)) };
    },
    identity: (s: State) => s.k === 0 && s.vig === 0 && s.fr === 0 && s.fb === 0 && s.zoom === 1,
    reach: () => Infinity,
    expandsAlpha: () => true,
    passes: (s: State) => [lensPass(s)],
  },
};
