// Blend-mode math: ONE table holds every mode's JS and GLSL side by side; the CPU compositor calls
// the JS and the GL shader source is generated from the GLSL column, so the two cannot drift
// apart without the table changing. Both use the W3C compositing formula on straight alpha:
//   ao = as + ab (1 - as)
//   co = Cs as (1 - ab) + as ab B(Cb, Cs) + Cb ab (1 - as)      (premultiplied)
//   Co = co / ao                                                 (stored straight)
// Separable modes give B per channel; the six non-separable ones (darker / lighter colour, hue,
// saturation, colour, luminosity) work on the whole colour. Dissolve turns the source alpha into
// 0 or 1 with a stable hash of the document pixel, then composites as normal.
//
// Comparisons that would flip on a rounding difference between float64 (JS) and float32 (GLSL)
// carry a half-step margin: inputs are 8-bit, so values differ by at least 1/255 when they differ.
import type { BlendMode } from '../types';
import { hash01 } from '../effects/glsl';

type Sep = (b: number, s: number) => number;

const burn: Sep = (b, s) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s));
const dodge: Sep = (b, s) => (b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s)));
const softD = (b: number) => (b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b));
const HALF_STEP = 0.5 / 255;

/** Separable modes: [mode, index, JS, GLSL expression of b and s]. Index 0 (normal) never reaches B. */
const SEPARABLE: Array<[BlendMode, number, Sep, string]> = [
  ['darken', 1, (b, s) => (b < s ? b : s), 'min(b, s)'],
  ['multiply', 2, (b, s) => b * s, 'b * s'],
  ['lighten', 3, (b, s) => (b > s ? b : s), 'max(b, s)'],
  ['screen', 4, (b, s) => b + s - b * s, 'b + s - b * s'],
  ['overlay', 5, (b, s) => (b <= 0.5 ? s * 2 * b : s + (2 * b - 1) - s * (2 * b - 1)), 'b <= 0.5 ? s * 2.0 * b : s + (2.0 * b - 1.0) - s * (2.0 * b - 1.0)'],
  ['soft-light', 6, (b, s) => (s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (softD(b) - b)),
    's <= 0.5 ? b - (1.0 - 2.0 * s) * b * (1.0 - b) : b + (2.0 * s - 1.0) * (softD(b) - b)'],
  ['hard-light', 7, (b, s) => (s <= 0.5 ? b * 2 * s : b + (2 * s - 1) - b * (2 * s - 1)), 's <= 0.5 ? b * 2.0 * s : b + (2.0 * s - 1.0) - b * (2.0 * s - 1.0)'],
  ['difference', 8, (b, s) => Math.abs(b - s), 'abs(b - s)'],
  ['exclusion', 9, (b, s) => b + s - 2 * b * s, 'b + s - 2.0 * b * s'],
  ['color-burn', 11, burn, 'burnF(b, s)'],
  ['linear-burn', 12, (b, s) => Math.max(0, b + s - 1), 'max(0.0, b + s - 1.0)'],
  ['color-dodge', 14, dodge, 'dodgeF(b, s)'],
  ['linear-dodge', 15, (b, s) => Math.min(1, b + s), 'min(1.0, b + s)'],
  ['vivid-light', 17, (b, s) => (s <= 0.5 ? burn(b, 2 * s) : dodge(b, 2 * s - 1)), 's <= 0.5 ? burnF(b, 2.0 * s) : dodgeF(b, 2.0 * s - 1.0)'],
  ['linear-light', 18, (b, s) => Math.min(1, Math.max(0, b + 2 * s - 1)), 'clamp(b + 2.0 * s - 1.0, 0.0, 1.0)'],
  ['pin-light', 19, (b, s) => (s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1)), 's <= 0.5 ? min(b, 2.0 * s) : max(b, 2.0 * s - 1.0)'],
  ['hard-mix', 20, (b, s) => (b + s >= 1 - HALF_STEP ? 1 : 0), `b + s >= ${(1 - HALF_STEP).toFixed(9)} ? 1.0 : 0.0`],
  ['subtract', 21, (b, s) => Math.max(0, b - s), 'max(0.0, b - s)'],
  ['divide', 22, (b, s) => (s <= 0 ? (b <= 0 ? 0 : 1) : Math.min(1, b / s)), 's <= 0.0 ? (b <= 0.0 ? 0.0 : 1.0) : min(1.0, b / s)'],
];

export const BLEND_DISSOLVE = 10;
const DARKER_COLOR = 13, LIGHTER_COLOR = 16, HUE = 23, SATURATION = 24, COLOR = 25, LUMINOSITY = 26;
/** Seed of the dissolve hash; changing it changes every saved document's look. */
export const DISSOLVE_SEED = 0x51ed;

