// Reference filter: Gaussian blur. Separable, premultiplied, edges fade to transparent, and any
// radius up to 500 px: sigmas from 4 px up run at reduced resolution (see blur.ts), which keeps
// radius 40 as cheap as radius 4.
import { blurReach, gaussianPasses } from '../blur';
import type { EffectModule, Params } from '../types';

interface State { sigma: number }

export const gaussianBlur: EffectModule = {
  def: {
    type: 'gaussianBlur',
    kind: 'filter',
    name: 'Gaussian blur',
    category: 'Blur',
    summary: 'Softens the whole layer evenly; use small radii to calm noise, large ones for a dreamy background.',
    params: [
      {
        key: 'radius', label: 'Radius', kind: 'number', min: 0.1, max: 500, step: 0.1, unit: 'px', default: 4,
        scalesWithSize: true,
        why: 'How far each pixel spreads. A few pixels hides grain; tens of pixels turn a background into soft colour.',
      },
    ],
    describe: (p) => `${Number(p.radius)} px`,
  },
  impl: {
    kind: 'filter',
    // The radius is the Gaussian's standard deviation in document pixels, as Photoshop's radius is.
    prepare: (p: Params): State => ({ sigma: Math.max(0, Number(p.radius) || 0) }),
    identity: (s: State) => s.sigma <= 0.05,
    reach: (s: State) => blurReach(s.sigma),
    expandsAlpha: () => true,
    passes: (s: State) => gaussianPasses('src', 'blurred', s.sigma),
  },
};
