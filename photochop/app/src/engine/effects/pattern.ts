// Pattern tiling: a pattern asset repeated over the document at a scale and angle, anchored at
// the document origin (tiles stay put when a layer moves). Sampling is bilinear on premultiplied
// texels with wrap-around, so scaled and rotated patterns stay seamless and transparent texels do
// not bleed colour; at scale 1 and angle 0 every pixel is exactly one texel. The CPU functions
// and the GLSL below do the same arithmetic.
import type { Asset, Rect } from '../types';
import { makeImageData } from '../util';
import { newImg } from './img';
import type { Img, Uniforms } from './types';

export type PatternAsset = Extract<Asset, { kind: 'pattern' }>;

/** Scale factor limits (1 = one texel per document pixel). */
export const PATTERN_SCALE_MIN = 0.01;
export const PATTERN_SCALE_MAX = 10;

/** Inverse mapping document -> pattern space: u = (x * a - y * b), v = (x * b + y * a). */
export interface PatternMap { a: number; b: number }

export function patternMap(scale: number, angleDeg: number): PatternMap {
  const s = Math.min(PATTERN_SCALE_MAX, Math.max(PATTERN_SCALE_MIN, Number.isFinite(scale) ? scale : 1));
  const r = ((Number.isFinite(angleDeg) ? angleDeg : 0) * Math.PI) / 180;
  return { a: Math.cos(r) / s, b: Math.sin(r) / s };
}

/** A pattern as the texel source (straight RGBA8, any size). */
export interface PatternSrc { data: Uint8ClampedArray | ArrayLike<number>; w: number; h: number }

/** Wraps a continuous texel coordinate (centre of texel i at i + 0.5) into [0, n). */
function wrap(f: number, n: number): number {
  let w = f - n * Math.floor(f / n);
  if (w >= n) w -= n;
  return w;
}

/**
 * Straight RGBA (0..255 floats) of the tiled pattern at document position (qx, qy) into
 * out[o..o+3]. Same maths as patternAt in GLSL.
 */
export function samplePattern(p: PatternSrc, m: PatternMap, qx: number, qy: number, out: Float32Array | Float64Array, o = 0): void {
  const fu = wrap(qx * m.a - qy * m.b - 0.5, p.w), fv = wrap(qx * m.b + qy * m.a - 0.5, p.h);
  const x0 = Math.floor(fu), y0 = Math.floor(fv), tx = fu - x0, ty = fv - y0;
  const x1 = x0 + 1 >= p.w ? 0 : x0 + 1, y1 = y0 + 1 >= p.h ? 0 : y0 + 1;
  const d = p.data;
  const i00 = (y0 * p.w + x0) * 4, i10 = (y0 * p.w + x1) * 4, i01 = (y1 * p.w + x0) * 4, i11 = (y1 * p.w + x1) * 4;
  const a00 = d[i00 + 3], a10 = d[i10 + 3], a01 = d[i01 + 3], a11 = d[i11 + 3];
  const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
  const a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
  if (a <= 0) { out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0; return; }
  for (let c = 0; c < 3; c++) {
    const v = (d[i00 + c] * a00 * w00 + d[i10 + c] * a10 * w10 + d[i01 + c] * a01 * w01 + d[i11 + c] * a11 * w11) / a;
    out[o + c] = v > 255 ? 255 : v;
  }
  out[o + 3] = a;
}

const tmp = new Float64Array(4);

/**
 * Tiles the pattern over the part of out that lies inside bounds (straight RGBA8, out's own
 * placement); the tiling is anchored at the document origin whatever bounds is.
 */
export function renderPattern(pattern: PatternAsset, scale: number, angle: number, bounds: Rect, out: Img): void {
  const p: PatternSrc = { data: pattern.image.data, w: pattern.image.width, h: pattern.image.height };
  if (p.w <= 0 || p.h <= 0) return;
  const m = patternMap(scale, angle);
  const x0 = Math.max(out.x, bounds.x), x1 = Math.min(out.x + out.w, bounds.x + bounds.w);
  const y0 = Math.max(out.y, bounds.y), y1 = Math.min(out.y + out.h, bounds.y + bounds.h);
  const od = out.data;
  for (let y = y0; y < y1; y++) {
    for (let x = x0, o = ((y - out.y) * out.w + (x0 - out.x)) * 4; x < x1; x++, o += 4) {
      samplePattern(p, m, x + 0.5, y + 0.5, tmp);
      od[o] = tmp[0]; od[o + 1] = tmp[1]; od[o + 2] = tmp[2]; od[o + 3] = tmp[3];
    }
  }
}

/**
 * GLSL: `vec4 patternAt(vec2 q)` (straight 0..1) reading an input named `pat` (the pattern asset
 * as an aux input), with the uniform set by patternUniforms.
 */
export function patternGlsl(): string {
  return /* glsl */ `
uniform vec2 u_pmap;
vec4 patTap(int x, int y) { vec4 v = pat(ivec2(x, y)); return vec4(v.rgb * v.a, v.a); }
float patWrap(float f, float n) { float w = f - n * floor(f / n); if (w >= n) w -= n; return w; }
vec4 patternAt(vec2 q) {
  vec2 n = vec2(pat_size);
  float fu = patWrap(q.x * u_pmap.x - q.y * u_pmap.y - 0.5, n.x);
  float fv = patWrap(q.x * u_pmap.y + q.y * u_pmap.x - 0.5, n.y);
  int x0 = int(floor(fu)), y0 = int(floor(fv));
  float tx = fu - float(x0), ty = fv - float(y0);
  int x1 = x0 + 1 >= pat_size.x ? 0 : x0 + 1;
  int y1 = y0 + 1 >= pat_size.y ? 0 : y0 + 1;
  vec4 c = patTap(x0, y0) * ((1.0 - tx) * (1.0 - ty)) + patTap(x1, y0) * (tx * (1.0 - ty))
         + patTap(x0, y1) * ((1.0 - tx) * ty) + patTap(x1, y1) * (tx * ty);
  if (c.a <= 0.0) return vec4(0.0);
  return vec4(min(c.rgb / c.a, vec3(1.0)), c.a);
}
`;
}

export function patternUniforms(m: PatternMap, u: Uniforms): void {
  u.v2('u_pmap', m.a, m.b);
}

/**
 * Fill-layer hook (fill.ts calls this for { kind: 'pattern' }): the pattern over the whole
 * document. A missing asset leaves the layer transparent.
 */
export function renderPatternFill(pattern: PatternAsset | undefined, scale: number, angle: number, out: Img): void {
  if (!pattern) return;
  renderPattern(pattern, scale, angle, { x: out.x, y: out.y, w: out.w, h: out.h }, out);
}

/** UI preview: the pattern tiled into a w x h swatch from the swatch's top-left corner. */
export function renderPatternSwatch(image: ImageData, w: number, h: number, scale = 1, angle = 0): ImageData {
  const out = newImg(0, 0, Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  const asset: PatternAsset = { id: 'preview', kind: 'pattern', name: 'Preview', image };
  renderPattern(asset, scale, angle, { x: 0, y: 0, w: out.w, h: out.h }, out);
  return makeImageData(out.w, out.h, out.data);
}
