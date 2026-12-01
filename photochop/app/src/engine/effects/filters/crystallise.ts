// Crystallise: Voronoi cells, one jittered seed point per grid cell, each cell painted with the
// colour around its seed point (sampled from a soft copy, so a cell shows its area's colour rather
// than one stray pixel). Seed points come from the shared integer hash and distances are compared
// in exact integers (units of 1/16 px), so both paths pick the same cell for every pixel.
import { num } from '../common';
import { blurReach, gaussianPasses } from '../blur';
import { hashU32 } from '../glsl';
import type { EffectModule, Params, Pass } from '../types';
import { fmt, img, intParam, sampleBl } from './_shared';

interface State { size: number; seed: number }

/** Keeps cell coordinates positive for the hash (neighbours of cell 0 are -1). */
const OFF = 4096;
const SUB = 16;

const best = new Int32Array(2);
const t4 = new Float64Array(4);

/**
 * The winning seed point (in 1/16 px) for document pixel (x, y): nearest of the 3 x 3 neighbouring
 * cells, ties to the first in row-major order. Writes into out[0], out[1]. Pure and exact.
 */
export function crystalPoint(x: number, y: number, size: number, seed: number, out: Int32Array): void {
  const s16 = size * SUB, cx = Math.floor(x / size), cy = Math.floor(y / size);
  const qx = x * SUB + SUB / 2, qy = y * SUB + SUB / 2;
  let bd = 0x7fffffff;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const kx = cx + dx, ky = cy + dy;
      const px = kx * s16 + (hashU32(kx + OFF, ky + OFF, 2 * seed) % s16);
      const py = ky * s16 + (hashU32(kx + OFF, ky + OFF, 2 * seed + 1) % s16);
      const ex = px - qx, ey = py - qy, d = ex * ex + ey * ey;
      if (d < bd) { bd = d; out[0] = px; out[1] = py; }
    }
  }
}

function cellPass(s: State): Pass {
  return {
    name: 'crystals', inputs: ['soft'],
    glsl: `uniform int u_size;
uniform uint u_seed;
vec4 run(ivec2 p) {
  int s16 = u_size * ${SUB};
  ivec2 c = p / u_size;
  ivec2 q = p * ${SUB} + ${SUB / 2};
  int bd = 0x7fffffff;
  ivec2 bp = ivec2(0);
  for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    ivec2 k = c + ivec2(dx, dy);
    uint hx = uint(k.x + ${OFF}), hy = uint(k.y + ${OFF});
    ivec2 pt = k * s16 + ivec2(int(hashU(hx, hy, 2u * u_seed) % uint(s16)), int(hashU(hx, hy, 2u * u_seed + 1u) % uint(s16)));
    ivec2 e = pt - q;
    int d = e.x * e.x + e.y * e.y;
    if (d < bd) { bd = d; bp = pt; }
  }
  return soft_bl(vec2(bp) / ${SUB}.0);
}`,
    uniforms(u) { u.i('u_size', s.size); u.ui('u_seed', s.seed); },
    cpu(out, inp) {
      const S = img(inp, 'soft'), od = out.data, size = s.size, s16 = size * SUB;
      // Seed points of every cell the region can reach, hashed once (crystalPoint's rule).
      const c0x = Math.floor(out.x / size) - 1, c0y = Math.floor(out.y / size) - 1;
      const cw = Math.floor((out.x + out.w - 1) / size) + 2 - c0x, ch = Math.floor((out.y + out.h - 1) / size) + 2 - c0y;
      const pts = new Int32Array(cw * ch * 2);
      for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
        const kx = c0x + i, ky = c0y + j, k = (j * cw + i) * 2;
        pts[k] = kx * s16 + (hashU32(kx + OFF, ky + OFF, 2 * s.seed) % s16);
        pts[k + 1] = ky * s16 + (hashU32(kx + OFF, ky + OFF, 2 * s.seed + 1) % s16);
      }
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y, qy = gy * SUB + SUB / 2, cy = Math.floor(gy / size) - c0y;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, qx = gx * SUB + SUB / 2, cx = Math.floor(gx / size) - c0x;
          let bd = 0x7fffffff;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const k = ((cy + dy) * cw + cx + dx) * 2, ex = pts[k] - qx, ey = pts[k + 1] - qy, d = ex * ex + ey * ey;
            if (d < bd) { bd = d; best[0] = pts[k]; best[1] = pts[k + 1]; }
          }
          sampleBl(S, best[0] / SUB, best[1] / SUB, t4);
          od[o] = t4[0]; od[o + 1] = t4[1]; od[o + 2] = t4[2]; od[o + 3] = t4[3];
        }
      }
    },
  };
}

export const crystallise: EffectModule = {
  def: {
    type: 'crystallise', kind: 'filter', name: 'Crystallise', category: 'Pixelate',
    summary: 'Breaks the layer into irregular flat-coloured cells, like stained glass or crushed ice.',
    params: [
      { key: 'size', label: 'Cell size', kind: 'number', min: 3, max: 200, step: 1, unit: 'px', default: 20, scalesWithSize: true, why: 'Average width of a cell. Small cells keep the subject readable; big ones turn it abstract.' },
      { key: 'seed', label: 'Seed', kind: 'number', min: 0, max: 99999, step: 1, default: 1, why: 'Shuffles where the cells fall while keeping their size; the same seed always gives the same cells.' },
    ],
    describe: (p) => `${fmt(num(p, 'size'))} px`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => ({ size: intParam(p, 'size', 20, 3, 200), seed: intParam(p, 'seed', 1, 0, 99999) }),
    reach: (s: State) => 2 * s.size + blurReach(s.size / 4) + 2,
    expandsAlpha: () => true,
    passes: (s: State) => [...gaussianPasses('src', 'soft', s.size / 4), cellPass(s)],
  },
};
