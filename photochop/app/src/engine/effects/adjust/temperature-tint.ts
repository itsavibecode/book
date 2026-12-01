// Temperature and tint: white-balance gains in linear light. Temperature trades blue for red,
// tint trades green for magenta; the gains are normalised so overall brightness stays the same.
import { num } from '../common';
import type { EffectModule, Params } from '../types';
import { buildLut, linearToSrgb, lutAdjust, signed, srgbToLinear } from './colour';

/** Linear-light gains [r, g, b] for temperature and tint in -100..100. */
export function whiteBalanceGains(temperature: number, tint: number): [number, number, number] {
  const t = temperature / 100, m = tint / 100;
  const r = 1 + 0.5 * t, b = 1 - 0.5 * t, g = 1 - 0.35 * m;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [r / y, g / y, b / y];
}

export const temperatureTint: EffectModule = {
  def: {
    type: 'temperatureTint',
    kind: 'adjust',
    name: 'Temperature and tint',
    category: 'Colour',
    summary: 'Fixes white balance: makes a cold shot warmer, a yellow indoor shot cooler, or removes a green cast.',
    params: [
      { key: 'temperature', label: 'Temperature', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Raise it when the picture looks too blue or cold; lower it when it looks too orange, like indoor light.' },
      { key: 'tint', label: 'Tint', kind: 'number', min: -100, max: 100, step: 1, default: 0, why: 'Raise it to remove a green cast (fluorescent light, foliage); lower it to remove a magenta one.' },
    ],
    describe: (p) => `${signed(num(p, 'temperature'))}, ${signed(num(p, 'tint'))}`,
  },
  impl: lutAdjust((p: Params) => {
    const t = num(p, 'temperature'), m = num(p, 'tint');
    if (t === 0 && m === 0) return buildLut((_c, v) => v);
    const gains = whiteBalanceGains(t, m);
    return buildLut((c, v) => linearToSrgb(Math.min(1, srgbToLinear(v) * gains[c])));
  }),
};
