// Layer bounds for styles (EffectEnv.layerBounds): the box of the pixels with alpha > 0 of a
// style's 'src', clipped to the document, (0, 0, 1, 1) when there are none. Computed once per
// alpha change by the stack and shared by every style that asks (usesBounds), so "Align with
// layer" gradients need no passes of their own.
//  - CPU: a scan of the image (docAlphaBounds).
//  - GL: from the distance field's alpha read-back when there is one; otherwise two reduction
//    passes (16 x 16 blocks, then the whole) and a read-back of two texels (glAlphaBounds).
// Both give the same integers.
import type { Rect } from '../types';
import type { GlRunner, Target } from './gl-runner';
import { runPassesGl, type GlInput } from './passes';
import type { Pass } from './types';

const EMPTY: Rect = { x: 0, y: 0, w: 1, h: 1 };

export interface AlphaImage { data: Uint8ClampedArray; x: number; y: number; w: number; h: number }

/** Bounds of alpha > 0 inside [0, docW) x [0, docH); (0, 0, 1, 1) when there is none. */
export function docAlphaBounds(src: AlphaImage, docW: number, docH: number): Rect {
  const x0 = Math.max(0, src.x), y0 = Math.max(0, src.y);
  const x1 = Math.min(docW, src.x + src.w), y1 = Math.min(docH, src.y + src.h);
  if (x1 <= x0 || y1 <= y0) return { ...EMPTY };
  let bx0 = x1, by0 = y1, bx1 = -1, by1 = -1;
  const d = src.data;
  for (let y = y0; y < y1; y++) {
    let i = ((y - src.y) * src.w + (x0 - src.x)) * 4 + 3;
    for (let x = x0; x < x1; x++, i += 4) {
      if (d[i] === 0) continue;
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (y < by0) by0 = y;
      by1 = y;
    }
  }
  return bx1 < 0 ? { ...EMPTY } : { x: bx0, y: by0, w: bx1 - bx0 + 1, h: by1 - by0 + 1 };
}

/** Block size of the first reduction pass. */
const BLOCK = 16;
const noCpu = (): void => { throw new Error('GL-only pass'); };

/**
 * Two GL reduction passes: 'bnd_b' per 16 x 16 block (offsets of the first and last covered
 * pixel), then 'bnd' with the whole box packed as 16-bit integers in texels (0, 0) = x0, x1 and
 * (1, 0) = y0, y1 (low byte, high byte).
 */
function reductionPasses(docW: number): Pass[] {
  const s2 = Math.max(1, Math.ceil(docW / 2));
  return [
    {
      name: 'bnd_b', inputs: ['src'], scale: BLOCK, cpu: noCpu,
      glsl: `vec4 run(ivec2 p) {
  ivec2 o = p * ${BLOCK};
  int x0 = 255, x1 = -1, y0 = 255, y1 = -1;
  for (int j = 0; j < ${BLOCK}; j++) for (int i = 0; i < ${BLOCK}; i++) {
    if (src(o + ivec2(i, j)).a > 0.0) { x0 = min(x0, i); x1 = max(x1, i); y0 = min(y0, j); y1 = max(y1, j); }
  }
  if (x1 < 0) return vec4(1.0, 0.0, 1.0, 0.0);
  return vec4(float(x0), float(x1), float(y0), float(y1)) / 255.0;
}`,
    },
    {
      name: 'bnd', inputs: ['bnd_b'], scale: s2, cpu: noCpu,
      glsl: `vec4 run(ivec2 p) {
  if (p.y != 0 || p.x > 1) return vec4(0.0);
  int X0 = 1 << 30, X1 = -1, Y0 = 1 << 30, Y1 = -1;
  for (int by = 0; by < bnd_b_size.y; by++) for (int bx = 0; bx < bnd_b_size.x; bx++) {
    ivec4 q = ivec4(bnd_b(ivec2(bx, by)) * 255.0 + 0.5);
    if (q.x == 255) continue;
    X0 = min(X0, bx * ${BLOCK} + q.x); X1 = max(X1, bx * ${BLOCK} + q.y);
    Y0 = min(Y0, by * ${BLOCK} + q.z); Y1 = max(Y1, by * ${BLOCK} + q.w);
  }
  if (X1 < 0) { X0 = 0; X1 = -1; Y0 = 0; Y1 = -1; }
  ivec2 v = p.x == 0 ? ivec2(X0, X1 + 1) : ivec2(Y0, Y1 + 1);
  return vec4(float(v.x & 255), float(v.x >> 8), float(v.y & 255), float(v.y >> 8)) / 255.0;
}`,
    },
  ];
}

/**
 * Bounds of alpha > 0 of a document-sized target (premultiplied or straight: only alpha is read).
 * Reads back two texels; the result equals docAlphaBounds of the same pixels.
 */
export function glAlphaBounds(r: GlRunner, src: Target, docW: number, docH: number): Rect {
  // Narrow documents: the packed result needs two texels in a row; a full read is tiny anyway.
  if (docW < 2 * BLOCK) return docAlphaBounds({ data: r.read(src), x: 0, y: 0, w: docW, h: docH }, docW, docH);
  const input: GlInput = { kind: 'img', tex: src.tex, w: src.w, h: src.h, scale: 1 };
  const out = runPassesGl(r, reductionPasses(docW), { src: input }, docW, docH);
  try {
    const px = r.read(out.target, 0, 0, 2, 1);
    // Stored values: x0, x1 + 1, y0, y1 + 1 (an empty box stores x1 + 1 = 0).
    const x0 = px[0] + px[1] * 256, x1 = px[2] + px[3] * 256, y0 = px[4] + px[5] * 256, y1 = px[6] + px[7] * 256;
    return x1 <= x0 || y1 <= y0 ? { ...EMPTY } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  } finally {
    r.release(out.target);
  }
}
