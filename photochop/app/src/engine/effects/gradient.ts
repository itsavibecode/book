// Gradient geometry: a GradientDef rendered over a rectangle (linear, radial, angle, reflected,
// diamond; angle, scale, reverse, dither). OWNED BY THE STYLES AGENT, who replaces the stubs.
// Used by Gradient overlay, Stroke (gradient fill type) and gradient fill layers. The colour along
// t is gradientRamp() in ramp.ts (foundation); this file decides t for each pixel.
import type { GradientDef, Rect } from '../types';
import type { Img } from './types';

/**
 * Renders def over `bounds` (the layer bounds for overlays, the document for fill layers) into
 * out (straight RGBA8, out's own placement). Same maths must exist as GLSL for the overlay style.
 */
export function renderGradient(_def: GradientDef, _bounds: Rect, _out: Img): void {
  throw new Error('0.3.0 stub: renderGradient');
}

/** GLSL computing t (0..1) for a pixel: `float gradientT(vec2 p)` with uniforms the styles agent defines. */
export function gradientGlsl(): string {
  throw new Error('0.3.0 stub: gradientGlsl');
}

/**
 * Fill-layer hook (fill.ts calls this for { kind: 'gradient' }). STUB: paints mid-grey so the
 * compositor works before the styles agent lands; tests/browser/effects-fill.test.ts has a
 * skipped test naming the styles agent. Replace the body with renderGradient over the document.
 */
export function renderGradientFill(_def: GradientDef, out: Img): void {
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = 128; d[i + 1] = 128; d[i + 2] = 128; d[i + 3] = 255; }
}
