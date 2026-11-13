// Small pieces several effects share: the blend-mode select options, param readers and the light
// direction (local angle or the document's global light).
import { BLEND_MODES_IMPLEMENTED, BLEND_MODE_LABELS, type BlendMode, type RGBA } from '../types';
import type { EffectEnv, Params } from './types';

/** Options for a 'select' param holding a blend mode, in Photoshop's menu order. */
export const BLEND_OPTIONS: Array<[string, string]> = BLEND_MODES_IMPLEMENTED.map((m) => [m, BLEND_MODE_LABELS[m]]);

export function num(p: Params, key: string, fallback = 0): number {
  const v = p[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function bool(p: Params, key: string, fallback = false): boolean {
  const v = p[key];
  return typeof v === 'boolean' ? v : fallback;
}

export function color(p: Params, key: string, fallback: RGBA = [0, 0, 0, 255]): RGBA {
  const v = p[key];
  return Array.isArray(v) && v.length === 4 && v.every((x) => typeof x === 'number') ? (v as RGBA) : fallback;
}

export function blendMode(p: Params, key = 'mode', fallback: BlendMode = 'normal'): BlendMode {
  const v = p[key];
  return typeof v === 'string' && (BLEND_MODES_IMPLEMENTED as readonly string[]).includes(v) ? (v as BlendMode) : fallback;
}

/**
 * Light direction in degrees (Photoshop convention: 0 = from the right, 90 = from the top,
 * counter-clockwise). useGlobal reads the document's global light.
 */
export function lightAngle(p: Params, env: EffectEnv, angleKey = 'angle', globalKey = 'useGlobalLight'): number {
  return bool(p, globalKey, false) ? env.globalLight.angle : num(p, angleKey, 120);
}

/** Offset (document px, y down) of something cast away from a light at `deg` by `distance`. */
export function castOffset(deg: number, distance: number): { dx: number; dy: number } {
  const a = (deg * Math.PI) / 180;
  return { dx: -Math.cos(a) * distance, dy: Math.sin(a) * distance };
}
