// Filters (kind 'filter'). OWNED BY THE FILTERS AGENT: only that agent edits this file.
// Each effect lives in its own file in this folder and is listed here; the registry picks the list
// up (see ../registry.ts). _template.ts is a commented example and is deliberately not listed;
// _shared.ts holds helpers, not effects.
import type { EffectModule } from '../types';
import { addNoise } from './add-noise';
import { boxBlur } from './box-blur';
import { chromaticAberration } from './chromatic-aberration';
import { crystallise } from './crystallise';
import { dustAndScratches } from './dust-and-scratches';
import { emboss } from './emboss';
import { findEdges } from './find-edges';
import { glow } from './glow';
import { halftone } from './halftone';
import { highPassFilter } from './high-pass';
import { lensBlur } from './lens-blur';
import { lensCorrection } from './lens-correction';
import { liquify } from './liquify';
import { median } from './median';
import { mosaic } from './mosaic';
import { motionBlur } from './motion-blur';
import { oilPaint } from './oil-paint';
import { pinch } from './pinch';
import { pixelate } from './pixelate';
import { radialBlur } from './radial-blur';
import { ripple } from './ripple';
import { sharpen } from './sharpen';
import { smartSharpen } from './smart-sharpen';
import { spherise } from './spherise';
import { surfaceBlur } from './surface-blur';
import { tiltShift } from './tilt-shift';
import { twirl } from './twirl';
import { unsharpMask } from './unsharp-mask';
import { vignette } from './vignette';
import { wave } from './wave';

export const filterEffects: EffectModule[] = [
  // Blur
  boxBlur, motionBlur, radialBlur, lensBlur, tiltShift, surfaceBlur,
  // Sharpen
  sharpen, unsharpMask, smartSharpen, highPassFilter,
  // Noise
  addNoise, median, dustAndScratches,
  // Pixelate
  pixelate, mosaic, crystallise, halftone,
  // Stylise
  emboss, findEdges, oilPaint, vignette, chromaticAberration, glow,
  // Distort
  wave, ripple, twirl, spherise, pinch, lensCorrection, liquify,
];
