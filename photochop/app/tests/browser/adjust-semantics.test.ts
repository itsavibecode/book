// What each adjustment actually does to known colours (CPU path; parity with GL is covered in
// adjust-parity.test.ts), the fused-stack check, and the histogram of a known image.
import { describe, expect, it } from 'vitest';
import {
  commands, createCompositor, createDocument, createEffect, createRasterNode, histogram, autoParams,
  type DocumentLike, type Effect, type EffectValue, type RGBA,
} from '@/engine';
import { makeImageData } from '@/engine/util';
import { getImpl } from '@/engine/effects/registry';
import { LUT_SIZE, type AdjustImpl, type EffectEnv } from '@/engine/effects/types';
import { compareImages, glAvailable, parityFixture, sharedGl } from './effect-parity';

/** One-row document of the given straight colours. */
function rowDoc(colours: RGBA[]): { doc: DocumentLike; id: string } {
  const doc = createDocument({ name: 'Row', width: colours.length, height: 1, background: null });
  const n = createRasterNode('Row');
  n.tiles.write(makeImageData(colours.length, 1, Uint8ClampedArray.from(colours.flat())), 0, 0);
  doc.root.children.push(n);
  return { doc, id: n.id };
}

/** CPU result colours after one effect. */
function apply(type: string, params: Record<string, EffectValue>, colours: RGBA[]): number[][] {
  const { doc, id } = rowDoc(colours);
  const e = createEffect(type);
  Object.assign(e.params, params);
  doc.history.push(commands.addEffect(doc, id, e));
  const out = createCompositor('cpu').renderNodeWithEffects(doc, id);
  return colours.map((_c, i) => Array.from(out.data.subarray(i * 4, i * 4 + 4)));
}

const near = (a: number[], b: number[], tol = 1) => {
  for (let c = 0; c < b.length; c++) expect(Math.abs(a[c] - b[c]), `${a} vs ${b}`).toBeLessThanOrEqual(tol);
};

