// Small helpers behind the UI's gradient and pattern previews that gradient.ts and pattern.ts do
// not already give in one call.
import type { GradientDef, RGBA } from '../types';
import { gradientColours, normaliseGradient, stopColourAt } from './gradient';

/** Straight colour (0..255 floats) at t = 0..1 along a gradient, honouring reverse; transparent with no stops. */
export function gradientColourAt(def: GradientDef, t: number): RGBA {
  const out = new Float64Array(4);
  const u = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  stopColourAt(gradientColours(normaliseGradient(def)), u, out);
  return [out[0], out[1], out[2], out[3]];
}
