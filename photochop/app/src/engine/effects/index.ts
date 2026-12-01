// Public surface of the effects module for src/engine/index.ts. The arrow wrappers in index.ts
// keep the stubs late-bound, so an agent replacing a stub body needs no wiring change.
export { createEffect, getEffect, listEffects, paramApplies } from './registry';
export { defaultGradients, builtinPatterns } from './defaults';
export { parseCubeLut } from './lut';
export { histogram, autoParams } from './analysis';
export { createLiquify } from './liquify';
export { gradientCss, normaliseGradient, renderGradientChip, renderGradientStrip } from './gradient';
export { renderPatternSwatch } from './pattern';
export { gradientColourAt } from './preview';
