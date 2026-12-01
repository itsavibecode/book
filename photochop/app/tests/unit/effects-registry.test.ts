import { afterEach, describe, expect, it } from 'vitest';
import { BLEND_MODE_LABELS, createAdjustmentNode, createEffect, getEffect, listEffects, paramApplies } from '@/engine';
import { registerEffect, unregisterEffect, validateEffect, validateEffects } from '@/engine/effects/registry';
import { planStack } from '@/engine/effects/stack';
import { EffectCache } from '@/engine/effects/cache';
import { scaleEffectLengths } from '@/engine/effects/scale';
import { hash01, hashU32 } from '@/engine/effects/glsl';
import type { EffectModule } from '@/engine/effects/types';

const env = { docW: 100, docH: 80, assets: new Map(), globalLight: { angle: 120, altitude: 30 } };

const testAdjust = (type: string, extra: Partial<EffectModule['def']> = {}): EffectModule => ({
  def: { type, kind: 'adjust', name: type, category: 'Tone', summary: 'test', params: [], describe: () => '', ...extra },
  impl: { kind: 'adjust', prepare: () => null, cpu: () => undefined, glsl: 'vec3 $apply(vec3 c, float a, ivec2 p) { return c; }' },
});

afterEach(() => { for (const t of ['tA', 'tB', 'tPre', 'tDup', 'tWhy']) unregisterEffect(t); });