export const BLEND_INDEX: Record<BlendMode, number> = {
  'normal': 0, 'dissolve': BLEND_DISSOLVE,
  'darker-color': DARKER_COLOR, 'lighter-color': LIGHTER_COLOR,
  'hue': HUE, 'saturation': SATURATION, 'color': COLOR, 'luminosity': LUMINOSITY,
  ...Object.fromEntries(SEPARABLE.map(([m, i]) => [m, i])),
} as Record<BlendMode, number>;

export function blendIndex(mode: BlendMode): number {
  return BLEND_INDEX[mode] ?? 0;
}

const SEP_FN: Array<Sep | undefined> = [];
for (const [, i, f] of SEPARABLE) SEP_FN[i] = f;

/** B(b, s) for one channel of a separable mode (the identity s for others). */
export function blendChannel(m: number, b: number, s: number): number {
  const f = SEP_FN[m];
  return f ? f(b, s) : s;
}

// ----- non-separable (W3C), shared scratch so the hot loop allocates nothing -----

const lumOf = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;
const OUT = new Float64Array(3);

function clipColor(r: number, g: number, b: number): void {
  const l = lumOf(r, g, b), n = Math.min(r, g, b), x = Math.max(r, g, b);
  if (n < 0 && l - n > 1e-12) { const k = l / (l - n); r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k; }
  if (x > 1 && x - l > 1e-12) { const k = (1 - l) / (x - l); r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k; }
  OUT[0] = r; OUT[1] = g; OUT[2] = b;
}

function setLum(r: number, g: number, b: number, l: number): void {
  const d = l - lumOf(r, g, b);
  clipColor(r + d, g + d, b + d);
}

/** Writes (c - min) * s / (max - min) into OUT: max -> s, min -> 0, as W3C SetSat. */
function setSat(r: number, g: number, b: number, s: number): void {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx > mn) { const k = s / (mx - mn); OUT[0] = (r - mn) * k; OUT[1] = (g - mn) * k; OUT[2] = (b - mn) * k; }
  else { OUT[0] = 0; OUT[1] = 0; OUT[2] = 0; }
}

/** B(Cb, Cs) of a non-separable mode into OUT. */
function blendNonSep(m: number, br: number, bg: number, bb: number, sr: number, sg: number, sb: number): void {
  switch (m) {
    case DARKER_COLOR:
      if (sr + sg + sb + 1e-4 < br + bg + bb) { OUT[0] = sr; OUT[1] = sg; OUT[2] = sb; } else { OUT[0] = br; OUT[1] = bg; OUT[2] = bb; }
      return;
    case LIGHTER_COLOR:
      if (sr + sg + sb > br + bg + bb + 1e-4) { OUT[0] = sr; OUT[1] = sg; OUT[2] = sb; } else { OUT[0] = br; OUT[1] = bg; OUT[2] = bb; }
      return;
    case HUE: {
      const sat = Math.max(br, bg, bb) - Math.min(br, bg, bb);
      setSat(sr, sg, sb, sat);
      setLum(OUT[0], OUT[1], OUT[2], lumOf(br, bg, bb));
      return;
    }
    case SATURATION: {
      const sat = Math.max(sr, sg, sb) - Math.min(sr, sg, sb);
      setSat(br, bg, bb, sat);
      setLum(OUT[0], OUT[1], OUT[2], lumOf(br, bg, bb));
      return;
    }
    case COLOR: setLum(sr, sg, sb, lumOf(br, bg, bb)); return;
    default: setLum(br, bg, bb, lumOf(sr, sg, sb)); return;
  }
}

/**
 * Blends a straight-alpha source colour (0..1 channels, sa already multiplied by opacity and mask)
 * over the straight-alpha pixel at d[i]. Writes the result back in place. (x, y) is the document
 * pixel, used only by dissolve.
 */
export function blendPixel(d: Uint8ClampedArray, i: number, sr: number, sg: number, sb: number, sa: number, m: number, x = 0, y = 0): void {
  if (m === BLEND_DISSOLVE) {
    if (hash01(x, y, DISSOLVE_SEED) >= sa) return;
    sa = 1;
    m = 0;
  }
  const ba = d[i + 3] / 255;
  if (ba === 0 || (sa === 1 && m === 0)) {
    // Both cases reduce to the source exactly; skip the division.
    d[i] = sr * 255; d[i + 1] = sg * 255; d[i + 2] = sb * 255; d[i + 3] = sa * 255;
    return;
  }
  const br = d[i] / 255, bg = d[i + 1] / 255, bb = d[i + 2] / 255;
  const ao = sa + ba * (1 - sa);
  const k = ba * (1 - sa);
  let r: number, g: number, b: number;
  if (m === 0) {
    r = sr * sa + br * k;
    g = sg * sa + bg * k;
    b = sb * sa + bb * k;
  } else {
    const s1 = sa * (1 - ba), s2 = sa * ba;
    let xr: number, xg: number, xb: number;
    const f = SEP_FN[m];
    if (f) { xr = f(br, sr); xg = f(bg, sg); xb = f(bb, sb); }
    else { blendNonSep(m, br, bg, bb, sr, sg, sb); xr = OUT[0]; xg = OUT[1]; xb = OUT[2]; }
    r = sr * s1 + s2 * xr + br * k;
    g = sg * s1 + s2 * xg + bg * k;
    b = sb * s1 + s2 * xb + bb * k;
  }
  const inv = 255 / ao;
  d[i] = r * inv; d[i + 1] = g * inv; d[i + 2] = b * inv; d[i + 3] = ao * 255;
}

