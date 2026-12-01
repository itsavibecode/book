// Halftone: print-style dots (or lines) on a rotated screen. The tone comes from a soft copy (blur
// about half a dot), read at the pixel itself so it is continuous: no cell edges where float
// rounding could pick a neighbour's tone. Ink coverage sets the dot size through a periodic spot
// function (dots grow and merge smoothly into a checkerboard and then into holes, with a one-pixel
// anti-aliased edge). Monochrome uses one black screen; CMYK uses four screens at the standard
// angles (cyan 15, magenta 75, yellow 0, black 45, all offset by the angle control). The layer's
// own alpha is kept: dots never spill outside the layer.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { smoothPasses, smoothReach } from './_smooth';
import { clampNum, DEG, fmt, img, intParam, pick } from './_shared';
import { idxOf } from './unsharp-mask';

type Shape = 'round' | 'line';
type Mode = 'mono' | 'cmyk';
interface State { size: number; angle: number; shape: Shape; mode: Mode }

/** Ink 0..1 for coverage cov where the spot function is f (-1..1). */
export function inkFor(f: number, cov: number, size: number): number {
  // The threshold runs slightly past both ends, so coverage 0 has no ink and 1 is solid, continuously.
  const fw = Math.PI / size, t = (1 + 2 * fw) * (1 - 2 * Math.min(1, Math.max(0, cov)));
  return Math.min(1, Math.max(0, (f - t) / (2 * fw) + 0.5));
}

// Screen coordinates u = R(-a) q; the spot function uses cos(2 pi u / size), with the phase reduced
// to one period first (GPUs with coarse cos() for large arguments still agree with the CPU).
const SCREEN_GLSL = `
uniform float u_size;
uniform int u_round;
float spotInk(vec2 q, float a, float cov) {
  float ca = cos(a), sa = sin(a);
  vec2 u = vec2(ca * q.x + sa * q.y, -sa * q.x + ca * q.y);
  vec2 cu = cos(6.283185307179586 * fract(u / u_size));
  float f = u_round == 1 ? -(cu.x + cu.y) / 2.0 : -cu.y;
  float fw = 3.141592653589793 / u_size, t = (1.0 + 2.0 * fw) * (1.0 - 2.0 * clamp(cov, 0.0, 1.0));
  return clamp((f - t) / (2.0 * fw) + 0.5, 0.0, 1.0);
}
`;

const angs = new Float64Array(4);

function screenAngles(s: State): Float64Array {
  const base = s.angle * DEG;
  if (s.mode === 'mono') { angs[0] = base; return angs; }
  const off = base - 45 * DEG;
  angs[0] = off + 15 * DEG; angs[1] = off + 75 * DEG; angs[2] = off; angs[3] = off + 45 * DEG;
  return angs;
}

/**
 * Per screen, cos and sin of the column and row parts of w x u (w = 2 pi / size), so the CPU gets
 * cos(w ux) and cos(w uy) per pixel from the angle-sum identity instead of two cos() calls.
 */
function tables(out: { x: number; y: number; w: number; h: number }, size: number, a: Float64Array, screens: number): Float64Array[] {
  const w = (2 * Math.PI) / size, t: Float64Array[] = [];
  for (let k = 0; k < screens; k++) {
    const ang = Math.fround(a[k]), ca = Math.cos(ang), sa = Math.sin(ang);
    const col = new Float64Array(out.w * 4), row = new Float64Array(out.h * 4);
    for (let x = 0; x < out.w; x++) {
      const qx = x + out.x + 0.5;
      col[x * 4] = Math.cos(w * ca * qx); col[x * 4 + 1] = Math.sin(w * ca * qx);
      col[x * 4 + 2] = Math.cos(-w * sa * qx); col[x * 4 + 3] = Math.sin(-w * sa * qx);
    }
    for (let y = 0; y < out.h; y++) {
      const qy = y + out.y + 0.5;
      row[y * 4] = Math.cos(w * sa * qy); row[y * 4 + 1] = Math.sin(w * sa * qy);
      row[y * 4 + 2] = Math.cos(w * ca * qy); row[y * 4 + 3] = Math.sin(w * ca * qy);
    }
    t.push(col, row);
  }
  return t;
}

const ink = new Float64Array(4);

