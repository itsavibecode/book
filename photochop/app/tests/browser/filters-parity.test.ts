// Every filter through the shared parity helper: the default, two non-trivial settings and the
// extremes of the main controls, plus identity at the neutral setting where one exists. Distortion
// and noise filters use the loose tolerance (spec section B). Halftone does too: it is a screening
// threshold whose one-pixel dot edge turns a 1/255 difference in its blurred tone input into up
// to about 5/255 at dot edges (measured 93.7 percent within 2/255 for a 6 px line screen).
import { describe, it } from 'vitest';
import type { EffectValue } from '@/engine';
import { expectEffectParity, glAvailable } from './effect-parity';

type P = Record<string, EffectValue>;
interface Case { type: string; sets: P[]; loose?: boolean; neutral?: P }

const cases: Case[] = [
  { type: 'boxBlur', sets: [{}, { radius: 2 }, { radius: 13 }, { radius: 1 }, { radius: 70 }, { radius: 500 }], neutral: { radius: 0 } },
  { type: 'motionBlur', sets: [{}, { angle: 30, distance: 12 }, { angle: -120, distance: 45 }, { distance: 1 }, { angle: 180, distance: 1000 }], neutral: { distance: 0 } },
  { type: 'radialBlur', sets: [{}, { mode: 'zoom', amount: 30, centerX: 30, centerY: 60 }, { amount: 50, quality: 'best' }, { amount: 1, quality: 'draft' }, { mode: 'zoom', amount: 100 }], neutral: { amount: 0 } },
  { type: 'lensBlur', sets: [{}, { radius: 5, boost: 60, threshold: 150 }, { radius: 24 }, { radius: 1 }, { radius: 200, boost: 100, threshold: 0 }], neutral: { radius: 0 } },
  { type: 'tiltShift', sets: [{}, { position: 30, angle: 20, width: 10, blur: 6, feather: 15 }, { angle: -60, blur: 30 }, { blur: 0.5, width: 0 }, { blur: 100, width: 100, feather: 1 }], neutral: { blur: 0 } },
  { type: 'surfaceBlur', sets: [{}, { radius: 3, threshold: 40 }, { radius: 12, threshold: 8 }, { radius: 1, threshold: 2 }, { radius: 40, threshold: 255 }] },
  { type: 'sharpen', sets: [{}, { amount: 150 }, { amount: 20 }, { amount: 500 }], neutral: { amount: 0 } },
  { type: 'unsharpMask', sets: [{}, { amount: 250, radius: 4, threshold: 6 }, { amount: 60, radius: 30 }, { amount: 1, radius: 0.1 }, { amount: 500, radius: 250, threshold: 255 }], neutral: { threshold: 255 } },
  { type: 'smartSharpen', sets: [{}, { amount: 300, radius: 3, noise: 40 }, { amount: 80, radius: 0.6, noise: 0 }, { amount: 500, radius: 64, noise: 100 }], neutral: { amount: 0 } },
  { type: 'highPass', sets: [{}, { radius: 2.5 }, { radius: 40 }, { radius: 0.1 }, { radius: 250 }] },
  { type: 'addNoise', loose: true, sets: [{}, { amount: 30, distribution: 'uniform', mono: true, seed: 7 }, { amount: 50, seed: 123 }, { amount: 100, distribution: 'uniform' }, { amount: 100, seed: 99999 }], neutral: { amount: 0 } },
  { type: 'median', sets: [{}, { radius: 1 }, { radius: 4 }, { radius: 7 }, { radius: 64 }] },
  { type: 'dustAndScratches', sets: [{}, { radius: 3, threshold: 30 }, { radius: 1, threshold: 0 }, { radius: 32, threshold: 200 }], neutral: { threshold: 255 } },
  { type: 'pixelate', sets: [{}, { size: 2 }, { size: 7 }, { size: 33 }, { size: 200 }] },
  { type: 'mosaic', sets: [{}, { size: 9, grout: 3, groutColor: [250, 240, 200, 255] }, { size: 25, grout: 0 }, { size: 4, grout: 20 }, { size: 200, grout: 20, groutColor: [0, 0, 255, 128] }] },
  { type: 'crystallise', sets: [{}, { size: 8, seed: 42 }, { size: 45, seed: 3 }, { size: 3 }, { size: 200, seed: 99999 }] },
  { type: 'halftone', loose: true, sets: [{}, { size: 6, angle: 15, shape: 'line' }, { mode: 'cmyk', size: 10 }, { size: 3, angle: -90 }, { size: 100, mode: 'cmyk', shape: 'line', angle: 90 }] },
  { type: 'emboss', sets: [{}, { angle: 30, height: 1.5, amount: 250 }, { angle: -90, height: 8, amount: 60 }, { height: 1, amount: 1 }, { height: 10, amount: 500, angle: 180 }] },
  { type: 'findEdges', sets: [{}, { invert: false }, { mode: 'luminance' }, { invert: false, mode: 'luminance' }] },
  { type: 'oilPaint', sets: [{}, { radius: 2, levels: 8 }, { radius: 5, levels: 40 }, { radius: 1, levels: 4 }, { radius: 10, levels: 64 }] },
  { type: 'vignette', sets: [{}, { amount: 60, midpoint: 20, roundness: 80, feather: 20 }, { amount: -80, roundness: -70, color: [40, 20, 90, 255] }, { amount: -100, midpoint: 0, feather: 0 }, { amount: 100, midpoint: 100, feather: 100, roundness: -100 }], neutral: { amount: 0 } },
  { type: 'chromaticAberration', loose: true, sets: [{}, { amount: 7.5, angle: 45 }, { amount: -10, mode: 'radial' }, { amount: 0.5 }, { amount: 30, mode: 'radial' }], neutral: { amount: 0 } },
  { type: 'glow', sets: [{}, { threshold: 100, radius: 8, strength: 150 }, { threshold: 200, radius: 40 }, { threshold: 0, radius: 1, strength: 300 }, { threshold: 254, radius: 250 }], neutral: { strength: 0 } },
  { type: 'wave', loose: true, sets: [{}, { wavelength: 23, amplitude: 6, vertical: true, type: 'triangle' }, { wavelength: 31, amplitude: 9, horizontal: false, vertical: true, type: 'square' }, { wavelength: 2, amplitude: 0.5 }, { wavelength: 1000, amplitude: 200, vertical: true, type: 'square' }], neutral: { amplitude: 0 } },
  { type: 'ripple', loose: true, sets: [{}, { amount: 80, size: 9 }, { amount: -50, size: 40 }, { amount: 100, size: 4 }, { amount: -100, size: 200 }], neutral: { amount: 0 } },
  { type: 'twirl', loose: true, sets: [{}, { angle: -200, radius: 40, centerX: 60, centerY: 40 }, { angle: 45, radius: 90 }, { angle: 999, radius: 100 }, { angle: -999, radius: 1 }], neutral: { angle: 0 } },
  { type: 'spherise', loose: true, sets: [{}, { amount: -70, radius: 40, centerX: 65, centerY: 55 }, { amount: 30, radius: 80 }, { amount: 100, radius: 100 }, { amount: -100, radius: 1 }], neutral: { amount: 0 } },
  { type: 'pinch', loose: true, sets: [{}, { amount: -60 }, { amount: 25 }, { amount: 100 }, { amount: -100 }], neutral: { amount: 0 } },
  {
    type: 'lensCorrection', loose: true, neutral: {},
    sets: [{ distortion: 40 }, { distortion: -50, fill: true }, { vignette: 60, midpoint: 30, fringeRed: 80, fringeBlue: -60 }, { distortion: 100, vignette: -100, scale: 50 }, { distortion: -100, fringeRed: 100, fringeBlue: 100, scale: 150, fill: true, midpoint: 100 }],
  },
];

describe('filter parity, CPU against GL', () => {
  for (const c of cases) {
    it.skipIf(!glAvailable())(c.type, () => {
      const tolerance = c.loose ? 'loose' : 'default';
      for (const p of c.sets) expectEffectParity(c.type, p, { tolerance });
      if (c.neutral) expectEffectParity(c.type, c.neutral, { tolerance, identity: true, label: `${c.type} neutral` });
    }, 120_000);
  }

  it.skipIf(!glAvailable())('every filter also runs as an adjustment layer', () => {
    for (const c of cases) expectEffectParity(c.type, c.sets[1] ?? c.sets[0], { tolerance: c.loose ? 'loose' : 'default', via: 'adjustmentLayer', label: `${c.type} as adjustment layer` });
  }, 240_000);
});
