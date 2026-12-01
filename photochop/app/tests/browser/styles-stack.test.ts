// Semantics of layer styles on real documents, on both paths: every style draws something, the
// fixed drawing order (a hand-computed stack), fill opacity, post-effect alpha, global light and
// resizeImage scaling.
import { describe, expect, it } from 'vitest';
import {
  commands, createCompositor, createDocument, createEffect, createRasterNode, listEffects,
  type DocumentLike, type Effect, type EffectValue, type RasterNode,
} from '@/engine';
import { fillTilesRect } from '@/engine/tiles';
import { compareImages, glAvailable, parityFixture, sharedGl } from './effect-parity';
import { PATTERN_ID, styleSetup } from './styles-fixture';

const gl = glAvailable();
const STYLE_TYPES = ['innerShadow', 'outerGlow', 'innerGlow', 'satin', 'stroke', 'colourOverlay', 'gradientOverlay', 'patternOverlay', 'bevel'];

function fx(type: string, params: Record<string, EffectValue> = {}, amount?: number): Effect {
  const e = createEffect(type);
  Object.assign(e.params, params);
  if (amount !== undefined) e.amount = amount;
  return e;
}

function card(doc: DocumentLike, rgba: [number, number, number, number] = [30, 60, 220, 255]): RasterNode {
  const n = createRasterNode('Card');
  fillTilesRect(n.tiles, { x: 10, y: 10, w: 20, h: 10 }, rgba);
  doc.root.children.push(n);
  return n;
}

function looks(doc: DocumentLike, id: string): Array<{ name: string; img: ImageData }> {
  const out = [{ name: 'CPU', img: createCompositor('cpu').renderNodeWithEffects(doc, id) }];
  const g = sharedGl();
  if (g) out.push({ name: 'GL', img: g.renderNodeWithEffects(doc, id) });
  return out;
}

const pix = (img: ImageData, x: number, y: number) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

