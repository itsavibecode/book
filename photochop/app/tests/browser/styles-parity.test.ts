// CPU / GL parity of every layer style on the shared fixture (hard-edged shape, soft edge,
// semi-transparent photo area, a hole) plus text-like thin strokes: the default, two non-trivial
// settings and the extremes of each style. Tolerances are spec section B's (expectEffectParity).
import { describe, expect, it } from 'vitest';
import type { EffectValue, GradientDef } from '@/engine';
import { expectEffectParity, glAvailable } from './effect-parity';
import { PATTERN_ID, styleSetup } from './styles-fixture';

const gl = glAvailable();
const setup = styleSetup;

function run(type: string, params: Record<string, EffectValue> = {}, label?: string) {
  const r = expectEffectParity(type, params, { setup, label: label ?? `${type} ${JSON.stringify(params)}` });
  return r;
}

const SUNSET: GradientDef = {
  type: 'linear', angle: 30, scale: 0.8, reverse: false, dither: false,
  stops: [{ pos: 0, color: [43, 16, 85, 255] }, { pos: 0.4, color: [180, 36, 106, 200] }, { pos: 1, color: [255, 211, 110, 255] }],
};

const grad = (type: GradientDef['type'], extra: Partial<GradientDef> = {}): GradientDef => ({ ...SUNSET, type, ...extra });

describe('layer style parity (CPU vs GL)', () => {
  it.skipIf(!gl)('inner shadow', () => {
    run('innerShadow');
    run('innerShadow', { distance: 12, size: 9, choke: 30, useGlobalLight: false, angle: 45, color: [20, 0, 90, 255] });
    run('innerShadow', { distance: 3, size: 24, mode: 'normal' });
    run('innerShadow', { distance: 0, size: 0, choke: 0 });
    run('innerShadow', { distance: 1000, size: 250, choke: 100 });
  });

  it.skipIf(!gl)('outer glow', () => {
    run('outerGlow');
    run('outerGlow', { size: 18, spread: 25, range: 30, color: [0, 200, 255, 255] });
    run('outerGlow', { technique: 'precise', size: 10, spread: 40, fillType: 'gradient', gradient: grad('linear'), mode: 'normal' });
    run('outerGlow', { size: 0, spread: 0, range: 1 });
    run('outerGlow', { size: 250, spread: 100, range: 100 });
  });

  it.skipIf(!gl)('inner glow', () => {
    run('innerGlow');
    run('innerGlow', { size: 14, choke: 20, source: 'centre', range: 70 });
    run('innerGlow', { technique: 'precise', size: 8, fillType: 'gradient', gradient: grad('linear'), mode: 'multiply' });
    run('innerGlow', { size: 0, choke: 100, range: 1 });
    run('innerGlow', { size: 250, choke: 0, range: 100, technique: 'precise', source: 'centre' });
  });

  it.skipIf(!gl)('satin', () => {
    run('satin');
    run('satin', { angle: -60, distance: 4, size: 6, invert: false, color: [120, 60, 0, 255] });
    run('satin', { angle: 90, distance: 30, size: 40, mode: 'screen', color: [255, 255, 255, 255] });
    run('satin', { distance: 1, size: 0 });
    run('satin', { distance: 250, size: 250 });
  });

  it.skipIf(!gl)('stroke', () => {
    run('stroke');
    run('stroke', { size: 6, position: 'inside', color: [0, 90, 255, 255] });
    run('stroke', { size: 9, position: 'centre', fillType: 'gradient', gradient: grad('angle'), alignWithLayer: true });
    run('stroke', { size: 4, fillType: 'gradient', gradient: grad('diamond', { dither: true }), alignWithLayer: false });
    run('stroke', { size: 1, position: 'outside' });
    run('stroke', { size: 250, position: 'centre' });
  });

  it.skipIf(!gl)('colour overlay', () => {
    run('colourOverlay');
    run('colourOverlay', { color: [0, 128, 255, 160], mode: 'multiply' });
    run('colourOverlay', { color: [255, 230, 0, 255], mode: 'hue' });
    run('colourOverlay', { color: [255, 255, 255, 255], mode: 'difference' });
  });

  it.skipIf(!gl)('gradient overlay: every type, reverse, dither, scale, alignment', () => {
    run('gradientOverlay');
    for (const type of ['linear', 'radial', 'angle', 'reflected', 'diamond'] as const) {
      run('gradientOverlay', { gradient: grad(type) }, `gradientOverlay ${type}`);
    }
    run('gradientOverlay', { gradient: grad('radial', { reverse: true, dither: true, scale: 1.5 }), mode: 'overlay' }, 'gradientOverlay radial reverse dither 150%');
    run('gradientOverlay', { gradient: grad('linear', { scale: 0.1, angle: -135 }), alignWithLayer: false }, 'gradientOverlay document 10%');
    run('gradientOverlay', { gradient: { ...SUNSET, stops: [{ pos: 0.5, color: [10, 200, 30, 255] }] } }, 'gradientOverlay single stop');
  });

  it.skipIf(!gl)('pattern overlay', () => {
    run('patternOverlay', { pattern: { asset: PATTERN_ID } });
    run('patternOverlay', { pattern: { asset: PATTERN_ID }, scale: 250, angle: 30, mode: 'multiply' });
    run('patternOverlay', { pattern: { asset: PATTERN_ID }, scale: 37, angle: -100 });
    run('patternOverlay', { pattern: { asset: PATTERN_ID }, scale: 1, angle: 180 });
    run('patternOverlay', { pattern: { asset: PATTERN_ID }, scale: 1000, angle: -180 });
    // No asset (the default) and a missing asset draw nothing.
    expectEffectParity('patternOverlay', {}, { setup, identity: true, label: 'patternOverlay no asset' });
    expectEffectParity('patternOverlay', { pattern: { asset: 'missing' } }, { setup, identity: true, label: 'patternOverlay missing asset' });
  });

  it.skipIf(!gl)('bevel and emboss: every style and technique', () => {
    run('bevel');
    for (const style of ['innerBevel', 'outerBevel', 'emboss', 'pillowEmboss']) {
      for (const technique of ['smooth', 'chiselHard']) run('bevel', { style, technique, size: 7 }, `bevel ${style} ${technique}`);
    }
    run('bevel', { size: 12, soften: 4, depth: 250, direction: 'down', useGlobalLight: false, angle: 30, altitude: 60 });
    run('bevel', { highlightColor: [255, 220, 150, 255], shadowColor: [0, 40, 120, 255], highlightMode: 'overlay', shadowMode: 'overlay' });
    run('bevel', { highlightMode: 'normal', shadowMode: 'colorBurn', shadowColor: [90, 0, 0, 255] });
    run('bevel', { size: 1, depth: 1, soften: 0, altitude: 0 });
    run('bevel', { size: 250, depth: 1000, soften: 16, altitude: 90, style: 'emboss' });
  });

  it.skipIf(!gl)('styles never touch pixels where they should not', () => {
    // Over-styles that stay inside the layer leave fully transparent pixels transparent.
    for (const [type, params] of [
      ['innerShadow', {}], ['innerGlow', {}], ['satin', {}], ['colourOverlay', {}], ['gradientOverlay', {}],
      ['patternOverlay', { pattern: { asset: PATTERN_ID } }], ['stroke', { position: 'inside' }], ['bevel', {}],
    ] as Array<[string, Record<string, EffectValue>]>) {
      const r = expectEffectParity(type, params, { setup, keepsTransparent: true, label: `${type} inside only` });
      expect(r.maxDiff).toBeLessThanOrEqual(8);
    }
  });
});