describe('adjustments do what they say', () => {
  it('tone', () => {
    near(apply('levels', { inBlack: 50, inWhite: 200 }, [[50, 50, 50, 255]])[0], [0, 0, 0, 255]);
    near(apply('levels', { inBlack: 50, inWhite: 200 }, [[200, 125, 255, 255]])[0], [255, 128, 255, 255]);
    near(apply('levels', { redOutWhite: 128 }, [[255, 255, 255, 255]])[0], [128, 255, 255, 255]);
    near(apply('curves', { master: [{ x: 0, y: 255 }, { x: 255, y: 0 }] }, [[0, 100, 255, 255]])[0], [255, 155, 0, 255]);
    const ex = apply('exposure', { exposure: 1 }, [[118, 0, 255, 255]])[0];
    expect(ex[0]).toBeGreaterThan(155);
    expect(ex[0]).toBeLessThan(168);
    near(apply('gamma', { red: 2 }, [[64, 64, 64, 255]])[0], [128, 64, 64, 255]);
    const bc = apply('brightnessContrast', { brightness: 60, contrast: 40 }, [[0, 128, 255, 255]])[0];
    expect(bc[0]).toBe(0);
    expect(bc[2]).toBe(255);
    expect(bc[1]).toBeGreaterThan(140);
    near(apply('brightnessContrast', { brightness: 100, legacy: true }, [[200, 0, 0, 255]])[0], [255, 100, 100, 255]);
  });

  it('shadows and highlights is local: a dark pixel in a dark area lifts more than one in a bright area', () => {
    const W = 120, doc = createDocument({ name: 'SH', width: W, height: 40, background: null });
    const n = createRasterNode('SH');
    const d = new Uint8ClampedArray(W * 40 * 4);
    for (let y = 0; y < 40; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, dark = x === 30 || x === 90;
      const v = dark ? 40 : x < 60 ? 30 : 220;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
    n.tiles.write(makeImageData(W, 40, d), 0, 0);
    doc.root.children.push(n);
    const e = createEffect('shadowsHighlights');
    Object.assign(e.params, { shadowAmount: 80, shadowRadius: 20 });
    doc.history.push(commands.addEffect(doc, n.id, e));
    const out = createCompositor('cpu').renderNodeWithEffects(doc, n.id).data;
    const inDark = out[(20 * W + 30) * 4], inBright = out[(20 * W + 90) * 4];
    expect(inDark).toBeGreaterThan(60);
    expect(inBright).toBeLessThan(inDark - 15);
    expect(out[(20 * W + 100) * 4]).toBe(220);
  });

  it('colour', () => {
    near(apply('hueSaturation', { hue: 120 }, [[255, 0, 0, 255]])[0], [0, 255, 0, 255]);
    const ranged = apply('hueSaturation', { redsSaturation: -100 }, [[200, 40, 40, 255], [40, 40, 200, 255], [90, 90, 90, 255]]);
    near(ranged[0], [120, 120, 120, 255]);
    near(ranged[1], [40, 40, 200, 255]);
    near(ranged[2], [90, 90, 90, 255]);
    const col = apply('hueSaturation', { colourise: true, colouriseHue: 240, colouriseSaturation: 100 }, [[128, 128, 128, 255]])[0];
    expect(col[2]).toBeGreaterThan(col[0] + 100);
    near(apply('greyscale', {}, [[255, 0, 0, 255]])[0], [77, 77, 77, 255]);
    near(apply('blackWhite', {}, [[255, 0, 0, 255], [255, 255, 0, 255], [120, 120, 120, 255]]).flat(), [102, 102, 102, 255, 153, 153, 153, 255, 120, 120, 120, 255]);
    const vib = apply('vibrance', { vibrance: 100 }, [[140, 120, 110, 255], [250, 20, 20, 255]]);
    expect(vib[0][0] - vib[0][2]).toBeGreaterThan(45);
    near(vib[1], [250, 20, 20, 255], 12);
    const cb = apply('colourBalance', { midtonesCyanRed: 100 }, [[128, 128, 128, 255]])[0];
    expect(cb[0]).toBeGreaterThan(200);
    expect(Math.abs(cb[0] * 0.3 + cb[1] * 0.59 + cb[2] * 0.11 - 128)).toBeLessThan(2);
    const warm = apply('temperatureTint', { temperature: 50 }, [[128, 128, 128, 255]])[0];
    expect(warm[0]).toBeGreaterThan(warm[2] + 20);
    const sep = apply('sepia', {}, [[128, 128, 128, 255]])[0];
    expect(sep[0]).toBeGreaterThan(sep[2] + 20);
    const pf = apply('photoFilter', { density: 50 }, [[200, 200, 200, 255]])[0];
    expect(pf[0]).toBeGreaterThan(pf[2] + 30);
    expect(Math.abs(pf[0] * 0.3 + pf[1] * 0.59 + pf[2] * 0.11 - 200)).toBeLessThan(2);
    near(apply('channelMixer', { redRed: 0, redBlue: 100 }, [[10, 20, 250, 255]])[0], [250, 20, 250, 255]);
    near(apply('channelMixer', { monochrome: true }, [[100, 200, 50, 255]])[0], [130, 130, 130, 255]);
  });

  it('discrete looks', () => {
    near(apply('posterise', { levels: 2 }, [[100, 128, 200, 255]])[0], [0, 255, 255, 255], 0);
    near(apply('threshold', { level: 128 }, [[128, 128, 128, 255], [127, 127, 127, 255]]).flat(), [255, 255, 255, 255, 0, 0, 0, 255], 0);
    near(apply('solarise', {}, [[200, 100, 128, 255]])[0], [55, 100, 128, 255]);
    near(apply('gradientMap', {}, [[255, 0, 0, 255]])[0], [77, 77, 77, 255]);
    near(apply('duotone', { shadow: [0, 0, 0, 255], highlight: [255, 0, 0, 255] }, [[255, 255, 255, 255], [0, 0, 0, 255]]).flat(), [255, 0, 0, 255, 0, 0, 0, 255]);
  });

  it('selective and replace colour', () => {
    const rel = apply('selectiveColour', { redsCyan: 100 }, [[255, 0, 0, 255], [200, 50, 50, 255], [50, 50, 200, 255]]);
    near(rel[0], [255, 0, 0, 255]);
    expect(rel[1][0]).toBeLessThan(200);
    near(rel[2], [50, 50, 200, 255]);
    const abs = apply('selectiveColour', { method: 'absolute', redsCyan: 100 }, [[255, 0, 0, 255]]);
    near(abs[0], [0, 0, 0, 255]);
    const rep = apply('replaceColour', { source: [255, 0, 0, 255], hue: 120 }, [[255, 0, 0, 255], [0, 0, 255, 255]]);
    near(rep[0], [0, 255, 0, 255]);
    near(rep[1], [0, 0, 255, 255]);
  });
});

/** Every effect's own CPU half (or LUT) applied one at a time in float: the reference for fusion. */
function oneAtATime(effects: Effect[], data: Uint8ClampedArray): Float32Array {
  const env: EffectEnv = { docW: 200, docH: 150, assets: new Map(), globalLight: { angle: 120, altitude: 30 } };
  const px = Float32Array.from(data, (v) => v / 255);
  for (const e of effects) {
    const impl = getImpl(e.type) as AdjustImpl;
    const s = impl.prepare(e.params, env);
    const lut = impl.lut?.(s);
    if (lut) {
      for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) {
        const x = px[i + c] * (LUT_SIZE - 1), k = Math.min(Math.floor(x), LUT_SIZE - 2), t = x - k;
        px[i + c] = lut[c * LUT_SIZE + k] + (lut[c * LUT_SIZE + k + 1] - lut[c * LUT_SIZE + k]) * t;
      }
    } else {
      impl.cpu?.(px, px.length / 4, s, { x: 0, y: 0, inputs: {} });
    }
    for (let i = 0; i < px.length; i++) if ((i & 3) !== 3) px[i] = Math.min(1, Math.max(0, px[i]));
  }
  return px;
}

