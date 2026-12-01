// Liquify (the effect): resamples the layer through a displacement field asset made in the Liquify
// workspace (../liquify.ts, createLiquify). Output pixel q shows the layer at q + offset(q), the
// offset interpolated bilinearly between field nodes that span the document, the colour sampled
// bilinearly (premultiplied, transparent outside the layer). No asset, or an all-zero field, is an
// identity and the stage is skipped; a missing asset skips it too (the pipeline's rule).
import type { EffectEnv, EffectModule, FieldImg, Params, Pass } from '../types';
import { maxOffset } from '../liquify';
import { img, sampleBl } from './_shared';

interface State { id: string; max: number; kx: number; ky: number }

const t4 = new Float64Array(4);

function assetId(p: Params): string {
  const v = p.field;
  return v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { asset?: unknown }).asset === 'string' ? (v as { asset: string }).asset : '';
}

function warpPass(s: State): Pass {
  return {
    name: 'liquified', inputs: ['src', 'field'],
    glsl: `uniform vec2 u_k;
vec2 disp(vec2 q) {
  vec2 g = q * u_k, i = floor(g), t = g - i;
  ivec2 b = ivec2(i);
  vec2 a = field(b).xy, c = field(b + ivec2(1, 0)).xy, d = field(b + ivec2(0, 1)).xy, e = field(b + ivec2(1, 1)).xy;
  return mix(mix(a, c, t.x), mix(d, e, t.x), t.y);
}
vec4 run(ivec2 p) {
  vec2 q = vec2(p) + 0.5;
  return src_bl(q + disp(q));
}`,
    uniforms(u) { u.v2('u_k', s.kx, s.ky); },
    cpu(out, inp) {
      const S = img(inp, 'src'), F = inp.field as FieldImg, fd = F.data, fw = F.w, fh = F.h, od = out.data;
      const node = (i: number, j: number, c: number): number => (i < 0 || j < 0 || i >= fw || j >= fh ? 0 : fd[(j * fw + i) * 2 + c]);
      for (let y = 0; y < out.h; y++) {
        const qy = y + out.y + 0.5, gy = qy * s.ky, j = Math.floor(gy), ty = gy - j;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const qx = x + out.x + 0.5, gx = qx * s.kx, i = Math.floor(gx), tx = gx - i;
          let ox = 0, oy = 0;
          for (let c = 0; c < 2; c++) {
            const a = node(i, j, c), b = node(i + 1, j, c), d = node(i, j + 1, c), e = node(i + 1, j + 1, c);
            const top = a + (b - a) * tx, bot = d + (e - d) * tx, v = top + (bot - top) * ty;
            if (c === 0) ox = v; else oy = v;
          }
          sampleBl(S, qx + ox, qy + oy, t4);
          od[o] = t4[0]; od[o + 1] = t4[1]; od[o + 2] = t4[2]; od[o + 3] = t4[3];
        }
      }
    },
  };
}

export const liquify: EffectModule = {
  def: {
    type: 'liquify', kind: 'filter', name: 'Liquify', category: 'Distort', editor: 'liquify',
    summary: 'Push, bloat, pucker and twirl parts of the layer by hand; stays re-editable.',
    params: [
      {
        key: 'field', label: 'Displacement', kind: 'asset', assetKind: 'field', default: { asset: '' },
        why: 'The brush strokes made in the Liquify workspace. Open the workspace again to keep editing them.',
      },
    ],
    describe: (p) => (assetId(p) ? 'Edited' : 'No changes yet'),
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params, env: EffectEnv): State => {
      const id = assetId(p), a = id ? env.assets.get(id) : undefined;
      if (!a || a.kind !== 'field' || a.w < 2 || a.h < 2) return { id, max: 0, kx: 0, ky: 0 };
      return { id, max: maxOffset(a.data), kx: (a.w - 1) / env.docW, ky: (a.h - 1) / env.docH };
    },
    identity: (s: State) => !s.id || s.max === 0,
    reach: (s: State) => Math.ceil(s.max) + 2,
    expandsAlpha: () => true,
    aux: (s: State) => [{ name: 'field', kind: 'asset', id: s.id, assetKind: 'field' }],
    passes: (s: State) => [warpPass(s)],
  },
};
