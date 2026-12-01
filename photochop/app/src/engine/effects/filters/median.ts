// Median: each channel becomes the middle value of a square window, which removes specks and
// scratches without blurring edges. Premultiplied values stay valid (if every r <= a, the medians
// keep r <= a). CPU: Huang's sliding histogram per channel (cost per pixel grows with the radius,
// not its square); GL: an 8-step binary search over the 0..255 range counting the window.
// Radii above 4 px run at reduced resolution (box down, median, bilinear up).
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { downPass, fmt, img, intParam, reduceFactor, upPass } from './_shared';

interface State { r: number }

const FULL_RES_LIMIT = 4;
const hist = new Int32Array(4 * 256);
const med = new Int32Array(4), below = new Int32Array(4);

/** Median of each channel over a (2r + 1)^2 window; outside the input counts as 0. */
export function medianPass(input: string, output: string, r: number, scale = 1): Pass {
  return {
    name: output, inputs: [input], scale,
    glsl: `uniform int u_r;
vec4 run(ivec2 p) {
  int n = (2 * u_r + 1) * (2 * u_r + 1);
  ivec4 half4 = ivec4(n / 2);
  ivec4 lo = ivec4(0), hi = ivec4(255);
  for (int it = 0; it < 8; it++) {
    ivec4 mid = (lo + hi) / 2;
    vec4 thr = (vec4(mid) + 0.5) / 255.0;
    ivec4 cnt = ivec4(0);
    for (int dy = -u_r; dy <= u_r; dy++) for (int dx = -u_r; dx <= u_r; dx++) {
      cnt += ivec4(lessThanEqual(${input}(p + ivec2(dx, dy)), thr));
    }
    bvec4 g = greaterThan(cnt, half4);
    hi = ivec4(mix(vec4(hi), vec4(mid), vec4(g)));
    lo = ivec4(mix(vec4(mid + 1), vec4(lo), vec4(g)));
  }
  return vec4(lo) / 255.0;
}`,
    uniforms(u) { u.i('u_r', r); },
    cpu(out, inp) {
      const s = img(inp, input), d = s.data, od = out.data, H = hist;
      const n = (2 * r + 1) * (2 * r + 1), half = n >> 1;
      for (let y = 0; y < out.h; y++) {
        H.fill(0);
        const cy = y + out.y - s.y, cx0 = out.x - s.x;
        // Window for the first pixel of the row.
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) addPx(s, d, H, cx0 + dx, cy + dy, 1);
        for (let c = 0; c < 4; c++) {
          let m = 0, lt = 0;
          const b = c * 256;
          while (lt + H[b + m] <= half) { lt += H[b + m]; m++; }
          med[c] = m; below[c] = lt;
        }
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          if (x > 0) {
            const cx = cx0 + x;
            for (let dy = -r; dy <= r; dy++) { slide(s, d, H, cx - r - 1, cy + dy, -1); slide(s, d, H, cx + r, cy + dy, 1); }
            for (let c = 0; c < 4; c++) {
              let m = med[c], lt = below[c];
              const b = c * 256;
              while (lt > half) { m--; lt -= H[b + m]; }
              while (lt + H[b + m] <= half) { lt += H[b + m]; m++; }
              med[c] = m; below[c] = lt;
            }
          }
          od[o] = med[0]; od[o + 1] = med[1]; od[o + 2] = med[2]; od[o + 3] = med[3];
        }
      }
    },
  };
}

/** Adds (k = 1) a pixel's four values to the histograms (no running-median bookkeeping). */
function addPx(s: { w: number; h: number }, d: Uint8ClampedArray, H: Int32Array, x: number, y: number, k: number): void {
  if (x < 0 || y < 0 || x >= s.w || y >= s.h) { H[0] += k; H[256] += k; H[512] += k; H[768] += k; return; }
  const i = (y * s.w + x) * 4;
  H[d[i]] += k; H[256 + d[i + 1]] += k; H[512 + d[i + 2]] += k; H[768 + d[i + 3]] += k;
}

/** Adds or removes one pixel and keeps each channel's "count below the median" in step. */
function slide(s: { w: number; h: number }, d: Uint8ClampedArray, H: Int32Array, x: number, y: number, k: number): void {
  const inside = x >= 0 && y >= 0 && x < s.w && y < s.h, i = inside ? (y * s.w + x) * 4 : 0;
  for (let c = 0; c < 4; c++) {
    const v = inside ? d[i + c] : 0;
    H[c * 256 + v] += k;
    if (v < med[c]) below[c] += k;
  }
}

/** Median of `input` with radius r into `output` (reduced resolution above 4 px). */
export function medianPasses(input: string, output: string, r: number): Pass[] {
  const f = reduceFactor(r, FULL_RES_LIMIT);
  if (f === 1) return [medianPass(input, output, r)];
  const rr = Math.max(1, Math.round(r / f));
  return [downPass(input, `${output}_d`, f), medianPass(`${output}_d`, `${output}_m`, rr, f), upPass(`${output}_m`, output, f)];
}

export function medianReach(r: number): number {
  return r + 3 * reduceFactor(r, FULL_RES_LIMIT);
}

export const median: EffectModule = {
  def: {
    type: 'median', kind: 'filter', name: 'Median', category: 'Noise',
    summary: 'Removes specks, salt-and-pepper noise and small scratches while keeping edges sharp.',
    params: [
      {
        key: 'radius', label: 'Radius', kind: 'number', min: 1, max: 64, step: 1, unit: 'px', default: 2, scalesWithSize: true,
        why: 'Specks smaller than about this size disappear. Large radii flatten the picture into a painted look.',
      },
    ],
    describe: (p) => `${fmt(num(p, 'radius'))} px`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ r: intParam(p, 'radius', 2, 1, 64) }),
    reach: (s: State) => medianReach(s.r),
    expandsAlpha: () => true,
    passes: (s: State) => medianPasses('src', 'median', s.r),
  },
};
