// Pattern tiling: a pattern asset repeated over a rectangle at a scale and angle. OWNED BY THE
// STYLES AGENT, who replaces the stubs. Used by Pattern overlay and pattern fill layers.
import type { Asset, Rect } from '../types';
import type { Img } from './types';

/** Tiles the pattern (straight RGBA8 ImageData) over bounds into out, scale 0.01..10, angle degrees. */
export function renderPattern(_pattern: Extract<Asset, { kind: 'pattern' }>, _scale: number, _angle: number, _bounds: Rect, _out: Img): void {
  throw new Error('0.3.0 stub: renderPattern');
}

/** GLSL sampling a tiled pattern: `vec4 patternAt(vec2 p)`; the pattern arrives as an aux 'asset' input. */
export function patternGlsl(): string {
  throw new Error('0.3.0 stub: patternGlsl');
}

/**
 * Fill-layer hook (fill.ts calls this for { kind: 'pattern' }). STUB: paints mid-grey; see
 * renderGradientFill. Replace the body with renderPattern over the document.
 */
export function renderPatternFill(_pattern: Extract<Asset, { kind: 'pattern' }> | undefined, _scale: number, _angle: number, out: Img): void {
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = 128; d[i + 1] = 128; d[i + 2] = 128; d[i + 3] = 255; }
}
