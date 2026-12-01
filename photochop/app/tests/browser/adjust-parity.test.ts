// CPU / GL parity for every adjustment: the default, two non-trivial settings and the extremes,
// plus identity at the neutral setting (spec B tolerances, through the shared helper).
import { describe, expect, it } from 'vitest';
import { commands, createEffect, type EffectValue } from '@/engine';
import { identityLut, parseCubeLut } from '@/engine/effects/lut';
import { expectEffectParity, glAvailable } from './effect-parity';

type P = Record<string, EffectValue>;
const run = (type: string, list: P[]) => { for (const p of list) expectEffectParity(type, p); };

describe('adjustments: CPU and GL agree', () => {
  it.skipIf(!glAvailable())('tone', () => {
    expectEffectParity('brightnessContrast', {}, { identity: true });
    run('brightnessContrast', [{ brightness: 40, contrast: 30 }, { brightness: -60, contrast: -30 }, { brightness: 150, contrast: 100 }, { brightness: -150, contrast: -50 },
      { brightness: 30, contrast: 50, legacy: true }, { brightness: -150, contrast: 100, legacy: true }]);
    expectEffectParity('levels', {}, { identity: true });
    run('levels', [{ inBlack: 20, gamma: 1.4, inWhite: 230 }, { redInBlack: 30, greenGamma: 0.7, blueOutWhite: 200, outBlack: 10 },
      { inBlack: 254, inWhite: 255 }, { inBlack: 128, inWhite: 128, gamma: 9.99, outBlack: 255, outWhite: 0 }, { gamma: 0.1 }]);
    expectEffectParity('curves', {}, { identity: true });
    run('curves', [{ master: [{ x: 0, y: 0 }, { x: 64, y: 32 }, { x: 192, y: 224 }, { x: 255, y: 255 }] },
      { red: [{ x: 0, y: 20 }, { x: 128, y: 160 }, { x: 255, y: 240 }], blue: [{ x: 30, y: 0 }, { x: 200, y: 255 }] },
      { master: [{ x: 0, y: 255 }, { x: 255, y: 0 }] },
      { green: Array.from({ length: 16 }, (_, i) => ({ x: i * 17, y: i % 2 ? 255 : 0 })) }]);
    expectEffectParity('exposure', {}, { identity: true });
    run('exposure', [{ exposure: 1.2 }, { exposure: -0.8, offset: 0.02, gamma: 1.3 }, { exposure: 20, offset: 0.5, gamma: 9.99 }, { exposure: -20, offset: -0.5, gamma: 0.01 }]);
    expectEffectParity('gamma', {}, { identity: true });
    run('gamma', [{ red: 1.5, blue: 0.8 }, { green: 2.2 }, { red: 0.1, green: 9.99, blue: 0.1 }]);
  });

  it.skipIf(!glAvailable())('shadows and highlights (local)', () => {
    expectEffectParity('shadowsHighlights', { shadowAmount: 0, highlightAmount: 0 }, { identity: true });
    run('shadowsHighlights', [{}, { shadowAmount: 70, shadowTone: 40, shadowRadius: 12, highlightAmount: 50, highlightTone: 60, highlightRadius: 40 },
      { shadowAmount: 100, shadowTone: 100, shadowRadius: 0, highlightAmount: 100, highlightTone: 100, highlightRadius: 500 },
      { shadowAmount: 50, shadowRadius: 3 }]);
    expectEffectParity('shadowsHighlights', { shadowAmount: 60, highlightAmount: 40 }, { via: 'adjustmentLayer' });
  });

  it.skipIf(!glAvailable())('hue, saturation, vibrance, balance, temperature', () => {
    expectEffectParity('hueSaturation', {}, { identity: true });
    run('hueSaturation', [{ hue: 40, saturation: 30, lightness: -10 }, { redsHue: -30, bluesSaturation: -80, greensLightness: 40, yellowsHue: 90 },
      { hue: 180, saturation: 100, lightness: 100 }, { hue: -180, saturation: -100, lightness: -100 },
      { colourise: true, colouriseHue: 30, colouriseSaturation: 40, colouriseLightness: -20 }, { colourise: true, colouriseHue: 360, colouriseSaturation: 100, colouriseLightness: 100 }]);
    expectEffectParity('vibrance', {}, { identity: true });
    run('vibrance', [{ vibrance: 60 }, { vibrance: -40, saturation: 20 }, { vibrance: 100, saturation: 100 }, { vibrance: -100, saturation: -100 }]);
    expectEffectParity('colourBalance', {}, { identity: true });
    run('colourBalance', [{ midtonesCyanRed: 30, shadowsYellowBlue: 40 }, { highlightsMagentaGreen: -50, midtonesYellowBlue: -20, preserveLuminosity: false },
      { shadowsCyanRed: 100, shadowsMagentaGreen: 100, shadowsYellowBlue: 100, midtonesCyanRed: -100, highlightsYellowBlue: -100 }]);
    expectEffectParity('temperatureTint', {}, { identity: true });
    run('temperatureTint', [{ temperature: 30 }, { temperature: -40, tint: 25 }, { temperature: 100, tint: 100 }, { temperature: -100, tint: -100 }]);
  });

  it.skipIf(!glAvailable())('black and white, greyscale, sepia, photo filter, channel mixer', () => {
    run('blackWhite', [{}, { reds: 120, blues: -50, yellows: 0 }, { tint: true, tintStrength: 70 }, { reds: 300, yellows: -200, greens: 300, cyans: -200, blues: 300, magentas: -200 }]);
    run('greyscale', [{}, { method: 'rec709' }, { method: 'average' }, { method: 'desaturate' }]);
    expectEffectParity('sepia', { strength: 0 }, { identity: true });
    run('sepia', [{}, { strength: 40 }]);
    expectEffectParity('photoFilter', { density: 0 }, { identity: true });
    run('photoFilter', [{}, { filter: 'cooling80', density: 60, preserveLuminosity: false }, { filter: 'custom', colour: [40, 200, 90, 255], density: 100 }, { filter: 'underwater', density: 100 }]);
    expectEffectParity('channelMixer', {}, { identity: true });
    run('channelMixer', [{ redRed: 80, redGreen: 30, blueConstant: 10 }, { monochrome: true }, { redBlue: 200, greenRed: -200, blueGreen: 200, redConstant: -200, greenConstant: 200 }]);
  });

  it.skipIf(!glAvailable())('posterise, threshold, solarise', () => {
    run('posterise', [{}, { levels: 2 }, { levels: 7 }, { levels: 255 }]);
    run('threshold', [{}, { level: 1 }, { level: 90 }, { level: 255 }]);
    expectEffectParity('solarise', { threshold: 255 }, { identity: true });
    run('solarise', [{}, { threshold: 0 }, { threshold: 200 }]);
  });

  it.skipIf(!glAvailable())('gradient map and duotone', () => {
    const g = (stops: Array<[number, [number, number, number, number]]>, reverse = false, dither = false): EffectValue =>
      ({ type: 'linear', angle: 90, scale: 1, reverse, dither, stops: stops.map(([pos, color]) => ({ pos, color })) });
    run('gradientMap', [{}, { gradient: g([[0, [20, 0, 80, 255]], [0.5, [230, 60, 40, 255]], [1, [255, 240, 120, 255]]]) },
      { gradient: g([[0, [0, 0, 0, 255]], [0.3, [0, 200, 255, 128]], [1, [255, 255, 255, 0]]], true) },
      { gradient: g([[0, [10, 20, 30, 255]], [1, [240, 230, 200, 255]]], false, true) }]);
    run('duotone', [{}, { shadow: [0, 0, 0, 255], highlight: [255, 0, 0, 255] }, { shadow: [255, 255, 255, 255], highlight: [0, 0, 0, 255] }]);
  });

  it.skipIf(!glAvailable())('selective and replace colour', () => {
    expectEffectParity('selectiveColour', {}, { identity: true });
    run('selectiveColour', [{ redsCyan: -40, redsYellow: 30, neutralsBlack: 10 }, { method: 'absolute', bluesMagenta: 50, whitesBlack: -30, blacksCyan: 20, greensYellow: -60 },
      Object.fromEntries(['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas', 'whites', 'neutrals', 'blacks'].flatMap((t, i) =>
        ['Cyan', 'Magenta', 'Yellow', 'Black'].map((k, j) => [t + k, (i + j) % 2 ? 100 : -100]))) as P]);
    expectEffectParity('replaceColour', {}, { identity: true });
    run('replaceColour', [{ source: [230, 40, 60, 255], fuzziness: 60, hue: 120 }, { source: [40, 180, 220, 255], fuzziness: 200, saturation: -100, lightness: 50 },
      { source: [100, 100, 140, 255], fuzziness: 1, hue: 180, saturation: 100, lightness: -100 }]);
  });

  it.skipIf(!glAvailable())('colour lookup (identity without an asset, trilinear with one)', () => {
    expectEffectParity('colourLookup', {}, { identity: true });
    expectEffectParity('colourLookup', { lut: { asset: 'missing' } }, { identity: true });
    const id = identityLut(17);
    expectEffectParity('colourLookup', { lut: { asset: id.id } }, { identity: true, setup: (doc) => doc.history.push(commands.putAsset(doc, id)) });
    // A strong look: swap red and blue, crush green, on a coarse 5-point grid.
    let text = 'TITLE "swap"\nLUT_3D_SIZE 5\n';
    for (let b = 0; b < 5; b++) for (let g = 0; g < 5; g++) for (let r = 0; r < 5; r++) text += `${b / 4} ${(g / 4) ** 2} ${r / 4}\n`;
    const swap = parseCubeLut(text, 'swap');
    const res = expectEffectParity('colourLookup', { lut: { asset: swap.id } }, { setup: (doc) => doc.history.push(commands.putAsset(doc, swap)) });
    if (!res.skipped && res.cpu) {
      // The opaque red rectangle (230, 40, 60) becomes about (60, 6, 230).
      const i = ((9 + 30) * 200 + (14 + 130)) * 4;
      expect(Math.abs(res.cpu.data[i] - 60)).toBeLessThanOrEqual(2);
      expect(Math.abs(res.cpu.data[i + 2] - 230)).toBeLessThanOrEqual(2);
    }
    expectEffectParity('colourLookup', { lut: { asset: swap.id } }, { via: 'adjustmentLayer', setup: (doc) => doc.history.push(commands.putAsset(doc, swap)) });
  });

  it.skipIf(!glAvailable())('adjustment layers and partial amount', () => {
    expectEffectParity('hueSaturation', { hue: 60, saturation: 20 }, { via: 'adjustmentLayer' });
    expectEffectParity('levels', { inBlack: 30, gamma: 0.8 }, { via: 'adjustmentLayer' });
    expectEffectParity('selectiveColour', { redsCyan: 60 }, { via: 'adjustmentLayer' });
    expectEffectParity('gradientMap', {}, { amount: 0.4 });
    expectEffectParity('blackWhite', { reds: 10 }, { amount: 0.6 });
  });

  it('every adjustment has a valid definition', () => {
    for (const t of ['brightnessContrast', 'levels', 'curves', 'exposure', 'gamma', 'shadowsHighlights', 'hueSaturation', 'vibrance', 'colourBalance',
      'temperatureTint', 'blackWhite', 'greyscale', 'sepia', 'photoFilter', 'channelMixer', 'posterise', 'threshold', 'solarise', 'gradientMap',
      'duotone', 'selectiveColour', 'replaceColour', 'colourLookup']) {
      const e = createEffect(t);
      expect(e.type).toBe(t);
    }
  });
});
