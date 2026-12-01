// Gradient rendering: a GradientDef drawn over a rectangle (the layer bounds for overlays and
// strokes, the document for fill layers). Two halves, the same arithmetic on the CPU and in GLSL:
//
// Geometry (t, 0..1, per pixel) at 100 percent scale fits the rectangle exactly:
//   linear     t runs along the angle across the rectangle's projection onto that direction
//   reflected  t = 0 on the centre line, 1 at both ends of that projection
//   radial     t = distance from the centre over half the diagonal
//   angle      t sweeps once round the centre, counter-clockwise from the angle
//   diamond    t = |along| + |across| over the largest such sum of the rectangle's corners
//
// Colour: the stops interpolated in straight sRGB with alpha, in float, directly per pixel (no
// 8-bit ramp in between, so dither has something to hide). Positions are clamped to 0..1 and
// sorted; one stop is a solid colour, none is transparent. Up to MAX_STOPS stops reach the GPU
// (more are resampled evenly). Dither adds the same stable per-pixel hash on both paths before
// the 8-bit write.
import type { GradientDef, GradientStop, Rect } from '../types';
import { makeImageData } from '../util';
import { hash01 } from './glsl';
import { newImg } from './img';
import type { Img, Uniforms } from './types';

/** Seed of the dither hash (any constant; both paths use it). */
export const DITHER_SEED = 0x6d2b79f5;
/** Stops passed to the shader (positions packed four to a vec4). */
export const MAX_STOPS = 64;

const TYPE_INDEX: Record<GradientDef['type'], number> = { linear: 0, radial: 1, angle: 2, reflected: 3, diamond: 4 };

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function c255(v: number): number {
  return Number.isFinite(v) ? Math.min(255, Math.max(0, v)) : 0;
}

/**
 * Copy with every stop position clamped to 0..1 and the stops sorted (stable), colours clamped,
 * scale clamped to 0.1..1.5, and more than MAX_STOPS stops resampled evenly.
 */
export function normaliseGradient(def: GradientDef): GradientDef {
  let stops: GradientStop[] = (Array.isArray(def.stops) ? def.stops : [])
    .filter((s) => s && Number.isFinite(s.pos) && Array.isArray(s.color))
    .map((s, i) => ({ s, i }))
    .sort((a, b) => clamp01(a.s.pos) - clamp01(b.s.pos) || a.i - b.i)
    .map(({ s }) => ({ pos: clamp01(s.pos), color: [c255(s.color[0]), c255(s.color[1]), c255(s.color[2]), c255(s.color[3])] as GradientStop['color'] }));
  if (stops.length > MAX_STOPS) {
    const full = stopColours(stops, false), out = new Float64Array(4);
    stops = Array.from({ length: MAX_STOPS }, (_, i) => {
      const pos = i / (MAX_STOPS - 1);
      stopColourAt(full, pos, out);
      return { pos, color: [out[0], out[1], out[2], out[3]] as GradientStop['color'] };
    });
  }
  const type = def.type in TYPE_INDEX ? def.type : 'linear';
  const scale = Number.isFinite(def.scale) ? Math.min(1.5, Math.max(0.1, def.scale)) : 1;
  return { type, stops, angle: Number.isFinite(def.angle) ? def.angle : 0, scale, reverse: !!def.reverse, dither: !!def.dither };
}

// ----- colour along t -----

/** Sorted stops ready for lookups: positions, colours 0..255 (4 per stop), reverse flag. */
export interface StopColours { n: number; pos: Float64Array; rgba: Float64Array; reverse: boolean }

function stopColours(stops: readonly GradientStop[], reverse: boolean): StopColours {
  const n = stops.length, pos = new Float64Array(n), rgba = new Float64Array(n * 4);
  for (let i = 0; i < n; i++) {
    pos[i] = stops[i].pos;
    for (let c = 0; c < 4; c++) rgba[i * 4 + c] = stops[i].color[c];
  }
  return { n, pos, rgba, reverse };
}

/** Lookup table of a (normalised) gradient's stops. */
export function gradientColours(def: GradientDef): StopColours {
  return stopColours(def.stops, def.reverse);
}

/** Straight colour (0..255 floats) at t into out[o..o+3]; same as gradColour in GLSL. */
export function stopColourAt(s: StopColours, t: number, out: Float32Array | Float64Array, o = 0): void {
  const n = s.n;
  if (n === 0) { out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0; return; }
  const u = s.reverse ? 1 - t : t;
  let k = 0;
  while (k < n - 2 && s.pos[k + 1] < u) k++;
  const j = Math.min(k + 1, n - 1), a = s.pos[k], b = s.pos[j];
  const f = u <= a ? 0 : u >= b ? 1 : (u - a) / (b - a);
  const ia = k * 4, ib = j * 4, d = s.rgba;
  for (let c = 0; c < 4; c++) out[o + c] = d[ia + c] + (d[ib + c] - d[ia + c]) * f;
}

