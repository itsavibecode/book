// Layer styles (kind 'style'). OWNED BY THE STYLES AGENT: only that agent edits this file.
// Each style lives in its own file in this folder and is listed here; the registry picks the list
// up (see ../registry.ts). _template.ts is a commented example and is deliberately not listed;
// shared.ts, glow.ts and bevel-height.ts are helpers. Drop shadow is the foundation's reference
// style (../builtin/drop-shadow.ts) and is already registered.
import type { EffectModule } from '../types';
import { bevel } from './bevel';
import { colourOverlay } from './colour-overlay';
import { gradientOverlay } from './gradient-overlay';
import { innerGlow } from './inner-glow';
import { innerShadow } from './inner-shadow';
import { outerGlow } from './outer-glow';
import { patternOverlay } from './pattern-overlay';
import { satin } from './satin';
import { stroke } from './stroke';

/** In Photoshop's dialog order (drawing order is STYLE_ORDER, whatever the list order). */
export const styleEffects: EffectModule[] = [
  bevel, stroke, innerShadow, innerGlow, satin, colourOverlay, gradientOverlay, patternOverlay, outerGlow,
];
