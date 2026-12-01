// Outer glow: light spilling out from behind the layer's edge, drawn under the layer with its own
// blend mode (Screen by default, so it only ever lightens). Maths in ./glow.ts.
import { gaussianPasses } from '../blur';
import { num } from '../common';
import { STYLE_ORDER, type EffectModule, type Params } from '../types';
import { GLOW_COLOUR, GLOW_GRADIENT, glowIdentity, glowPass, glowReach, prepareGlow, type GlowState } from './glow';
import { alphaPass, fillParams, modeParam } from './shared';

export const outerGlow: EffectModule = {
  def: {
    type: 'outerGlow',
    kind: 'style',
    name: 'Outer glow',
    category: 'Layer style',
    summary: 'A halo of light round the layer: neon text, a soft highlight to lift a cut-out off a dark background.',
    defaultAmount: 0.75,
    params: [
      modeParam('screen', 'Screen only lightens what is behind, like real light; Normal paints the halo flat, which also works on light backgrounds.'),
      ...fillParams(GLOW_COLOUR, GLOW_GRADIENT, 'Colour of the halo. Saturated colours on a dark background read as neon.'),
      { key: 'technique', label: 'Technique', kind: 'select', options: [['softer', 'Softer'], ['precise', 'Precise']], default: 'softer', group: 'Elements', why: 'Softer blurs the shape for a natural haze; Precise follows the exact outline, better for sharp corners and text.' },
      { key: 'spread', label: 'Spread', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 0, group: 'Elements', why: 'Thickens the glow before it fades; high values give a solid rim with a short fade.' },
      { key: 'size', label: 'Size', kind: 'number', min: 0, max: 250, step: 1, unit: 'px', default: 5, scalesWithSize: true, group: 'Elements', why: 'How far the glow reaches from the edge.' },
      { key: 'range', label: 'Range', kind: 'number', min: 1, max: 100, step: 1, unit: '%', default: 50, group: 'Quality', why: 'Shapes the fade: lower keeps the glow bright further out, higher hugs the edge.' },
    ],
    describe: (p) => `${Math.round(num(p, 'size', 5))} px`,
  },
  impl: {
    kind: 'style',
    placement: 'under',
    order: STYLE_ORDER.outerGlow,
    prepare: (p: Params): GlowState => prepareGlow(p, false),
    identity: glowIdentity,
    reach: glowReach,
    usesDistance: (s: GlowState) => s.precise || s.hard > 0,
    blend: (s: GlowState) => s.mode,
    passes: (s: GlowState) => s.precise
      ? [glowPass(s)]
      : [alphaPass('grown', 'grow', s.hard), ...gaussianPasses('grown', 'blurred', s.sigma), glowPass(s)],
  },
};
