// Duotone: a gradient map with exactly two colours, kept as its own entry because it is how people
// ask for the look (shadow ink and highlight ink).
import { color } from '../common';
import type { EffectModule, Params } from '../types';
import { hex } from './colour';
import { RAMP_GLSL, rampCpu, twoStopGradient, type RampState } from './gradient-map';

const SHADOW: [number, number, number, number] = [28, 36, 92, 255];
const HIGHLIGHT: [number, number, number, number] = [250, 214, 150, 255];

export const duotone: EffectModule = {
  def: {
    type: 'duotone',
    kind: 'adjust',
    name: 'Duotone',
    category: 'Colour',
    summary: 'Two-colour print look: one ink for the shadows, another for the highlights.',
    params: [
      { key: 'shadow', label: 'Shadow colour', kind: 'color', default: SHADOW, why: 'Colours the darkest parts. A deep, dark colour keeps the picture readable.' },
      { key: 'highlight', label: 'Highlight colour', kind: 'color', default: HIGHLIGHT, why: 'Colours the brightest parts. A light colour keeps detail in the highlights; swap the two for a negative-like look.' },
    ],
    describe: (p) => `${hex(color(p, 'shadow', SHADOW))} to ${hex(color(p, 'highlight', HIGHLIGHT))}`,
  },
  impl: {
    kind: 'adjust',
    prepare: (p: Params): RampState => ({ gradient: twoStopGradient(color(p, 'shadow', SHADOW), color(p, 'highlight', HIGHLIGHT)), dither: false }),
    aux: (s: RampState) => [{ name: 'ramp', kind: 'ramp', gradient: s.gradient }],
    cpu: rampCpu,
    glsl: RAMP_GLSL,
    uniforms(s: RampState, u) { u.i('$dither', s.dither ? 1 : 0); },
  },
};
