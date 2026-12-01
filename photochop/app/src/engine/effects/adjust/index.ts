// Adjustments (kind 'adjust'). OWNED BY THE ADJUST AGENT: only that agent edits this file.
// Each effect lives in its own file in this folder and is listed here; the registry picks the list
// up (see ../registry.ts). _template.ts is a commented example and is deliberately not listed;
// colour.ts holds shared maths. Invert is a builtin (../builtin/invert.ts).
import type { EffectModule } from '../types';
import { blackWhite } from './black-white';
import { brightnessContrast } from './brightness-contrast';
import { channelMixer } from './channel-mixer';
import { colourBalance } from './colour-balance';
import { colourLookup } from './colour-lookup';
import { curves } from './curves';
import { duotone } from './duotone';
import { exposure } from './exposure';
import { gamma } from './gamma';
import { gradientMap } from './gradient-map';
import { greyscale } from './greyscale';
import { hueSaturation } from './hue-saturation';
import { levels } from './levels';
import { photoFilter } from './photo-filter';
import { posterise } from './posterise';
import { replaceColour } from './replace-colour';
import { selectiveColour } from './selective-colour';
import { sepia } from './sepia';
import { shadowsHighlights } from './shadows-highlights';
import { solarise } from './solarise';
import { temperatureTint } from './temperature-tint';
import { threshold } from './threshold';
import { vibrance } from './vibrance';

export const adjustEffects: EffectModule[] = [
  // Tone
  brightnessContrast, levels, curves, exposure, gamma, shadowsHighlights,
  // Colour
  hueSaturation, vibrance, colourBalance, temperatureTint, blackWhite, greyscale, sepia, photoFilter,
  channelMixer, posterise, threshold, solarise, gradientMap, duotone, selectiveColour, replaceColour, colourLookup,
];
