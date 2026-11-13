// Reference adjust effect: Invert. The smallest complete example of the adjust shape: a
// definition, prepare, a CPU function over straight floats and the same maths in GLSL.
import type { EffectModule } from '../types';

export const invert: EffectModule = {
  def: {
    type: 'invert',
    kind: 'adjust',
    name: 'Invert',
    category: 'Colour',
    summary: 'Turns every colour into its opposite, like a photographic negative.',
    params: [],
    describe: () => '',
  },
  impl: {
    kind: 'adjust',
    // No params, so nothing to precompute; prepare still runs once per settings change.
    prepare: () => null,
    cpu(px, n) {
      // Straight floats 0..1, stride 4; alpha (px[i + 3]) is read-only and passed through.
      for (let i = 0; i < n * 4; i += 4) {
        px[i] = 1 - px[i];
        px[i + 1] = 1 - px[i + 1];
        px[i + 2] = 1 - px[i + 2];
      }
    },
    glsl: /* glsl */ `
vec3 $apply(vec3 c, float a, ivec2 p) { return 1.0 - c; }
`,
  },
};