describe('fused stack', () => {
  it.skipIf(!glAvailable())('five adjustments in one stack match applying them one at a time', () => {
    const mk = (type: string, params: Record<string, EffectValue>) => { const e = createEffect(type); Object.assign(e.params, params); return e; };
    const stack = [
      mk('levels', { inBlack: 15, gamma: 1.2, inWhite: 240 }),
      mk('hueSaturation', { hue: 25, saturation: 20 }),
      mk('vibrance', { vibrance: 40 }),
      mk('colourBalance', { midtonesCyanRed: 20, highlightsYellowBlue: -15 }),
      mk('curves', { master: [{ x: 0, y: 0 }, { x: 64, y: 50 }, { x: 190, y: 210 }, { x: 255, y: 255 }] }),
    ];
    const { doc, layerId } = parityFixture();
    const src = createCompositor('cpu').renderNodeWithEffects(doc, layerId);
    doc.history.push(commands.setEffects(doc, layerId, stack));
    const cpu = createCompositor('cpu').renderNodeWithEffects(doc, layerId);
    const gl = sharedGl()!.renderNodeWithEffects(doc, layerId);
    const ref = oneAtATime(stack, src.data);
    let worst = 0, n = 0;
    for (let i = 0; i < src.data.length; i += 4) {
      if (src.data[i + 3] !== 255) continue;
      n++;
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(cpu.data[i + c] - ref[i + c] * 255), Math.abs(gl.data[i + c] - ref[i + c] * 255));
    }
    console.info(`fused stack of five: worst ${worst.toFixed(2)}/255 against one-at-a-time float over ${n} opaque pixels`);
    expect(n).toBeGreaterThan(1000);
    expect(worst).toBeLessThanOrEqual(1);
    const cg = compareImages(cpu, gl, 2);
    expect(cg.ratio).toBeGreaterThanOrEqual(0.995);
    expect(cg.maxDiff).toBeLessThanOrEqual(8);
  });
});

describe('histogram and auto corrections', () => {
  it('counts a known image, weighted by alpha and selection, composite or layer after effects', () => {
    const { doc, id } = rowDoc([[0, 0, 0, 255], [255, 128, 10, 255], [255, 128, 10, 128], [9, 9, 9, 0]]);
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    const h = histogram(cpu, doc);
    // Weights 1 + 1 + 128/255 (the half-transparent pixel counts half); the transparent one not at all.
    expect(h.count).toBe(3);
    expect(h.r[0]).toBe(1);
    expect(h.r[255]).toBe(2);
    expect(h.g[128]).toBe(2);
    expect(h.l[Math.round(0.2126 * 255 + 0.7152 * 128 + 0.0722 * 10)]).toBe(2);
    expect(h.r[9]).toBe(0);
    doc.selection = { mask: { w: 4, h: 1, data: Uint8Array.from([0, 255, 0, 0]) }, bounds: { x: 1, y: 0, w: 1, h: 1 } };
    const hs = histogram(cpu, doc);
    expect(hs.count).toBe(1);
    expect(hs.r[255]).toBe(1);
    doc.selection = null;
    doc.history.push(commands.addEffect(doc, id, createEffect('invert')));
    const hl = histogram(cpu, doc, id);
    expect(hl.r[255]).toBe(1);
    expect(hl.r[0]).toBe(2);
  });

  it('auto levels stretches a narrow picture and leaves a full one alone', () => {
    const narrow: RGBA[] = [];
    for (let i = 0; i < 200; i++) narrow.push([60 + (i % 100), 70 + (i % 90), 50 + (i % 120), 255]);
    const { doc } = rowDoc(narrow);
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    const lv = autoParams(cpu, doc, 'levels');
    expect(lv.length).toBe(1);
    expect(lv[0].type).toBe('levels');
    expect(lv[0].params.redInBlack).toBe(60);
    expect(lv[0].params.redInWhite).toBe(159);
    expect(autoParams(cpu, doc, 'enhance').map((e) => e.type)).toEqual(['levels', 'vibrance', 'curves']);
    const full: RGBA[] = [];
    for (let i = 0; i < 256; i++) full.push([i, i, i, 255]);
    const f = rowDoc(full);
    cpu.composite(f.doc);
    expect(autoParams(cpu, f.doc, 'levels')).toEqual([]);
    expect(autoParams(cpu, f.doc, 'contrast')).toEqual([]);
  });
});
