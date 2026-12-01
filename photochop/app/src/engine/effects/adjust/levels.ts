// Levels: input black, gamma, input white, output black, output white for the composite (master)
// and for red, green and blue separately. Params are flat numbers so the registry clamps each:
// master keys are 'inBlack', 'gamma', 'inWhite', 'outBlack', 'outWhite'; a channel prefixes them
// ('redInBlack', 'greenGamma', 'blueOutWhite'). Order: the master curve first, then the channel's.
import type { EffectParamSpec } from '../../contract';
import { num } from '../common';
import type { EffectModule, Params } from '../types';
import { buildLut, lutAdjust } from './colour';

export const LEVELS_CHANNELS = ['', 'red', 'green', 'blue'] as const;
export const LEVELS_FIELDS = ['inBlack', 'gamma', 'inWhite', 'outBlack', 'outWhite'] as const;
export type LevelsField = (typeof LEVELS_FIELDS)[number];

/** Param key of a field for a channel prefix ('' = master). */
export function levelsKey(channel: (typeof LEVELS_CHANNELS)[number], field: LevelsField): string {
  return channel ? channel + field[0].toUpperCase() + field.slice(1) : field;
}

/**
 * One value through levels. Black and white are 0..255; when white is not above black it is
 * treated as black + 1 (black 255 becomes 254 / 255), so the map never divides by zero.
 */
export function levelsMap(v: number, inBlack: number, gamma: number, inWhite: number, outBlack: number, outWhite: number): number {
  let b = inBlack, w = inWhite;
  if (w <= b) {
    if (b >= 255) { b = 254; w = 255; } else w = b + 1;
  }
  let n = (v * 255 - b) / (w - b);
  n = n < 0 ? 0 : n > 1 ? 1 : n;
  n = n ** (1 / Math.max(0.01, gamma));
  return (outBlack + n * (outWhite - outBlack)) / 255;
}

const DEFAULTS: Record<LevelsField, number> = { inBlack: 0, gamma: 1, inWhite: 255, outBlack: 0, outWhite: 255 };

function fieldSpecs(channel: (typeof LEVELS_CHANNELS)[number], group: string): EffectParamSpec[] {
  const k = (f: LevelsField) => levelsKey(channel, f);
  const whose = channel ? `the ${channel} channel` : 'all three channels';
  return [
    { key: k('inBlack'), label: 'Input black', kind: 'number', min: 0, max: 255, step: 1, default: 0, group, why: `Move it right until the darkest real detail in ${whose} touches black: it deepens shadows and removes haze.` },
    { key: k('gamma'), label: 'Gamma', kind: 'number', min: 0.1, max: 9.99, step: 0.01, default: 1, group, why: `Above 1 brightens the midtones of ${whose}, below 1 darkens them, without moving black or white.` },
    { key: k('inWhite'), label: 'Input white', kind: 'number', min: 0, max: 255, step: 1, default: 255, group, why: `Move it left until the brightest real detail in ${whose} touches white: it brightens a dull picture.` },
    { key: k('outBlack'), label: 'Output black', kind: 'number', min: 0, max: 255, step: 1, default: 0, group, why: `Raise it to fade the shadows of ${whose} to grey, for a matte look or to make room for print.` },
    { key: k('outWhite'), label: 'Output white', kind: 'number', min: 0, max: 255, step: 1, default: 255, group, why: `Lower it to dim the brightest values of ${whose}, for a softer look or to avoid pure white.` },
  ];
}

function read(p: Params, channel: (typeof LEVELS_CHANNELS)[number]): number[] {
  return LEVELS_FIELDS.map((f) => num(p, levelsKey(channel, f), DEFAULTS[f]));
}

function changed(p: Params, channel: (typeof LEVELS_CHANNELS)[number]): boolean {
  return LEVELS_FIELDS.some((f) => num(p, levelsKey(channel, f), DEFAULTS[f]) !== DEFAULTS[f]);
}

export const levels: EffectModule = {
  def: {
    type: 'levels',
    kind: 'adjust',
    name: 'Levels',
    category: 'Tone',
    summary: 'Sets the black point, white point and midtone brightness, overall or per colour channel.',
    editor: 'levels',
    params: [
      ...fieldSpecs('', 'RGB'),
      ...fieldSpecs('red', 'Red'),
      ...fieldSpecs('green', 'Green'),
      ...fieldSpecs('blue', 'Blue'),
    ],
    describe(p) {
      const [b, g, w] = read(p, '');
      const extra = LEVELS_CHANNELS.slice(1).filter((c) => changed(p, c)).length;
      return `${b}, ${g.toFixed(2)}, ${w}${extra ? `, ${extra} channel${extra > 1 ? 's' : ''}` : ''}`;
    },
  },
  impl: lutAdjust((p: Params) => {
    const m = read(p, '');
    const ch = [read(p, 'red'), read(p, 'green'), read(p, 'blue')];
    return buildLut((c, v) => {
      const x = levelsMap(v, m[0], m[1], m[2], m[3], m[4]);
      const k = ch[c];
      return levelsMap(x < 0 ? 0 : x > 1 ? 1 : x, k[0], k[1], k[2], k[3], k[4]);
    });
  }),
};
