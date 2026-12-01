// A GradientDef's colour ramp sampled at 256 positions (straight RGBA8), the shared input of
// gradient map, duotone, gradient overlay, stroke and gradient fills. Geometry (linear, radial,
// angle ...) is gradient.ts's job; this is only the colour along t = 0..1.
import type { GradientDef } from '../types';

export const RAMP_SIZE = 256;

/**
 * 256 x 1 straight RGBA8; entry i is the colour at t = i / 255 (reverse flips t). Stop positions
 * are clamped to 0..1 before sorting (a stop dragged past an end acts at that end). The ramp is
 * 8-bit, so a GradientDef's `dither` cannot act inside it: an effect that honours dither adds its
 * own noise after sampling (gradient map does), or uses gradient.ts, which works in float.
 */
export function gradientRamp(def: GradientDef): Uint8ClampedArray {
  const out = new Uint8ClampedArray(RAMP_SIZE * 4);
  const stops = def.stops.filter((s) => Number.isFinite(s.pos))
    .map((s) => ({ pos: s.pos < 0 ? 0 : s.pos > 1 ? 1 : s.pos, color: s.color }))
    .sort((a, b) => a.pos - b.pos);
  if (stops.length === 0) return out;
  for (let i = 0; i < RAMP_SIZE; i++) {
    let t = i / (RAMP_SIZE - 1);
    if (def.reverse) t = 1 - t;
    let k = 0;
    while (k < stops.length - 1 && stops[k + 1].pos < t) k++;
    const a = stops[k], b = stops[Math.min(k + 1, stops.length - 1)];
    const span = b.pos - a.pos;
    const f = t <= a.pos ? 0 : t >= b.pos ? 1 : span > 0 ? (t - a.pos) / span : 0;
    for (let c = 0; c < 4; c++) out[i * 4 + c] = a.color[c] + (b.color[c] - a.color[c]) * f;
  }
  return out;
}

/** Stable key for caching a ramp texture. */
export function rampKey(def: GradientDef): string {
  return JSON.stringify([def.stops, def.reverse]);
}
