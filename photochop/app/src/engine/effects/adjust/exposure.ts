// Exposure: works in linear light, as a camera would. Exposure multiplies by 2^EV, offset adds
// to the linear value (lifts or sinks the darkest tones), gamma bends the result.
import { num } from '../common';
import type { EffectModule, Params } from '../types';
import { buildLut, linearToSrgb, lutAdjust, signed, srgbToLinear } from './colour';

export function exposureMap(v: number, ev: number, offset: number, gamma: number): number {
  let x = srgbToLinear(v) * 2 ** ev + offset;
  x = Math.max(0, x) ** (1 / Math.max(0.01, gamma));
  return linearToSrgb(Math.min(1, x));
}

export const exposure: EffectModule = {
  def: {
    type: 'exposure',
    kind: 'adjust',
    name: 'Exposure',
    category: 'Tone',
    summary: 'Corrects a shot that was under- or over-exposed, in stops like a camera.',
    params: [
      { key: 'exposure', label: 'Exposure', kind: 'number', min: -20, max: 20, step: 0.01, unit: 'EV', default: 0, why: 'One stop doubles the light: raise it for an underexposed shot, lower it to recover a bright one. Highlights clip first.' },
      { key: 'offset', label: 'Offset', kind: 'number', min: -0.5, max: 0.5, step: 0.0001, default: 0, why: 'Small negative values deepen the shadows and remove a grey haze; positive values lift them. Highlights barely move.' },
      { key: 'gamma', label: 'Gamma correction', kind: 'number', min: 0.01, max: 9.99, step: 0.01, default: 1, why: 'Above 1 brightens the midtones after the exposure change, below 1 darkens them.' },
    ],
    describe: (p) => `${signed(num(p, 'exposure'), 2)} EV${num(p, 'offset') ? `, offset ${signed(num(p, 'offset'), 3)}` : ''}${num(p, 'gamma', 1) !== 1 ? `, gamma ${num(p, 'gamma', 1).toFixed(2)}` : ''}`,
  },
  impl: lutAdjust((p: Params) => {
    const ev = num(p, 'exposure'), off = num(p, 'offset'), g = num(p, 'gamma', 1);
    if (ev === 0 && off === 0 && g === 1) return buildLut((_c, v) => v);
    return buildLut((_c, v) => exposureMap(v, ev, off, g));
  }),
};
