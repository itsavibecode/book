// CPU helpers for effect passes. Each mirrors a GLSL accessor the pass runner generates, with the
// same arithmetic, so CPU and GL output agree (see Pass in types.ts).
import type { Rect } from '../types';
import type { FieldImg, Img, Lut3 } from './types';

export function newImg(x: number, y: number, w: number, h: number, scale = 1): Img {
  return { data: new Uint8ClampedArray(Math.max(0, w * h * 4)), x, y, w, h, scale };
}

/** Size of the document at a reduced resolution. */
export function scaledSize(docW: number, docH: number, scale: number): { w: number; h: number } {
  return { w: Math.ceil(docW / scale), h: Math.ceil(docH / scale) };
}

/** A document-space rect in scaled pixels (outer), clipped to the scaled document. */
export function scaledRegion(r: Rect, scale: number, docW: number, docH: number): Rect {
  const s = scaledSize(docW, docH, scale);
  const x0 = Math.max(0, Math.floor(r.x / scale)), y0 = Math.max(0, Math.floor(r.y / scale));
  const x1 = Math.min(s.w, Math.ceil((r.x + r.w) / scale)), y1 = Math.min(s.h, Math.ceil((r.y + r.h) / scale));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** Byte index of pixel (x, y) in img, or -1 outside it (GLSL: N(p) returns vec4(0) there). */
export function at(img: Img, x: number, y: number): number {
  const lx = x - img.x, ly = y - img.y;
  if (lx < 0 || ly < 0 || lx >= img.w || ly >= img.h) return -1;
  return (ly * img.w + lx) * 4;
}

/** Channel c (0..3) of pixel (x, y) as 0..1, 0 outside. */
export function px(img: Img, x: number, y: number, c: number): number {
  const i = at(img, x, y);
  return i < 0 ? 0 : img.data[i + c] / 255;
}

/**
 * Bilinear sample at continuous position (qx, qy) (pixel i's centre is i + 0.5), 0..1 per channel,
 * transparent outside; same maths as the generated GLSL N_bl(vec2 q). Writes 4 values at out[o].
 */
export function bilinear(img: Img, qx: number, qy: number, out: Float32Array | Float64Array, o = 0): void {
  const fx = qx - 0.5, fy = qy - 0.5;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const tx = fx - ix, ty = fy - iy;
  const i00 = at(img, ix, iy), i10 = at(img, ix + 1, iy), i01 = at(img, ix, iy + 1), i11 = at(img, ix + 1, iy + 1);
  const d = img.data;
  for (let c = 0; c < 4; c++) {
    const a = i00 < 0 ? 0 : d[i00 + c], b = i10 < 0 ? 0 : d[i10 + c];
    const e = i01 < 0 ? 0 : d[i01 + c], f = i11 < 0 ? 0 : d[i11 + c];
    const top = a + (b - a) * tx, bot = e + (f - e) * tx;
    out[o + c] = (top + (bot - top) * ty) / 255;
  }
}

/** Float c of field pixel (x, y); outside, f.fill[c] or 0 (GLSL: N(p).xyzw). */
export function fieldAt(f: FieldImg, x: number, y: number, c: number): number {
  const lx = x - f.x, ly = y - f.y;
  if (lx < 0 || ly < 0 || lx >= f.w || ly >= f.h) return f.fill ? f.fill[c] ?? 0 : 0;
  return f.data[(ly * f.w + lx) * f.channels + c];
}

/** Trilinear LUT lookup of a straight colour 0..1 (GLSL: vec3 N(vec3 c)). Writes 3 values at out[o]. */
export function lut3(l: Lut3, r: number, g: number, b: number, out: Float32Array | Float64Array, o = 0): void {
  const n = l.size, m = n - 1, top = Math.max(0, m - 1), d = l.data;
  const fr = Math.min(Math.max(r, 0), 1) * m, fg = Math.min(Math.max(g, 0), 1) * m, fb = Math.min(Math.max(b, 0), 1) * m;
  const r0 = Math.min(Math.floor(fr), top), g0 = Math.min(Math.floor(fg), top), b0 = Math.min(Math.floor(fb), top);
  const r1 = Math.min(r0 + 1, m), g1 = Math.min(g0 + 1, m), b1 = Math.min(b0 + 1, m);
  const tr = fr - r0, tg = fg - g0, tb = fb - b0;
  // Corner indices (times 3); red runs fastest, then green, then blue.
  const i000 = ((b0 * n + g0) * n + r0) * 3, i100 = ((b0 * n + g0) * n + r1) * 3;
  const i010 = ((b0 * n + g1) * n + r0) * 3, i110 = ((b0 * n + g1) * n + r1) * 3;
  const i001 = ((b1 * n + g0) * n + r0) * 3, i101 = ((b1 * n + g0) * n + r1) * 3;
  const i011 = ((b1 * n + g1) * n + r0) * 3, i111 = ((b1 * n + g1) * n + r1) * 3;
  for (let c = 0; c < 3; c++) {
    const c00 = d[i000 + c] + (d[i100 + c] - d[i000 + c]) * tr;
    const c10 = d[i010 + c] + (d[i110 + c] - d[i010 + c]) * tr;
    const c01 = d[i001 + c] + (d[i101 + c] - d[i001 + c]) * tr;
    const c11 = d[i011 + c] + (d[i111 + c] - d[i011 + c]) * tr;
    const c0 = c00 + (c10 - c00) * tg, c1 = c01 + (c11 - c01) * tg;
    out[o + c] = c0 + (c1 - c0) * tb;
  }
}

/** Straight -> premultiplied, in place or into dst (same placement). Rounds like a GL RGBA8 write. */
export function premultiply(src: Img, dst: Img = src): Img {
  const s = src.data, d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    const a = s[i + 3];
    if (a === 255) { if (d !== s) { d[i] = s[i]; d[i + 1] = s[i + 1]; d[i + 2] = s[i + 2]; d[i + 3] = 255; } continue; }
    d[i] = (s[i] * a) / 255; d[i + 1] = (s[i + 1] * a) / 255; d[i + 2] = (s[i + 2] * a) / 255; d[i + 3] = a;
  }
  return dst;
}

