// Pixelate: true block averages (premultiplied, so each block's colour is weighted by
// alpha and transparent pixels add no colour), on a grid aligned to the document origin. The
// average runs as one pass at 1 / size resolution; the full-size pass reads each block's texel.
import { num } from '../common';
import type { EffectModule, Params, Pass } from '../types';
import { downPass, fmt, img, intParam } from './_shared';

interface PixState { size: number }

/** Full-resolution pass: each pixel takes its block's average; grout lines where local < g0 or >= size - g1. */
export function blockPass(size: number, g0: number, g1: number, grout: readonly number[]): Pass {
  return {
    name: 'blocks', inputs: ['cells'],
    glsl: `uniform int u_size;
uniform int u_g0;
uniform int u_g1;
uniform vec4 u_grout;
vec4 run(ivec2 p) {
  ivec2 c = p / u_size;
  vec4 v = cells(c);
  ivec2 l = p - c * u_size;
  if (l.x < u_g0 || l.y < u_g0 || l.x >= u_size - u_g1 || l.y >= u_size - u_g1) {
    float a = v.a * u_grout.a;
    return vec4(u_grout.rgb * a, a);
  }
  return v;
}`,
    uniforms(u) { u.i('u_size', size); u.i('u_g0', g0); u.i('u_g1', g1); u.v4('u_grout', grout[0] / 255, grout[1] / 255, grout[2] / 255, grout[3] / 255); },
    cpu(out, inp) {
      const C = img(inp, 'cells'), d = C.data, od = out.data;
      const gr = grout[0] / 255, gg = grout[1] / 255, gb = grout[2] / 255, ga = grout[3] / 255;
      for (let y = 0; y < out.h; y++) {
        const py = y + out.y, cy = Math.floor(py / size) - C.y, ly = py % size;
        const rowGrout = ly < g0 || ly >= size - g1;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const px = x + out.x, cx = Math.floor(px / size) - C.x, lx = px % size;
          if (cx < 0 || cy < 0 || cx >= C.w || cy >= C.h) continue;
          const i = (cy * C.w + cx) * 4;
          if (rowGrout || lx < g0 || lx >= size - g1) {
            const a = (d[i + 3] / 255) * ga;
            od[o] = gr * a * 255; od[o + 1] = gg * a * 255; od[o + 2] = gb * a * 255; od[o + 3] = a * 255;
          } else {
            od[o] = d[i]; od[o + 1] = d[i + 1]; od[o + 2] = d[i + 2]; od[o + 3] = d[i + 3];
          }
        }
      }
    },
  };
}

export const pixelate: EffectModule = {
  def: {
    type: 'pixelate', kind: 'filter', name: 'Pixelate', category: 'Pixelate',
    summary: 'Turns the layer into large square pixels: retro game art, or hiding a face or a number plate.',
    params: [
      { key: 'size', label: 'Block size', kind: 'number', min: 2, max: 200, step: 1, unit: 'px', default: 10, scalesWithSize: true, why: 'Width of each square. Bigger blocks hide more detail; for privacy make them at least a fifth of the face.' },
    ],
    describe: (p) => `${fmt(num(p, 'size'))} px`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): PixState => ({ size: intParam(p, 'size', 10, 2, 200) }),
    reach: (s: PixState) => s.size,
    expandsAlpha: () => true,
    passes: (s: PixState) => [downPass('src', 'cells', s.size), blockPass(s.size, 0, 0, [0, 0, 0, 0])],
  },
};
