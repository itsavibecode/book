// Mask painting maths shared by Brush, Eraser and Fill.
import type { RGBA } from '@/engine';

/** Grey level a colour paints into a mask: its lightness (white reveals, black hides). */
export function maskValueOf(c: RGBA): number {
  return Math.round(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]);
}