/** Premultiplied -> straight, in place or into dst. Transparent pixels become (0, 0, 0, 0). */
export function unpremultiply(src: Img, dst: Img = src): Img {
  const s = src.data, d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    const a = s[i + 3];
    if (a === 0) { d[i] = 0; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = 0; continue; }
    if (a === 255) { if (d !== s) { d[i] = s[i]; d[i + 1] = s[i + 1]; d[i + 2] = s[i + 2]; d[i + 3] = 255; } continue; }
    const k = 255 / a;
    d[i] = s[i] * k; d[i + 1] = s[i + 1] * k; d[i + 2] = s[i + 2] * k; d[i + 3] = a;
  }
  return dst;
}

export function cloneImg(src: Img): Img {
  return { ...src, data: src.data.slice() };
}

/** Copies the overlap of src into dst (same scale), replacing pixels. */
export function copyInto(dst: Img, src: { data: Uint8ClampedArray; x: number; y: number; w: number; h: number }): void {
  const x0 = Math.max(dst.x, src.x), x1 = Math.min(dst.x + dst.w, src.x + src.w);
  const y0 = Math.max(dst.y, src.y), y1 = Math.min(dst.y + dst.h, src.y + src.h);
  if (x1 <= x0 || y1 <= y0) return;
  for (let y = y0; y < y1; y++) {
    const s = ((y - src.y) * src.w + (x0 - src.x)) * 4;
    dst.data.set(src.data.subarray(s, s + (x1 - x0) * 4), ((y - dst.y) * dst.w + (x0 - dst.x)) * 4);
  }
}