describe('effect registry', () => {
  it('lists the reference effects with complete definitions', () => {
    const types = listEffects().map((d) => d.type);
    expect(types).toEqual(expect.arrayContaining(['invert', 'gaussianBlur', 'dropShadow']));
    for (const d of listEffects()) for (const p of d.params) expect(p.why.length).toBeGreaterThan(10);
    expect(getEffect('gaussianBlur')!.describe({ radius: 12 })).toBe('12 px');
  });

  it('createEffect gives defaults, the definition amount and a fresh id and params each time', () => {
    const a = createEffect('dropShadow'), b = createEffect('dropShadow');
    expect(a.amount).toBe(0.75);
    expect(a.params).toMatchObject({ mode: 'multiply', distance: 5, size: 5, spread: 0, useGlobalLight: true });
    expect(a.id).not.toBe(b.id);
    (a.params.color as number[])[0] = 99;
    expect((b.params.color as number[])[0]).toBe(0);
    expect(() => createEffect('nope')).toThrow("no effect called 'nope'");
  });

  it('validation clamps known params, defaults missing ones and keeps unknown fields', () => {
    const e = validateEffect({
      id: 'e1', type: 'dropShadow', enabled: 'yes', amount: 3, futureFlag: { deep: [1, 2] },
      params: { distance: 99999, size: Number.NaN, mode: 'not-a-mode', color: [300, -4, 10, 255], extra: 'kept' },
    })!;
    expect(e.enabled).toBe(true);
    expect(e.amount).toBe(1);
    expect(e.params.distance).toBe(1000);
    expect(e.params.size).toBe(5);
    expect(e.params.mode).toBe('multiply');
    expect(e.params.color).toEqual([255, 0, 10, 255]);
    expect(e.params.spread).toBe(0);
    expect(e.params.extra).toBe('kept');
    expect((e as unknown as { futureFlag: unknown }).futureFlag).toEqual({ deep: [1, 2] });
  });

  it('unknown effect types are kept unchanged and described as "Unknown effect"', () => {
    const raw = { id: 'u1', type: 'fromTheFuture', enabled: true, amount: 0.5, params: { warp: 7, nested: { a: 1 } }, v: 2 };
    const [e] = validateEffects([raw, 42, null, { noType: true }]);
    expect(e).toEqual(raw);
    const d = getEffect('fromTheFuture')!;
    expect(d.name).toBe('Unknown effect');
    expect(d.describe({})).toBe('Unknown effect');
    expect(listEffects().some((x) => x.type === 'fromTheFuture')).toBe(false);
    // Not drawn: the plan skips it.
    expect(planStack([e], env, 'e', 'c').stages).toHaveLength(0);
  });

  it('refuses duplicates and params without a why', () => {
    registerEffect(testAdjust('tDup'));
    expect(() => registerEffect(testAdjust('tDup'))).toThrow('registered twice');
    expect(() => registerEffect(testAdjust('tWhy', { params: [{ key: 'k', label: 'K', kind: 'number', default: 1, why: '' }] }))).toThrow('why');
  });

  it('asset params name their asset kind; showWhen must point at another param', () => {
    for (const d of listEffects()) {
      for (const p of d.params) {
        if (p.kind === 'asset') expect(['lut', 'pattern', 'field'], `${d.type}.${p.key}`).toContain(p.assetKind);
        if (p.showWhen) expect(d.params.some((q) => q.key === p.showWhen!.key && q.key !== p.key), `${d.type}.${p.key}`).toBe(true);
      }
    }
    expect(getEffect('colourLookup')!.params[0].assetKind).toBe('lut');
    expect(getEffect('patternOverlay')!.params.find((p) => p.key === 'pattern')!.assetKind).toBe('pattern');
    expect(getEffect('liquify')!.params[0].assetKind).toBe('field');
    expect(() => registerEffect(testAdjust('tWhy', { params: [{ key: 'a', label: 'A', kind: 'asset', default: { asset: '' }, why: 'a long enough reason' }] }))).toThrow('assetKind');
    expect(() => registerEffect(testAdjust('tA', { params: [{ key: 'a', label: 'A', kind: 'number', default: 1, why: 'a long enough reason', showWhen: { key: 'nope', is: 1 } }] }))).toThrow('not another param');
  });

  it('paramApplies follows showWhen, using the default when the controlling param is missing', () => {
    const stroke = getEffect('stroke')!;
    const spec = (d: typeof stroke, k: string) => d.params.find((p) => p.key === k)!;
    expect(paramApplies(stroke, spec(stroke, 'color'), {})).toBe(true);
    expect(paramApplies(stroke, spec(stroke, 'gradient'), {})).toBe(false);
    expect(paramApplies(stroke, spec(stroke, 'gradient'), { fillType: 'gradient' })).toBe(true);
    expect(paramApplies(stroke, spec(stroke, 'color'), { fillType: 'gradient' })).toBe(false);
    expect(paramApplies(stroke, spec(stroke, 'size'), { fillType: 'gradient' })).toBe(true);
    const pf = getEffect('photoFilter')!;
    expect(paramApplies(pf, spec(pf, 'colour'), { filter: 'custom' })).toBe(true);
    expect(paramApplies(pf, spec(pf, 'colour'), { filter: 'warming85' })).toBe(false);
    const mix = getEffect('channelMixer')!;
    expect(paramApplies(mix, spec(mix, 'greyRed'), { monochrome: true })).toBe(true);
    expect(paramApplies(mix, spec(mix, 'redRed'), { monochrome: true })).toBe(false);
    const bevel = getEffect('bevel')!;
    expect(paramApplies(bevel, spec(bevel, 'angle'), {})).toBe(false);
    expect(paramApplies(bevel, spec(bevel, 'altitude'), { useGlobalLight: false })).toBe(true);
  });

  it('blend mode labels are British, sentence case, and shared with the style selects', () => {
    expect(BLEND_MODE_LABELS['color-burn']).toBe('Colour burn');
    expect(BLEND_MODE_LABELS.color).toBe('Colour');
    for (const l of Object.values(BLEND_MODE_LABELS)) expect(l).not.toMatch(/color|Color/);
    const mode = getEffect('dropShadow')!.params.find((p) => p.key === 'mode')!;
    expect(mode.options!.find(([v]) => v === 'darker-color')![1]).toBe('Darker colour');
  });

  it('adjustment layers take adjust and filter effects only', () => {
    expect(createAdjustmentNode('Invert', 'invert').effect.type).toBe('invert');
    expect(createAdjustmentNode('Blur', 'gaussianBlur').clip).toBe(false);
    expect(() => createAdjustmentNode('Shadow', 'dropShadow')).toThrow('not a layer style');
  });

  it('fuses consecutive adjusts, splits at filters and at an adjust with pre()', () => {
    registerEffect(testAdjust('tA'));
    registerEffect(testAdjust('tB'));
    const pre = testAdjust('tPre');
    (pre.impl as { pre?: unknown }).pre = () => [];
    registerEffect(pre);
    const mk = (t: string) => createEffect(t);
    const plan = planStack([mk('tA'), mk('invert'), mk('tB'), mk('gaussianBlur'), mk('tA'), mk('tPre'), mk('tB'), mk('dropShadow')], env, 'e', 'c');
    expect(plan.stages.map((s) => (s.kind === 'fused' ? s.items.map((i) => i.effect.type).join('+') : s.item.effect.type)))
      .toEqual(['tA+invert+tB', 'gaussianBlur', 'tA', 'tPre+tB']);
    expect(plan.styles.map((s) => s.effect.type)).toEqual(['dropShadow']);
    // Keys chain: each stage's key contains the previous one, so editing effect k only invalidates k onwards.
    for (let i = 1; i < plan.stages.length; i++) expect(plan.stages[i].key.startsWith(plan.stages[i - 1].key)).toBe(true);
    const off = mk('invert');
    off.enabled = false;
    expect(planStack([off], env, 'e', 'c').stages).toHaveLength(0);
  });

  it('scales length params only (resize image, transform)', () => {
    const s = createEffect('dropShadow');
    const [t] = scaleEffectLengths([s], 2);
    expect(t.params.distance).toBe(10);
    expect(t.params.size).toBe(10);
    expect(t.params.spread).toBe(0);
    expect(t.params.angle).toBe(120);
    expect(scaleEffectLengths([s], 1)[0]).toBe(s);
  });

  it('JS and GLSL share one integer hash (spot values)', () => {
    expect(hashU32(0, 0, 0)).toBe(0);
    expect(hashU32(12, 34, 5)).toBe(hashU32(12, 34, 5));
    expect(hashU32(12, 34, 5)).not.toBe(hashU32(34, 12, 5));
    const v = hash01(7, 9, 0x51ed);
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThan(1);
  });
});

describe('effect cache', () => {
  it('evicts least recently used nodes beyond the byte budget, never the one in use', () => {
    const released: number[] = [];
    const c = new EffectCache<number>((b) => released.push(b), 100, 10);
    for (let i = 0; i < 4; i++) {
      const e = c.use(`n${i}`);
      e.stages[0] = { key: 'k', buf: i, premul: false, bytes: 40 };
      c.unpin(`n${i}`);
    }
    expect(c.bytes).toBeLessThanOrEqual(100);
    expect(released).toEqual([0, 1]);
    const e = c.use('n2');
    e.stages[1] = { key: 'k2', buf: 9, premul: false, bytes: 90 };
    c.unpin('n2');
    expect(released).toContain(3);
    expect(c.size).toBe(1);
  });
});
