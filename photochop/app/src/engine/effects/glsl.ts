// Helpers every effect may use, written once in GLSL and once in JS with the same arithmetic so
// the two paths agree. GLSL_HELPERS is prepended to every pass and to every fused adjust pass.
//
// hash: a 32-bit integer mix (lowbias32 by Chris Wellons) of (x, y, seed). GLSL ES 3.00 uint
// multiplication wraps modulo 2^32 exactly like Math.imul, so both paths give the same bits.
// hash01 keeps 24 bits, which a float32 holds exactly. Use it for noise, dissolve, dither and
// crystallise seeds: the seed is just a number param.

export const GLSL_HELPERS = /* glsl */ `
const vec3 LUM_W = vec3(0.3, 0.59, 0.11);
float lum(vec3 c) { return dot(c, LUM_W); }
uint hashU(uint x, uint y, uint seed) {
  uint h = (x * 0x8da6b343u) ^ (y * 0xd8163841u) ^ (seed * 0xcb1ab31fu);
  h ^= h >> 16u; h *= 0x7feb352du; h ^= h >> 15u; h *= 0x846ca68bu; h ^= h >> 16u;
  return h;
}
float hash01(ivec2 p, uint seed) { return float(hashU(uint(p.x), uint(p.y), seed) >> 8u) / 16777216.0; }
vec4 premul(vec4 s) { return vec4(s.rgb * s.a, s.a); }
vec4 unpremul(vec4 p) { return p.a <= 0.0 ? vec4(0.0) : vec4(clamp(p.rgb / p.a, 0.0, 1.0), p.a); }
`;

/** Rec. 601-ish weights Photoshop uses for luminosity blending (W3C non-separable modes too). */
export const LUM_R = 0.3;
export const LUM_G = 0.59;
export const LUM_B = 0.11;

export function lum(r: number, g: number, b: number): number {
  return r * LUM_R + g * LUM_G + b * LUM_B;
}

export function hashU32(x: number, y: number, seed: number): number {
  let h = Math.imul(x >>> 0, 0x8da6b343) ^ Math.imul(y >>> 0, 0xd8163841) ^ Math.imul(seed >>> 0, 0xcb1ab31f);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return h >>> 0;
}

/** [0, 1) with 24 bits, identical to the GLSL hash01. */
export function hash01(x: number, y: number, seed: number): number {
  return (hashU32(x, y, seed) >>> 8) / 16777216;
}
