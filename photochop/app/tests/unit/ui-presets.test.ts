// The eight built-in photo presets must be made of registered effects with params those effects
// really have, inside their ranges (an unknown key would be dropped silently when applied).
import { describe, expect, it } from 'vitest';
import { getEffect } from '@/engine';

// The app modules expect a browser frame clock; the unit project runs in Node.
(globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
const { BUILTIN_PRESETS, build, sanitise } = await import('@/app/presets');

describe('built-in photo presets', () => {
  it('are the reference app\'s eight looks', () => {
    expect(BUILTIN_PRESETS.map((p) => p.name)).toEqual(['Warm glow', 'Cool tone', 'Vintage', 'Vivid', 'Dramatic', 'Pastel', 'B&W high contrast', 'Golden hour']);
  });

  for (const p of BUILTIN_PRESETS) {
    it(`${p.name} uses real effects and params`, () => {
      for (const e of p.effects) {
        const def = getEffect(e.type);
        expect(def, e.type).toBeTruthy();
        expect(def!.category).not.toBe('Unknown');
        for (const [k, v] of Object.entries(e.params)) {
          const spec = def!.params.find((s) => s.key === k);
          expect(spec, `${e.type}.${k}`).toBeTruthy();
          if (typeof v === 'number') {
            if (spec!.min !== undefined) expect(v).toBeGreaterThanOrEqual(spec!.min);
            if (spec!.max !== undefined) expect(v).toBeLessThanOrEqual(spec!.max);
          }
          if (spec!.kind === 'select') expect(spec!.options!.map((o) => o[0])).toContain(v);
        }
      }
      const built = build(p, 0.5);
      expect(built).toHaveLength(p.effects.length);
      expect(built.every((e) => e.amount === 0.5)).toBe(true);
    });
  }

  it('imports only well-formed presets of known effects', () => {
    const list = sanitise({ presets: [{ name: 'A', effects: [{ type: 'invert', amount: 2, params: {} }, { type: 'nope', params: {} }] }, { name: '', effects: [] }, 5] });
    expect(list).toHaveLength(1);
    expect(list[0].effects).toEqual([{ type: 'invert', enabled: true, amount: 1, params: {} }]);
  });
});