/** B(Cb, Cs) for any mode into out[0..2] (straight 0..1); used by adjustment-layer blending. */
export function blendColor(m: number, br: number, bg: number, bb: number, sr: number, sg: number, sb: number, out: Float64Array | Float32Array): void {
  const f = SEP_FN[m];
  if (m === 0 || m === BLEND_DISSOLVE) { out[0] = sr; out[1] = sg; out[2] = sb; return; }
  if (f) { out[0] = f(br, sr); out[1] = f(bg, sg); out[2] = f(bb, sb); return; }
  blendNonSep(m, br, bg, bb, sr, sg, sb);
  out[0] = OUT[0]; out[1] = OUT[1]; out[2] = OUT[2];
}

const GLSL_SEP_CASES = SEPARABLE.map(([, i, , e]) => `  if (m == ${i}) return ${e};`).join('\n');

export const GLSL_BLEND = /* glsl */ `
float softD(float b) { return b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b); }
float burnF(float b, float s) { return b >= 1.0 ? 1.0 : s <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - b) / s); }
float dodgeF(float b, float s) { return b <= 0.0 ? 0.0 : s >= 1.0 ? 1.0 : min(1.0, b / (1.0 - s)); }
float blendCh(int m, float b, float s) {
${GLSL_SEP_CASES}
  return s;
}
float lumB(vec3 c) { return 0.3 * c.r + 0.59 * c.g + 0.11 * c.b; }
vec3 clipColor(vec3 c) {
  float l = lumB(c), n = min(c.r, min(c.g, c.b)), x = max(c.r, max(c.g, c.b));
  if (n < 0.0 && l - n > 1e-12) c = l + (c - l) * (l / (l - n));
  if (x > 1.0 && x - l > 1e-12) c = l + (c - l) * ((1.0 - l) / (x - l));
  return c;
}
vec3 setLum(vec3 c, float l) { return clipColor(c + (l - lumB(c))); }
vec3 setSat(vec3 c, float s) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  return mx > mn ? (c - mn) * (s / (mx - mn)) : vec3(0.0);
}
float satOf(vec3 c) { return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)); }
vec3 blendColor(int m, vec3 b, vec3 s) {
  if (m == 0 || m == ${BLEND_DISSOLVE}) return s;
  if (m == ${DARKER_COLOR}) return s.r + s.g + s.b + 1e-4 < b.r + b.g + b.b ? s : b;
  if (m == ${LIGHTER_COLOR}) return s.r + s.g + s.b > b.r + b.g + b.b + 1e-4 ? s : b;
  if (m == ${HUE}) return setLum(setSat(s, satOf(b)), lumB(b));
  if (m == ${SATURATION}) return setLum(setSat(b, satOf(s)), lumB(b));
  if (m == ${COLOR}) return setLum(s, lumB(b));
  if (m == ${LUMINOSITY}) return setLum(b, lumB(s));
  return vec3(blendCh(m, b.r, s.r), blendCh(m, b.g, s.g), blendCh(m, b.b, s.b));
}
uint dissolveHash(ivec2 p) {
  uint h = (uint(p.x) * 0x8da6b343u) ^ (uint(p.y) * 0xd8163841u) ^ (${DISSOLVE_SEED}u * 0xcb1ab31fu);
  h ^= h >> 16u; h *= 0x7feb352du; h ^= h >> 15u; h *= 0x846ca68bu; h ^= h >> 16u;
  return h;
}
// Returns the back pixel unchanged when dissolve drops this pixel.
vec4 blendPixel(vec4 back, vec3 s, float sa, int m, ivec2 p) {
  if (m == ${BLEND_DISSOLVE}) {
    if (float(dissolveHash(p) >> 8u) / 16777216.0 >= sa) return back;
    sa = 1.0;
    m = 0;
  }
  float ba = back.a;
  if (ba == 0.0 || (sa == 1.0 && m == 0)) return vec4(s, sa);
  float ao = sa + ba * (1.0 - sa);
  float k = ba * (1.0 - sa);
  vec3 c;
  if (m == 0) {
    c = s * sa + back.rgb * k;
  } else {
    float s1 = sa * (1.0 - ba);
    float s2 = sa * ba;
    c = s * s1 + s2 * blendColor(m, back.rgb, s) + back.rgb * k;
  }
  return vec4(c / ao, ao);
}
`;
