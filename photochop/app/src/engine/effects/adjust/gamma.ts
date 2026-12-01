// Gamma per channel: v^(1 / gamma), so values above 1 brighten. Black and white never move.
import { num } from '../common';
import type { EffectModule, Params } from '../types';
import { buildLut, lutAdjust } from './colour';

const why = (ch: string, cast: string) => `Above 1 brightens the ${ch} midtones, below 1 darkens them: use it to remove a ${cast} cast from the midtones only.`;

export const gamma: EffectModule = {
  def: {
    type: 'gamma',
    kind: 'adjust',
    name: 'Gamma',
    category: 'Tone',
    summary: 'Brightens or darkens the midtones of each colour channel while black and white stay put.',
    params: [
      { key: 'red', label: 'Red', kind: 'number', min: 0.1, max: 9.99, step: 0.01, default: 1, why: why('red', 'red or cyan') },
      { key: 'green', label: 'Green', kind: 'number', min: 0.1, max: 9.99, step: 0.01, default: 1, why: why('green', 'green or magenta') },
      { key: 'blue', label: 'Blue', kind: 'number', min: 0.1, max: 9.99, step: 0.01, default: 1, why: why('blue', 'blue or yellow') },
    ],
    describe: (p) => ['red', 'green', 'blue'].map((k) => num(p, k, 1).toFixed(2)).join(', '),
  },
  impl: lutAdjust((p: Params) => {
    const g = [num(p, 'red', 1), num(p, 'green', 1), num(p, 'blue', 1)].map((x) => 1 / Math.max(0.01, x));
    return buildLut((c, v) => (g[c] === 1 ? v : v ** g[c]));
  }),
};
