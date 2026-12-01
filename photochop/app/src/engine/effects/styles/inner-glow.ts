// Inner glow: light along the inside of the layer's edge, or filling its centre. Maths in
// ./glow.ts; the glow is limited to the layer's own alpha.
import { gaussianPasses } from '../blur';
import { num } from '../common';
import { STYLE_ORDER, type EffectModule, type Params } from '../types';
import { GLOW_COLOUR, GLOW_GRADIENT, glowIdentity, glowPass, glowReach, prepareGlow, type GlowState } from './glow';
import { alphaPass, fillParams, modeParam } from './shared';

export const innerGlow: EffectModule = {
  def: {
    type: 'innerGlow',
    kind: 'style',
    name: 'Inner glow',
    category: 'Layer style',
    summary: 'Light along the inside of the edge (a rim light) or from the middle (a lit-from-within look).',
    defaultAmount: 0.75,
    params: [
      modeParam('screen', 'Screen only lightens the layer, like real light; Multiply with a dark colour gives an inner vignette instead.'),
      ...fillParams(GLOW_COLOUR, GLOW_GRADIENT, 'Colour of the glow. A darker colour with Multiply darkens the edge instead.'),
      { key: 'technique', label: 'Technique', kind: 'select', options: [['softer', 'Softer'], ['precise', 'Precise']], default: 'softer', group: 'Elements', why: 'Softer blurs the shape for a natural haze; Precise follows the exact outline, better for sharp corners and text.' },
      { key: 'source', label: 'Source', kind: 'select', options: [['edge', 'Edge'], ['centre', 'Centre']], default: 'edge', group: 'Elements', why: 'Edge lights the rim; Centre fills the middle and fades towards the edge.' },
      { key: 'choke', label: 'Choke', kind: 'number', min: 0, max: 100, step: 1, unit: '%', default: 0, group: 'Elements', why: 'Thickens the glow before it fades; high values give a solid inner rim.' },
      { key: 'size', label: 'Size', kind: 'number', min: 0, max: 250, step: 1, unit: 'px', default: 5, scalesWithSize: true, group: 'Elements', why: 'How far the glow reaches in from the edge.' },
      { key: 'range', label: 'Range', kind: 'number', min: 1, max: 100, step: 1, unit: '%', default: 50, group: 'Quality', why: 'Shapes the fade: lower keeps the glow bright further in, higher hugs the edge.' },
    ],
    describe: (p) => `${Math.round(num(p, 'size', 5))} px, ${p.source === 'centre' ? 'centre' : 'edge'}`,
  },
  impl: {
    kind: 'style',
    placement: 'over',
    order: STYLE_ORDER.innerGlow,
    prepare: (p: Params): GlowState => prepareGlow(p, true),
    identity: glowIdentity,
    reach: glowReach,
    usesDistance: (s: GlowState) => s.precise || s.hard > 0,
    blend: (s: GlowState) => s.mode,
    passes: (s: GlowState) => s.precise
      ? [glowPass(s)]
      : [alphaPass('shrunk', 'shrink', s.hard), ...gaussianPasses('shrunk', 'blurred', s.sigma), glowPass(s)],
  },
};
