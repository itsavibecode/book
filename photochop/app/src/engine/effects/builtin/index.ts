// The foundation's reference effects, one per kind. Owned by the foundation; the adjust, filters
// and styles agents register theirs through their own folder's index.ts.
import type { EffectModule } from '../types';
import { dropShadow } from './drop-shadow';
import { gaussianBlur } from './gaussian-blur';
import { invert } from './invert';

export const builtinEffects: EffectModule[] = [invert, gaussianBlur, dropShadow];