function dotsPass(s: State): Pass {
  const a = Float64Array.from(screenAngles(s));
  return {
    name: 'dots', inputs: ['src', 'soft'],
    glsl: `${SCREEN_GLSL}
uniform int u_cmyk;
uniform vec4 u_ang;
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  vec2 q = vec2(p) + 0.5;
  vec4 t = soft(p);
  vec3 s = t.a > 0.0 ? clamp(t.rgb / t.a, 0.0, 1.0) : vec3(1.0);
  vec3 o;
  if (u_cmyk == 0) {
    o = vec3(1.0 - spotInk(q, u_ang.x, 1.0 - lum(s)));
  } else {
    float k = 1.0 - max(s.r, max(s.g, s.b));
    vec3 cmy = k < 1.0 ? (1.0 - s - k) / (1.0 - k) : vec3(0.0);
    float ik = spotInk(q, u_ang.w, k);
    o = vec3(1.0 - spotInk(q, u_ang.x, cmy.x), 1.0 - spotInk(q, u_ang.y, cmy.y), 1.0 - spotInk(q, u_ang.z, cmy.z)) * (1.0 - ik);
  }
  return vec4(o * c.a, c.a);
}`,
    uniforms(u) {
      u.f('u_size', s.size); u.i('u_round', s.shape === 'round' ? 1 : 0); u.i('u_cmyk', s.mode === 'cmyk' ? 1 : 0);
      u.v4('u_ang', a[0], a[1], a[2], a[3]);
    },
    cpu(out, inp) {
      const S = img(inp, 'src'), soft = img(inp, 'soft'), d = S.data, od = out.data, round = s.shape === 'round';
      const screens = s.mode === 'mono' ? 1 : 4, tb = tables(out, s.size, a, screens);
      for (let y = 0; y < out.h; y++) {
        const ly = y + out.y - S.y;
        if (ly < 0 || ly >= S.h) continue;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const lx = x + out.x - S.x;
          if (lx < 0 || lx >= S.w) continue;
          const i = (ly * S.w + lx) * 4, al = d[i + 3];
          if (al === 0) continue;
          const k8 = al / 255;
          const j = idxOf(soft, x + out.x, y + out.y), sa = j < 0 ? 0 : soft.data[j + 3];
          const r = sa > 0 ? Math.min(1, soft.data[j] / sa) : 1, g = sa > 0 ? Math.min(1, soft.data[j + 1] / sa) : 1, b = sa > 0 ? Math.min(1, soft.data[j + 2] / sa) : 1;
          const kk0 = 1 - Math.max(r, g, b);
          for (let k = 0; k < screens; k++) {
            const col = tb[2 * k], row = tb[2 * k + 1], c4 = x * 4, r4 = y * 4;
            const cu = col[c4] * row[r4] - col[c4 + 1] * row[r4 + 1];
            const cv = col[c4 + 2] * row[r4 + 2] - col[c4 + 3] * row[r4 + 3];
            const f = round ? -(cu + cv) / 2 : -cv;
            const ch = k === 0 ? r : k === 1 ? g : b;
            const cov = screens === 1 ? 1 - (r * 0.3 + g * 0.59 + b * 0.11) : k === 3 ? kk0 : kk0 < 1 ? (1 - ch - kk0) / (1 - kk0) : 0;
            ink[k] = inkFor(f, cov, s.size);
          }
          if (screens === 1) {
            od[o] = od[o + 1] = od[o + 2] = (1 - ink[0]) * k8 * 255; od[o + 3] = al;
            continue;
          }
          const kk = 1 - ink[3];
          od[o] = (1 - ink[0]) * kk * k8 * 255; od[o + 1] = (1 - ink[1]) * kk * k8 * 255; od[o + 2] = (1 - ink[2]) * kk * k8 * 255; od[o + 3] = al;
        }
      }
    },
  };
}

export const halftone: EffectModule = {
  def: {
    type: 'halftone', kind: 'filter', name: 'Halftone', category: 'Pixelate',
    summary: 'Recreates printed dots, from newspaper photos to pop-art comics.',
    params: [
      { key: 'size', label: 'Dot size', kind: 'number', min: 3, max: 100, step: 1, unit: 'px', default: 8, scalesWithSize: true, why: 'Spacing of the dot grid. Small dots read as a tone from a distance; big dots become the graphic itself.' },
      { key: 'angle', label: 'Screen angle', kind: 'angle', min: -90, max: 90, step: 1, unit: '°', default: 45, why: 'Rotates the dot grid. 45 degrees is the classic newspaper angle and the least obvious to the eye.' },
      { key: 'shape', label: 'Dot shape', kind: 'select', default: 'round', options: [['round', 'Round'], ['line', 'Line']], why: 'Round dots look like print; lines look like an engraving or a banknote.' },
      { key: 'mode', label: 'Colour', kind: 'select', default: 'mono', options: [['mono', 'Black ink'], ['cmyk', 'CMYK screens']], why: 'Black ink gives a newspaper look; CMYK splits colour into four overlapping screens like a magazine.' },
    ],
    describe: (p) => `${fmt(num(p, 'size'))} px, ${p.mode === 'cmyk' ? 'CMYK' : 'black'}`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({
      size: intParam(p, 'size', 8, 3, 100), angle: clampNum(p, 'angle', 45, -90, 90),
      shape: pick(p, 'shape', ['round', 'line'] as const, 'round'), mode: pick(p, 'mode', ['mono', 'cmyk'] as const, 'mono'),
    }),
    reach: (s: State) => smoothReach(s.size / 2),
    // Output stays inside the layer's alpha, but the reduced-resolution blur inside reads past the
    // layer's bounds; true makes the CPU compute that margin too (see the note to the foundation).
    expandsAlpha: () => true,
    passes: (s: State) => [...smoothPasses('src', 'soft', s.size / 2), dotsPass(s)],
  },
};
