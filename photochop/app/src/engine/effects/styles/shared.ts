// Pieces every layer style shares: param specs (blend mode, colour, light, colour-or-gradient
// fill), CPU twins of the generated GLSL accessors, and the box "Align with layer" gradients are
// fitted to. Not an effect itself (no EffectModule export).
import type { EffectParamSpec } from '../../contract';
import type { BlendMode, GradientDef, Rect, RGBA } from '../../types';
import { normaliseGradient } from '../gradient';
import { BLEND_OPTIONS } from '../common';
import type { EffectEnv, FieldImg, Img, Params, Pass } from '../types';

// ----- params -----

export function modeParam(def: BlendMode, why: string): EffectParamSpec {
  return { key: 'mode', label: 'Blend mode', kind: 'select', options: BLEND_OPTIONS, default: def, why };
}

export function colourParam(def: RGBA, why: string, key = 'color', label = 'Colour', group?: string): EffectParamSpec {
  return { key, label, kind: 'color', default: def, why, ...(group ? { group } : {}) };
}

export function lightParams(group = 'Light'): EffectParamSpec[] {
  return [
    { key: 'useGlobalLight', label: 'Use global light', kind: 'bool', default: true, group, why: 'Keeps every shadow, bevel and inner shadow in the document lit from the same side.' },
    { key: 'angle', label: 'Angle', kind: 'angle', min: -180, max: 180, step: 1, unit: 'deg', default: 120, group, showWhen: { key: 'useGlobalLight', is: false }, why: 'Where the light comes from. Used when global light is off.' },
  ];
}

export const BLACK_TO_WHITE: GradientDef = {
  type: 'linear', angle: 90, scale: 1, reverse: false, dither: false,
  stops: [{ pos: 0, color: [0, 0, 0, 255] }, { pos: 1, color: [255, 255, 255, 255] }],
};

/** fillType + colour + gradient, for glows and stroke. */
export function fillParams(colour: RGBA, gradient: GradientDef, colourWhy: string): EffectParamSpec[] {
  return [
    { key: 'fillType', label: 'Fill', kind: 'select', options: [['colour', 'Colour'], ['gradient', 'Gradient']], default: 'colour', why: 'A gradient changes colour with distance from the edge (or across the layer for a stroke).' },
    { ...colourParam(colour, colourWhy), showWhen: { key: 'fillType', is: 'colour' } },
    { key: 'gradient', label: 'Gradient', kind: 'gradient', default: gradient, showWhen: { key: 'fillType', is: 'gradient' }, why: 'Used when Fill is Gradient. Transparent ends fade the effect out smoothly.' },
  ];
}

export function str(p: Params, key: string, options: readonly string[], fallback: string): string {
  const v = p[key];
  return typeof v === 'string' && options.includes(v) ? v : fallback;
}

/** A GradientDef param, normalised (stops clamped and sorted), or the fallback. */
export function gradientParam(p: Params, key: string, fallback: GradientDef): GradientDef {
  const v = p[key];
  const ok = v && typeof v === 'object' && !Array.isArray(v) && Array.isArray((v as GradientDef).stops);
  return normaliseGradient(ok ? (v as GradientDef) : fallback);
}

export function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function rgba01(c: RGBA): [number, number, number, number] {
  return [c[0] / 255, c[1] / 255, c[2] / 255, c[3] / 255];
}

// ----- CPU accessors (same maths as the generated GLSL) -----

/** Alpha 0..1 of pixel (x, y), 0 outside. */
export function alphaAt(img: Img, x: number, y: number): number {
  const lx = x - img.x, ly = y - img.y;
  return lx < 0 || ly < 0 || lx >= img.w || ly >= img.h ? 0 : img.data[(ly * img.w + lx) * 4 + 3] / 255;
}

/** Bilinear alpha 0..1 at continuous (qx, qy), pixel centres at i + 0.5; GLSL N_bl(q).a. */
export function alphaBl(img: Img, qx: number, qy: number): number {
  const fx = qx - 0.5, fy = qy - 0.5;
  const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
  const a = alphaRaw(img, ix, iy), b = alphaRaw(img, ix + 1, iy), c = alphaRaw(img, ix, iy + 1), d = alphaRaw(img, ix + 1, iy + 1);
  const top = a + (b - a) * tx, bot = c + (d - c) * tx;
  return (top + (bot - top) * ty) / 255;
}

function alphaRaw(img: Img, x: number, y: number): number {
  const lx = x - img.x, ly = y - img.y;
  return lx < 0 || ly < 0 || lx >= img.w || ly >= img.h ? 0 : img.data[(ly * img.w + lx) * 4 + 3];
}

/** Channel c of the distance field at (x, y); its fill outside. */
export function distAt(f: FieldImg, x: number, y: number, c: 0 | 1): number {
  const lx = x - f.x, ly = y - f.y;
  if (lx < 0 || ly < 0 || lx >= f.w || ly >= f.h) return f.fill ? f.fill[c] ?? 0 : 0;
  return f.data[(ly * f.w + lx) * 2 + c];
}

/** Writes a straight pixel; alpha 0..1. */
export function put(out: Img, o: number, r: number, g: number, b: number, a: number): void {
  const d = out.data;
  d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = a * 255;
}

// ----- passes every style can reuse -----

/** Pass writing (0, 0, 0, alpha) of the content, optionally shrunk (`shrink` > 0, inside distance) or grown (`grow` > 0, outside distance). */
export function alphaPass(name: string, mode: 'shrink' | 'grow' | 'none', amount: number): Pass {
  const useDist = mode !== 'none' && amount > 0;
  const glslLine = !useDist ? ''
    : mode === 'grow' ? 'a = max(a, clamp(u_amt + 0.5 - dist(p).y, 0.0, 1.0));'
      : 'a = min(a, 1.0 - clamp(u_amt + 0.5 - dist(p).x, 0.0, 1.0));';
  return {
    name, inputs: useDist ? ['src', 'dist'] : ['src'],
    glsl: `uniform float u_amt;
vec4 run(ivec2 p) {
  float a = src(p).a;
  ${glslLine}
  return vec4(0.0, 0.0, 0.0, a);
}`,
    uniforms(u) { u.f('u_amt', amount); },
    cpu(out, inp) {
      const src = inp.src as Img, dist = inp.dist as FieldImg | undefined;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y;
        for (let x = 0, o = y * out.w * 4 + 3; x < out.w; x++, o += 4) {
          const gx = x + out.x;
          let a = alphaAt(src, gx, gy);
          if (useDist && dist) {
            if (mode === 'grow') a = Math.max(a, clampNum(amount + 0.5 - distAt(dist, gx, gy, 1), 0, 1));
            else a = Math.min(a, 1 - clampNum(amount + 0.5 - distAt(dist, gx, gy, 0), 0, 1));
          }
          out.data[o] = a * 255;
        }
      }
    },
  };
}

// ----- layer bounds ("Align with layer") -----

/**
 * The box a gradient is fitted to: with align, the layer's alpha bounds the stack supplies
 * (env.layerBounds, when the style's usesBounds() is true); otherwise, or when they are absent,
 * the document.
 */
export function gradientBox(align: boolean, env: EffectEnv): Rect {
  return align && env.layerBounds ? env.layerBounds : { x: 0, y: 0, w: env.docW, h: env.docH };
}