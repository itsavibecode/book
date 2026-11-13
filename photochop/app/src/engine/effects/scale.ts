// Effect params measured in pixels follow the content when it is resized: a 10 px blur on a
// layer scaled to half size becomes 5 px. Only params whose spec says scalesWithSize change;
// angles, percentages and colours never do.
import type { Effect, Mat3 } from '../types';
import { getEffect } from './registry';

/** New effect objects with every length param multiplied by k (clamped to its spec); the same array when nothing changes. */
export function scaleEffectLengths(list: readonly Effect[], k: number): Effect[] {
  if (!Number.isFinite(k) || k <= 0 || Math.abs(k - 1) < 1e-9) return list as Effect[];
  let changed = false;
  const out = list.map((e) => {
    const s = scaleEffect(e, k);
    if (s !== e) changed = true;
    return s;
  });
  return changed ? out : (list as Effect[]);
}

export function scaleEffect(e: Effect, k: number): Effect {
  const def = getEffect(e.type);
  if (!def) return e;
  let params: Effect['params'] | null = null;
  for (const p of def.params) {
    const v = e.params[p.key];
    if (!p.scalesWithSize || p.kind !== 'number' || typeof v !== 'number') continue;
    let x = v * k;
    if (p.min !== undefined) x = Math.max(p.min, x);
    if (p.max !== undefined) x = Math.min(p.max, x);
    if (!params) params = { ...e.params };
    params[p.key] = x;
  }
  return params ? { ...e, params } : e;
}

/** Linear size change of a document matrix (sqrt of the area scale of its linear part). */
export function matrixScale(m: Mat3): number {
  return Math.sqrt(Math.abs(m[0] * m[4] - m[1] * m[3]));
}