// ----- geometry -----

/** Precomputed geometry of one gradient over one rectangle (no per-pixel allocation). */
export interface GradientGeom {
  type: number;
  cx: number;
  cy: number;
  /** Unit direction of the angle in document space (y down): (cos a, -sin a). */
  ux: number;
  uy: number;
  /** Linear span, radial radius, diamond radius (already multiplied by scale). */
  span: number;
  radius: number;
  diamond: number;
}

export function gradientGeom(def: GradientDef, b: Rect): GradientGeom {
  const a = (def.angle * Math.PI) / 180;
  const ux = Math.cos(a), uy = -Math.sin(a);
  const s = def.scale;
  const px = Math.abs(b.w * ux) + Math.abs(b.h * uy), py = Math.abs(b.w * uy) + Math.abs(b.h * ux);
  return {
    type: TYPE_INDEX[def.type] ?? 0, cx: b.x + b.w / 2, cy: b.y + b.h / 2, ux, uy,
    span: px * s, radius: 0.5 * Math.hypot(b.w, b.h) * s, diamond: 0.5 * (px + py) * s,
  };
}

const TWO_PI = 6.283185307179586;
/** Keeps pixels on the angle gradient's seam on the same side on both paths. */
const SEAM_EPS = 1e-5;

/** t (0..1) at document position (qx, qy); pixel centres are at i + 0.5. */
export function gradientT(g: GradientGeom, qx: number, qy: number): number {
  const dx = qx - g.cx, dy = qy - g.cy;
  const along = dx * g.ux + dy * g.uy;
  const across = dx * g.uy - dy * g.ux;
  let t: number;
  switch (g.type) {
    case 1: t = Math.hypot(dx, dy) / Math.max(g.radius, 1e-6); break;
    case 2: { const v = Math.atan2(across, along) / TWO_PI + 1 + SEAM_EPS; t = v - Math.floor(v); break; }
    case 3: t = Math.abs(along) / Math.max(g.span * 0.5, 1e-6); break;
    case 4: t = (Math.abs(along) + Math.abs(across)) / Math.max(g.diamond, 1e-6); break;
    default: t = along / Math.max(g.span, 1e-6) + 0.5;
  }
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Dither offset in 8-bit steps for document pixel (x, y): -0.5..0.5. */
export function ditherAt(x: number, y: number): number {
  return hash01(x, y, DITHER_SEED) - 0.5;
}

/**
 * A CPU gradient painter for one def over one rectangle: paint(x, y, out, o) writes the straight
 * colour (0..255 floats, dithered when the def says so) of document pixel (x, y).
 */
export function gradientPainter(def: GradientDef, bounds: Rect): (x: number, y: number, out: Float32Array | Float64Array, o?: number) => void {
  const d = normaliseGradient(def), g = gradientGeom(d, bounds), sc = gradientColours(d), dither = d.dither;
  return (x, y, out, o = 0) => {
    stopColourAt(sc, gradientT(g, x + 0.5, y + 0.5), out, o);
    if (dither) {
      const n = ditherAt(x, y);
      out[o] += n; out[o + 1] += n; out[o + 2] += n; out[o + 3] += n;
    }
  };
}

/**
 * Renders def over bounds into out (straight RGBA8, out's own placement): the whole of out is
 * written; pixels outside bounds continue the gradient (clamped at its ends).
 */
export function renderGradient(def: GradientDef, bounds: Rect, out: Img): void {
  const paint = gradientPainter(def, bounds);
  const tmp = new Float64Array(4), od = out.data;
  for (let y = 0; y < out.h; y++) {
    for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
      paint(x + out.x, y + out.y, tmp);
      od[o] = tmp[0]; od[o + 1] = tmp[1]; od[o + 2] = tmp[2]; od[o + 3] = tmp[3];
    }
  }
}

/**
 * GLSL: `float gradT(vec2 q, vec4 b)` (q document position, b = x, y, w, h) and
 * `vec4 gradColour(float t, ivec2 p)` (straight 0..1, dithered), with the uniforms set by
 * gradientUniforms. Needs no input.
 */