describe('layer styles', () => {
  it('registers every style once, with a why on every param and sentence-case labels', () => {
    const defs = listEffects().filter((d) => d.kind === 'style');
    for (const t of [...STYLE_TYPES, 'dropShadow']) expect(defs.filter((d) => d.type === t)).toHaveLength(1);
    for (const d of defs) {
      expect(d.category).toBe('Layer style');
      for (const p of d.params) {
        expect(p.why.length, `${d.type}.${p.key}`).toBeGreaterThan(10);
        expect(p.label[0], `${d.type}.${p.key}`).toBe(p.label[0].toUpperCase());
        expect(p.label.slice(1), `${d.type}.${p.key} label is sentence case`).toBe(p.label.slice(1).toLowerCase());
        expect(`${p.label} ${p.why}`, 'British spelling').not.toMatch(/\bcolor\b|\bcenter\b/i);
      }
      expect(typeof d.describe(createEffect(d.type).params)).toBe('string');
    }
    for (const t of ['innerShadow', 'stroke', 'dropShadow']) expect(defs.find((d) => d.type === t)?.multiple).toBe(true);
  });

  it('every style changes the fixture at its defaults', () => {
    for (const type of STYLE_TYPES) {
      const { doc, layerId } = parityFixture();
      styleSetup(doc, layerId);
      const before = createCompositor('cpu').renderNodeWithEffects(doc, layerId);
      doc.history.push(commands.addEffect(doc, layerId, fx(type, type === 'patternOverlay' ? { pattern: { asset: PATTERN_ID } } : {})));
      for (const { name, img } of looks(doc, layerId)) {
        expect(compareImages(img, before, 2).maxDiff, `${type} ${name} draws something`).toBeGreaterThan(20);
      }
    }
  });

  it('draws in Photoshop\'s fixed order whatever the list order (hand-computed stack)', () => {
    const doc = createDocument({ name: 'Stack', width: 40, height: 40, background: null });
    const layer = card(doc);
    // List order deliberately scrambled: bevel, stroke A, colour overlay, drop shadow, stroke B.
    layer.effects = [
      fx('bevel', { size: 2, technique: 'chiselHard' }),
      fx('stroke', { size: 2, color: [0, 255, 0, 255] }),
      fx('colourOverlay', { color: [255, 0, 0, 255] }),
      fx('dropShadow', { distance: 8, size: 0, mode: 'normal', useGlobalLight: false, angle: 90 }, 1),
      fx('stroke', { size: 4, color: [255, 255, 0, 255] }),
    ];
    for (const { name, img } of looks(doc, layer.id)) {
      // Interior, away from the bevel: the colour overlay replaced the blue (bevel is flat here).
      expect(pix(img, 20, 15), `${name} interior`).toEqual([255, 0, 0, 255]);
      // 1 px outside: both strokes reach it; the instance listed first (A, green, top of the UI
      // list) is drawn over B, as in Photoshop.
      expect(pix(img, 20, 9), `${name} stroke order`).toEqual([0, 255, 0, 255]);
      // 7 px below the bottom edge: beyond both strokes, inside the shadow cast 8 px down.
      expect(pix(img, 20, 26), `${name} shadow under`).toEqual([0, 0, 0, 255]);
      // Top edge inside the layer: the bevel's highlight is drawn over the opaque overlay.
      const top = pix(img, 20, 10);
      expect(top[1], `${name} bevel over overlay`).toBeGreaterThan(60);
      expect(top[0]).toBe(255);
      // Bottom edge inside: the bevel's shadow darkens the red.
      expect(pix(img, 20, 19)[0], `${name} bevel shadow`).toBeLessThan(200);
    }
  });

  it('fill opacity 0 with a stroke shows only the stroke', () => {
    const doc = createDocument({ name: 'Fill0', width: 40, height: 40, background: null });
    const layer = card(doc);
    layer.effects = [fx('stroke', { size: 3, color: [0, 200, 0, 255] })];
    doc.history.push(commands.setProps(doc, layer.id, { fillOpacity: 0 }));
    for (const { name, img } of looks(doc, layer.id)) {
      expect(pix(img, 20, 15)[3], `${name} content hidden`).toBe(0);
      expect(pix(img, 20, 8), `${name} stroke kept`).toEqual([0, 200, 0, 255]);
      expect(pix(img, 20, 5)[3], `${name} nothing beyond the stroke`).toBe(0);
    }
  });

  it('follows the layer\'s alpha after its filters (a stroke on a blurred thin line)', () => {
    const make = (blurred: boolean) => {
      const doc = createDocument({ name: 'Blur', width: 60, height: 40, background: null });
      const n = createRasterNode('Line');
      fillTilesRect(n.tiles, { x: 10, y: 18, w: 40, h: 3 }, [30, 60, 220, 255]);
      doc.root.children.push(n);
      n.effects = [...(blurred ? [fx('gaussianBlur', { radius: 4 })] : []), fx('stroke', { size: 2, color: [255, 0, 255, 255] })];
      return looks(doc, n.id);
    };
    const magenta = (img: ImageData) => {
      let k = 0;
      for (let i = 0; i < img.data.length; i += 4) if (img.data[i] > 200 && img.data[i + 1] < 40 && img.data[i + 2] > 200 && img.data[i + 3] > 200) k++;
      return k;
    };
    // Sharp: a full outline. Blurred: the line's alpha peaks below 50 percent, so the stroke,
    // which follows the post-blur alpha, has no edge to outline.
    for (const { name, img } of make(false)) expect(magenta(img), name).toBeGreaterThan(50);
    for (const { name, img } of make(true)) expect(magenta(img), name).toBe(0);
  });

  it('responds to the document\'s global light', () => {
    const { doc, layerId } = parityFixture();
    const global = fx('bevel', {});
    const local = fx('innerShadow', { useGlobalLight: false, angle: 120, distance: 6 });
    doc.history.push(commands.setEffects(doc, layerId, [global]));
    const c = createCompositor('cpu');
    const before = c.renderNodeWithEffects(doc, layerId);
    doc.history.push(commands.setGlobalLight(doc, { angle: -60, altitude: 30 }));
    const after = c.renderNodeWithEffects(doc, layerId);
    expect(compareImages(before, after, 2).maxDiff).toBeGreaterThan(30);
    doc.history.push(commands.setEffects(doc, layerId, [local]));
    const l1 = c.renderNodeWithEffects(doc, layerId);
    doc.history.push(commands.setGlobalLight(doc, { angle: 120, altitude: 30 }));
    expect(compareImages(l1, c.renderNodeWithEffects(doc, layerId), 0).maxDiff).toBe(0);
  });

  it('resizeImage scales style lengths and leaves angles, percentages and colours alone', () => {
    const doc = createDocument({ name: 'Resize', width: 80, height: 60, background: null });
    const layer = card(doc);
    layer.effects = [
      fx('stroke', { size: 8 }), fx('innerShadow', { distance: 10, size: 6, choke: 40 }),
      fx('bevel', { size: 12, soften: 4, depth: 300, altitude: 40 }), fx('satin', { distance: 20, size: 10, angle: 33 }),
      fx('outerGlow', { size: 14, spread: 30, range: 60 }), fx('innerGlow', { size: 9 }),
      fx('patternOverlay', { scale: 200, angle: 15 }),
    ];
    doc.history.push(commands.resizeImage(doc, 40, 30, 'bilinear'));
    const p = (i: number) => (doc.getNode(layer.id) as RasterNode).effects[i].params;
    expect(p(0).size).toBe(4);
    expect([p(1).distance, p(1).size, p(1).choke]).toEqual([5, 3, 40]);
    expect([p(2).size, p(2).soften, p(2).depth, p(2).altitude]).toEqual([6, 2, 300, 40]);
    expect([p(3).distance, p(3).size, p(3).angle]).toEqual([10, 5, 33]);
    expect([p(4).size, p(4).spread, p(4).range]).toEqual([7, 30, 60]);
    expect(p(5).size).toBe(4.5);
    expect([p(6).scale, p(6).angle]).toEqual([100, 15]);
  });

  it.skipIf(!gl)('a whole stack agrees between CPU and GL on the fixture', () => {
    const { doc, layerId } = parityFixture();
    styleSetup(doc, layerId);
    doc.history.push(commands.setEffects(doc, layerId, [
      fx('dropShadow', { size: 8, distance: 6 }), fx('outerGlow', { size: 10 }), fx('patternOverlay', { pattern: { asset: PATTERN_ID }, mode: 'overlay' }),
      fx('gradientOverlay', { mode: 'softLight' }), fx('satin'), fx('innerGlow'), fx('innerShadow'),
      fx('stroke', { size: 2 }), fx('stroke', { size: 5, position: 'centre', color: [0, 0, 0, 255] }), fx('bevel', { size: 6 }),
    ]));
    doc.history.push(commands.setProps(doc, layerId, { fillOpacity: 0.4 }));
    const [cpu, glImg] = looks(doc, layerId);
    const r = compareImages(cpu.img, glImg.img, 2);
    console.info(`full style stack: max diff ${r.maxDiff}/255, ${(r.ratio * 100).toFixed(3)}% within 2/255`);
    expect(r.ratio).toBeGreaterThanOrEqual(0.995);
    expect(r.maxDiff).toBeLessThanOrEqual(8);
  });
});

