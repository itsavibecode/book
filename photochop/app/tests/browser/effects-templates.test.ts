// The three template files are real, working effects: registered here (only here) and run
// through the parity helper, so what the adjust, filters and styles agents copy is known good.
import { afterAll, describe, it } from 'vitest';
import { registerEffect, unregisterEffect } from '@/engine/effects/registry';
import { exampleCurve, exampleLocal } from '@/engine/effects/adjust/_template';
import { exampleGrain } from '@/engine/effects/filters/_template';
import { exampleInsideBand } from '@/engine/effects/styles/_template';
import { expectEffectParity, glAvailable } from './effect-parity';

const mods = [exampleCurve, exampleLocal, exampleGrain, exampleInsideBand];
for (const m of mods) registerEffect(m);
afterAll(() => { for (const m of mods) unregisterEffect(m.def.type); });

describe('effect templates pass parity', () => {
  it.skipIf(!glAvailable())('adjust: LUT curve and a pre() neighbourhood', () => {
    expectEffectParity('exampleCurve', { gamma: 1.8 });
    expectEffectParity('exampleCurve', { gamma: 1 }, { identity: true });
    expectEffectParity('exampleLocal', { amount: 80, radius: 12 });
    expectEffectParity('exampleCurve', { gamma: 0.6 }, { via: 'adjustmentLayer' });
  });

  it.skipIf(!glAvailable())('filter: seeded noise and a gradient ramp aux input', () => {
    expectEffectParity('exampleGrain', { amount: 40, seed: 7 }, { tolerance: 'loose' });
    expectEffectParity('exampleGrain', { amount: 25, mono: false }, { tolerance: 'loose' });
  });

  it.skipIf(!glAvailable())('style: the shared distance field', () => {
    expectEffectParity('exampleInsideBand', { size: 6, color: [255, 200, 0, 255], mode: 'multiply' });
  });
});