export function gradientGlsl(): string {
  return /* glsl */ `
uniform int u_gtype;
uniform vec2 u_gdir;
uniform float u_gscale;
uniform int u_gdither;
uniform uint u_gseed;
uniform int u_gn;
uniform int u_grev;
uniform vec4 u_gcol[${MAX_STOPS}];
uniform vec4 u_gpos[${MAX_STOPS / 4}];
float gradT(vec2 q, vec4 b) {
  vec2 d = q - (b.xy + b.zw * 0.5);
  float along = d.x * u_gdir.x + d.y * u_gdir.y;
  float across = d.x * u_gdir.y - d.y * u_gdir.x;
  float px = abs(b.z * u_gdir.x) + abs(b.w * u_gdir.y);
  float py = abs(b.z * u_gdir.y) + abs(b.w * u_gdir.x);
  float t;
  if (u_gtype == 1) t = length(d) / max(0.5 * length(b.zw) * u_gscale, 1e-6);
  else if (u_gtype == 2) t = fract(atan(across, along) / 6.283185307179586 + 1.0 + 1e-5);
  else if (u_gtype == 3) t = abs(along) / max(px * u_gscale * 0.5, 1e-6);
  else if (u_gtype == 4) t = (abs(along) + abs(across)) / max(0.5 * (px + py) * u_gscale, 1e-6);
  else t = along / max(px * u_gscale, 1e-6) + 0.5;
  return clamp(t, 0.0, 1.0);
}
float gstop(int i) { return u_gpos[i >> 2][i & 3]; }
vec4 gradColour(float t, ivec2 p) {
  if (u_gn == 0) return vec4(0.0);
  float u = u_grev == 1 ? 1.0 - t : t;
  int k = 0;
  for (int i = 0; i < ${MAX_STOPS - 2}; i++) { if (k >= u_gn - 2 || gstop(k + 1) >= u) break; k++; }
  int j = min(k + 1, u_gn - 1);
  float a = gstop(k), b = gstop(j);
  float f = u <= a ? 0.0 : u >= b ? 1.0 : (u - a) / (b - a);
  vec4 c = mix(u_gcol[k], u_gcol[j], f);
  if (u_gdither == 1) c += (hash01(p, u_gseed) - 0.5) / 255.0;
  return c;
}
`;
}

/** Sets gradientGlsl's uniforms for a NORMALISED def (normaliseGradient). */
export function gradientUniforms(def: GradientDef, u: Uniforms): void {
  const a = (def.angle * Math.PI) / 180;
  u.i('u_gtype', TYPE_INDEX[def.type] ?? 0);
  u.v2('u_gdir', Math.cos(a), -Math.sin(a));
  u.f('u_gscale', def.scale);
  u.i('u_gdither', def.dither ? 1 : 0);
  u.ui('u_gseed', DITHER_SEED);
  const n = Math.min(MAX_STOPS, def.stops.length);
  const col = new Float32Array(MAX_STOPS * 4), pos = new Float32Array(MAX_STOPS);
  for (let i = 0; i < n; i++) {
    pos[i] = def.stops[i].pos;
    for (let c = 0; c < 4; c++) col[i * 4 + c] = def.stops[i].color[c] / 255;
  }
  u.i('u_gn', n);
  u.i('u_grev', def.reverse ? 1 : 0);
  u.v4v('u_gcol', col);
  u.v4v('u_gpos', pos);
}

/**
 * Fill-layer hook (fill.ts calls this for { kind: 'gradient' }): the gradient over the whole
 * document (out is document-sized at 0, 0).
 */
export function renderGradientFill(def: GradientDef, out: Img): void {
  renderGradient(def, { x: out.x, y: out.y, w: out.w, h: out.h }, out);
}

/** UI preview: def drawn into a w x h box (straight RGBA; draw it over a checkerboard). */
export function renderGradientChip(def: GradientDef, w: number, h: number): ImageData {
  const out = newImg(0, 0, Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  renderGradient(def, { x: 0, y: 0, w: out.w, h: out.h }, out);
  return makeImageData(out.w, out.h, out.data);
}

/** UI preview: the colours only, left to right (ignores type, angle and scale; honours reverse). */
export function renderGradientStrip(def: GradientDef, w: number, h: number): ImageData {
  return renderGradientChip({ ...def, type: 'linear', angle: 0, scale: 1 }, w, h);
}

/** CSS `linear-gradient(...)` of the stops (quick chips in menus; ignores type and dither). */
export function gradientCss(def: GradientDef, angleDeg = 90): string {
  const d = normaliseGradient(def);
  const stops = d.reverse ? d.stops.map((s) => ({ pos: 1 - s.pos, color: s.color })).reverse() : d.stops;
  if (stops.length === 0) return 'transparent';
  const parts = stops.map((s) => `rgba(${Math.round(s.color[0])}, ${Math.round(s.color[1])}, ${Math.round(s.color[2])}, ${(s.color[3] / 255).toFixed(3)}) ${(s.pos * 100).toFixed(1)}%`);
  if (parts.length === 1) parts.push(parts[0].replace(/ [0-9.]+%$/, ' 100%'));
  return `linear-gradient(${angleDeg}deg, ${parts.join(', ')})`;
}
