// Shared colour maths for the adjust effects, written once in JS and once in GLSL with the same
// arithmetic so the CPU and GL paths agree. Not an effect: index.ts does not list it.
//
// Conventions: straight gamma-encoded sRGB 0..1 (spec A2). Hue is 0..1 in the HSL helpers and
// degrees in the hue range helpers. GLSL globals carry the `$` prefix (renamed per instance).
import { num } from '../common';
import { LUT_SIZE, type AdjustImpl, type Params } from '../types';

// ----- param readers -----

/** A percent param (UI units) as a fraction. */
export function pct(p: Params, key: string, fallback = 0): number {
  return num(p, key, fallback) / 100;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Signed number for the stack row: '+12', '-5', '0'. */
export function signed(v: number, digits = 0): string {
  const s = v.toFixed(digits);
  return v > 0 ? `+${s}` : s;
}

// ----- per-channel LUTs (levels, curves, gamma, exposure ...) -----

/** 3 * LUT_SIZE floats from fn(channel, v) with v = i / (LUT_SIZE - 1); output clamped to 0..1. */
export function buildLut(fn: (c: number, v: number) => number): Float32Array {
  const out = new Float32Array(3 * LUT_SIZE);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < LUT_SIZE; i++) out[c * LUT_SIZE + i] = clamp01(fn(c, i / (LUT_SIZE - 1)));
  }
  return out;
}

/** True when every entry maps to itself (within float32 noise). */
export function isIdentityLut(lut: Float32Array): boolean {
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < LUT_SIZE; i++) if (Math.abs(lut[c * LUT_SIZE + i] - i / (LUT_SIZE - 1)) > 1e-6) return false;
  }
  return true;
}

export interface LutState { lut: Float32Array; identity: boolean }

/** The whole impl of a per-channel effect: params -> compiled LUT; identity when the LUT maps every value to itself. */
export function lutAdjust(build: (p: Params) => Float32Array): AdjustImpl<LutState> {
  return {
    kind: 'adjust',
    prepare(p: Params): LutState {
      const lut = build(p);
      return { lut, identity: isIdentityLut(lut) };
    },
    identity: (s: LutState) => s.identity,
    lut: (s: LutState) => s.lut,
  };
}

export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(v: number): number {
  if (v <= 0) return 0;
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

// ----- HSL -----

/** rgb (0..1) -> out[0] hue 0..1, out[1] saturation, out[2] lightness. */
export function rgbToHsl(r: number, g: number, b: number, out: Float64Array | Float32Array): void {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) * 0.5, d = mx - mn;
  if (d <= 0) { out[0] = 0; out[1] = 0; out[2] = l; return; }
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h: number;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  out[0] = h / 6; out[1] = s; out[2] = l;
}

function hue2rgb(p: number, q: number, t: number): number {
  const u = t - Math.floor(t);
  if (u < 1 / 6) return p + (q - p) * 6 * u;
  if (u < 0.5) return q;
  if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
  return p;
}

/** hsl (hue 0..1, any real; saturation and lightness 0..1) -> out[0..2] rgb. */
export function hslToRgb(h: number, s: number, l: number, out: Float64Array | Float32Array, o = 0): void {
  if (s <= 0) { out[o] = l; out[o + 1] = l; out[o + 2] = l; return; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  out[o] = hue2rgb(p, q, h + 1 / 3); out[o + 1] = hue2rgb(p, q, h); out[o + 2] = hue2rgb(p, q, h - 1 / 3);
}

export const HSL_GLSL = /* glsl */ `
vec3 $rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5, d = mx - mn;
  if (d <= 0.0) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
  float h;
  if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}
float $hue2rgb(float p, float q, float t) {
  float u = t - floor(t);
  if (u < 1.0 / 6.0) return p + (q - p) * 6.0 * u;
  if (u < 0.5) return q;
  if (u < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - u) * 6.0;
  return p;
}
vec3 $hsl2rgb(float h, float s, float l) {
  if (s <= 0.0) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3($hue2rgb(p, q, h + 1.0 / 3.0), $hue2rgb(p, q, h), $hue2rgb(p, q, h - 1.0 / 3.0));
}
`;

// ----- hue ranges (hue / saturation, black and white, selective colour UI) -----

export const RANGE_KEYS = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'] as const;
export const RANGE_LABELS = ['Reds', 'Yellows', 'Greens', 'Cyans', 'Blues', 'Magentas'] as const;
/** Centre hue of each range in degrees. */
export const RANGE_CENTRES = [0, 60, 120, 180, 240, 300] as const;

/**
 * Weight of hue range k (0..5) at hue hDeg: 1 within 15 degrees of its centre, falling linearly
 * to 0 at 45 degrees. Neighbouring ranges overlap exactly, so the six weights always sum to 1.
 */
export function hueRangeWeight(hDeg: number, k: number): number {
  let d = Math.abs(hDeg - RANGE_CENTRES[k]);
  d = d - 360 * Math.floor(d / 360);
  if (d > 180) d = 360 - d;
  const w = (45 - d) / 30;
  return w < 0 ? 0 : w > 1 ? 1 : w;
}

export const RANGE_GLSL = /* glsl */ `
float $rangeW(float hDeg, float centre) {
  float d = abs(hDeg - centre);
  d = d - 360.0 * floor(d / 360.0);
  if (d > 180.0) d = 360.0 - d;
  return clamp((45.0 - d) / 30.0, 0.0, 1.0);
}
`;

/** Hue and saturation (HSL, 0..1) of an RGBA colour param (0..255). */
export function colourHs(c: ArrayLike<number>): { h: number; s: number; l: number } {
  const t = new Float64Array(3);
  rgbToHsl(c[0] / 255, c[1] / 255, c[2] / 255, t);
  return { h: t[0], s: t[1], l: t[2] };
}

/** '#rrggbb' for describe() text. */
export function hex(c: ArrayLike<number>): string {
  return `#${[c[0], c[1], c[2]].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
}
