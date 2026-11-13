// The three reference effects through the shared parity helper, at several settings.
import { describe, expect, it } from 'vitest';
import { commands } from '@/engine';
import { expectEffectParity, glAvailable } from './effect-parity';

const gl = glAvailable();

describe('reference effects: CPU and GL agree', () => {
  it.skipIf(!gl)('invert', () => {
    expectEffectParity('invert');
    expectEffectParity('invert', {}, { amount: 0.4, label: 'invert at 40 percent' });
    expectEffectParity('invert', {}, { via: 'adjustmentLayer', label: 'invert as an adjustment layer' });
  });

  it.skipIf(!gl)('gaussian blur, full resolution and downsampled radii', () => {
    for (const radius of [0.1, 0.6, 2, 3.9]) expectEffectParity('gaussianBlur', { radius });
    for (const radius of [4, 12.5, 40, 180, 500]) expectEffectParity('gaussianBlur', { radius }, { tolerance: 'loose' });
    expectEffectParity('gaussianBlur', { radius: 6 }, { amount: 0.5, tolerance: 'loose', label: 'blur 6 px at 50 percent' });
    expectEffectParity('gaussianBlur', { radius: 3 }, { via: 'adjustmentLayer', label: 'blur 3 px as an adjustment layer' });
  });

  it.skipIf(!gl)('gaussian blur 0.1 px is the identity', () => {
    expectEffectParity('gaussianBlur', { radius: 0.1 }, { identity: true });
  });

  it.skipIf(!gl)('drop shadow: defaults, spread, colour, global light, hard', () => {
    expectEffectParity('dropShadow');
    expectEffectParity('dropShadow', { distance: 12, size: 9, spread: 40, color: [20, 30, 160, 200], mode: 'normal' });
    expectEffectParity('dropShadow', { distance: 0, size: 0, spread: 0 }, { label: 'drop shadow with no size or distance' });
    expectEffectParity('dropShadow', { useGlobalLight: false, angle: -30, distance: 20, size: 30 }, { tolerance: 'loose' });
    expectEffectParity('dropShadow', { useGlobalLight: true, size: 3 }, {
      setup: (doc) => doc.history.push(commands.setGlobalLight(doc, { angle: 45, altitude: 30 })),
      label: 'drop shadow under a 45 degree global light',
    });
    expectEffectParity('dropShadow', { knockout: false, mode: 'screen', color: [250, 220, 40, 255] });
  });

  it.skipIf(!gl)('the helper reports a clear failure for a mismatch', () => {
    // A deliberately impossible ceiling shows the message format other agents will see.
    let message = '';
    try {
      expectEffectParity('gaussianBlur', { radius: 2 }, { maxDiff: -1, label: 'forced failure' });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/forced failure: max diff .*within 2\/255/);
  });
});
