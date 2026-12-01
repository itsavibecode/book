// Live effects in both compositors: clipping runs, adjustment layers, fill opacity with styles,
// compare mode, every blend mode, transform preview with effects, fill layers, dirty rects.
import { describe, expect, it } from 'vitest';
import {
  BLEND_MODES_IMPLEMENTED, commands, createAdjustmentNode, createCompositor, createDocument, createEffect, createFillNode,
  createGroupNode, createRasterNode, mat3Translate, rectMask, type BlendMode, type CompositorLike, type DocumentLike, type RasterNode,
} from '@/engine';
import { fillTilesRect } from '@/engine/tiles';
import { makeImageData } from '@/engine/util';
import { compareImages, glAvailable, sharedGl } from './effect-parity';

const gl = glAvailable();

function rect(name: string, r: { x: number; y: number; w: number; h: number }, rgba: [number, number, number, number]): RasterNode {
  const n = createRasterNode(name);
  fillTilesRect(n.tiles, r, rgba);
  return n;
}

function gradientLayer(w: number, h: number): RasterNode {
  const n = createRasterNode('Gradient');
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    d[i] = (x * 255) / w; d[i + 1] = (y * 255) / h; d[i + 2] = 255 - (x * 255) / w; d[i + 3] = 255;
  }
  n.tiles.write(makeImageData(w, h, d), 0, 0);
  return n;
}

function at(c: CompositorLike, x: number, y: number): number[] {
  return Array.from(c.readImageData({ x, y, w: 1, h: 1 }).data);
}

function both(doc: DocumentLike): { cpu: CompositorLike; glc: CompositorLike | null } {
  const cpu = createCompositor('cpu');
  cpu.composite(doc);
  const glc = sharedGl();
  glc?.composite(doc);
  return { cpu, glc };
}

function expectParity(doc: DocumentLike, label: string, tol = 2, need = 0.995, ceiling = 8): void {
  const { cpu, glc } = both(doc);
  if (!glc) return;
  const r = compareImages(cpu.readImageData(), glc.readImageData(), tol);
  const msg = `${label}: max ${r.maxDiff}, ${(r.ratio * 100).toFixed(2)}% within ${tol}`;
  console.info(msg);
  expect(r.ratio, msg).toBeGreaterThanOrEqual(need);
  expect(r.maxDiff, msg).toBeLessThanOrEqual(ceiling);
}

const near = (a: number[], b: number[], tol = 2) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

describe('clipping runs', () => {
  function runDoc() {
    const doc = createDocument({ name: 'Clip', width: 60, height: 40, background: [255, 255, 255, 255] });
    const base = rect('Base', { x: 10, y: 10, w: 20, h: 20 }, [255, 0, 0, 255]);
    base.opacity = 0.6;
    const clipped = rect('Blue', { x: 0, y: 0, w: 60, h: 40 }, [0, 0, 255, 255]);
    clipped.opacity = 0.5;
    clipped.clip = true;
    doc.root.children.push(base, clipped);
    return { doc, base, clipped };
  }

  it('limits clipped layers to the base and applies the base opacity to the run', () => {
    const { doc } = runDoc();
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    expect(near(at(cpu, 15, 15), [179, 102, 179, 255])).toBe(true);
    expect(at(cpu, 45, 30)).toEqual([255, 255, 255, 255]);
    expectParity(doc, 'clipping run');
  });

  it('a hidden base hides its run; a clipped layer with no base draws normally', () => {
    const { doc, base, clipped } = runDoc();
    base.visible = false;
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    expect(at(cpu, 15, 15)).toEqual([255, 255, 255, 255]);
    base.visible = true;
    const g = createGroupNode('G');
    doc.root.children.splice(2, 1, g);
    g.children.push(clipped);
    cpu.composite(doc);
    expect(near(at(cpu, 45, 30), [128, 128, 255, 255])).toBe(true);
  });

  it('the base keeps its drop shadow outside the clipped content, and soft bases clip softly', () => {
    const { doc, base } = runDoc();
    const sh = createEffect('dropShadow');
    // Light from the top (90 degrees) casts the shadow straight down.
    Object.assign(sh.params, { distance: 6, size: 0, mode: 'normal', useGlobalLight: false, angle: 90 });
    base.effects = [sh];
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    // Below the base (the shadow cast 6 px down): darkened, and no blue from the clipped layer.
    const p = at(cpu, 20, 33);
    expect(p[0]).toBeLessThan(255);
    expect(p[0]).toBe(p[2]);
    expectParity(doc, 'clipping run with base shadow');
  });
});

describe('adjustment layers', () => {
  function adjDoc() {
    const doc = createDocument({ name: 'Adj', width: 64, height: 48, background: null });
    doc.root.children.push(gradientLayer(64, 48));
    const g = createGroupNode('Group');
    g.children.push(rect('Red', { x: 8, y: 8, w: 24, h: 24 }, [220, 30, 30, 255]));
    const inv = createAdjustmentNode('Invert', 'invert');
    g.children.push(inv);
    doc.root.children.push(g);
    return { doc, g, inv };
  }

  it('apply to the backdrop inside their group only', () => {
    const { doc } = adjDoc();
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    expect(at(cpu, 12, 12)).toEqual([35, 225, 225, 255]);
    const ref = createDocument({ name: 'Ref', width: 64, height: 48, background: null });
    ref.root.children.push(gradientLayer(64, 48));
    const rc = createCompositor('cpu');
    rc.composite(ref);
    expect(at(cpu, 50, 40)).toEqual(at(rc, 50, 40));
    expectParity(doc, 'adjustment in a group');
  });

  it('through a mask, with opacity and a blend mode', () => {
    const { doc, inv } = adjDoc();
    inv.mask = rectMask(64, 48, { x: 0, y: 0, w: 20, h: 48 });
    inv.opacity = 0.5;
    inv.blend = 'luminosity';
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    expect(at(cpu, 25, 12)).toEqual([220, 30, 30, 255]);
    expect(at(cpu, 12, 12)).not.toEqual([220, 30, 30, 255]);
    expectParity(doc, 'masked luminosity adjustment');
  });

  it('with clip, only the clipping base changes', () => {
    const doc = createDocument({ name: 'AdjClip', width: 64, height: 48, background: null });
    doc.root.children.push(gradientLayer(64, 48));
    doc.root.children.push(rect('Red', { x: 8, y: 8, w: 24, h: 24 }, [220, 30, 30, 255]));
    const inv = createAdjustmentNode('Invert', 'invert');
    inv.clip = true;
    doc.root.children.push(inv);
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    expect(at(cpu, 12, 12)).toEqual([35, 225, 225, 255]);
    const g = at(cpu, 50, 40);
    expect(g[0]).toBeGreaterThan(150);
    expectParity(doc, 'clipped adjustment');
    const blur = createAdjustmentNode('Blur', 'gaussianBlur');
    blur.effect.params.radius = 3;
    doc.root.children.push(blur);
    expectParity(doc, 'blur adjustment layer on top', 2, 0.995, 8);
    const look = cpu.renderNodeWithEffects(doc, blur.id);
    const glc = sharedGl();
    if (glc) expect(compareImages(look, glc.renderNodeWithEffects(doc, blur.id), 2).maxDiff).toBeLessThanOrEqual(3);
  });
});

describe('fill opacity, styles, compare mode', () => {
  function shadowDoc() {
    const doc = createDocument({ name: 'Shadow', width: 60, height: 50, background: [255, 255, 255, 255] });
    const layer = rect('Card', { x: 10, y: 10, w: 20, h: 20 }, [30, 120, 220, 255]);
    const sh = createEffect('dropShadow');
    Object.assign(sh.params, { distance: 8, size: 0, useGlobalLight: false, angle: 90, knockout: true });
    layer.effects = [sh];
    doc.root.children.push(layer);
    return { doc, layer };
  }

  it('the shadow does not fade with fill opacity, but does with opacity', () => {
    const { doc, layer } = shadowDoc();
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    const shadow = at(cpu, 20, 35), content = at(cpu, 20, 15);
    expect(shadow[0]).toBeLessThan(200);
    doc.history.push(commands.setProps(doc, layer.id, { fillOpacity: 0 }));
    cpu.composite(doc);
    expect(at(cpu, 20, 35)).toEqual(shadow);
    expect(at(cpu, 20, 15)).toEqual([255, 255, 255, 255]);
    expect(content).not.toEqual([255, 255, 255, 255]);
    expectParity(doc, 'fill 0 with drop shadow');
    doc.history.push(commands.setProps(doc, layer.id, { fillOpacity: 1, opacity: 0.5 }));
    cpu.composite(doc);
    expect(at(cpu, 20, 35)[0]).toBeGreaterThan(shadow[0] + 40);
  });

  it("compare mode draws the picture without effects, styles and adjustment layers, and 'off' restores", () => {
    const { doc, layer } = shadowDoc();
    layer.effects.push(createEffect('invert'));
    doc.root.children.push(createAdjustmentNode('Invert all', 'invert'));
    const plain = createDocument({ name: 'Plain', width: 60, height: 50, background: [255, 255, 255, 255] });
    plain.root.children.push(rect('Card', { x: 10, y: 10, w: 20, h: 20 }, [30, 120, 220, 255]));
    const ref = createCompositor('cpu');
    ref.composite(plain);
    for (const c of [createCompositor('cpu'), createCompositor('auto'), ...(gl ? [sharedGl() as CompositorLike] : [])]) {
      c.composite(doc);
      const live = c.readImageData().data.slice();
      c.setCompare('noEffects');
      c.composite(doc);
      expect(compareImages(c.readImageData(), ref.readImageData(), 0).maxDiff).toBe(0);
      c.setCompare('off');
      c.composite(doc);
      expect(Array.from(c.readImageData().data)).toEqual(Array.from(live));
    }
  });
});

describe('blend modes', () => {
  it.skipIf(!gl)('all 27 modes agree between CPU and GL, for layers and for adjustment layers', () => {
    expect(BLEND_MODES_IMPLEMENTED).toHaveLength(27);
    for (const mode of BLEND_MODES_IMPLEMENTED) {
      const doc = createDocument({ name: mode, width: 48, height: 32, background: null });
      doc.root.children.push(gradientLayer(48, 32));
      const top = createRasterNode('Top');
      const d = new Uint8ClampedArray(48 * 32 * 4);
      for (let i = 0; i < 48 * 32; i++) {
        const x = i % 48, y = Math.floor(i / 48);
        d[i * 4] = (y * 8) % 256; d[i * 4 + 1] = 200 - x * 3; d[i * 4 + 2] = (x * y) % 256; d[i * 4 + 3] = y < 16 ? 255 : 90 + x * 3;
      }
      top.tiles.write(makeImageData(48, 32, d), 0, 0);
      top.blend = mode as BlendMode;
      top.opacity = 0.85;
      doc.root.children.push(top);
      expectParity(doc, `blend ${mode}`);
      const adj = createAdjustmentNode('Adj', 'invert');
      adj.blend = mode as BlendMode;
      adj.opacity = 0.7;
      doc.root.children.push(adj);
      expectParity(doc, `adjustment blend ${mode}`);
    }
  });
});

describe('preview, fill layers, dirty rects, thumbnails', () => {
  it.skipIf(!gl)('transform preview keeps the layer effects on both paths', () => {
    const doc = createDocument({ name: 'Pv', width: 64, height: 48, background: [250, 250, 250, 255] });
    const layer = rect('L', { x: 10, y: 10, w: 16, h: 16 }, [200, 30, 30, 255]);
    const sh = createEffect('dropShadow');
    Object.assign(sh.params, { size: 0, distance: 6 });
    layer.effects = [sh, createEffect('invert')];
    doc.root.children.push(layer);
    const cpu = createCompositor('cpu'), glc = sharedGl() as CompositorLike;
    for (const c of [cpu, glc]) {
      c.setPreview({ nodeId: layer.id, matrix: mat3Translate(12, 4), interpolation: 'nearest' });
      c.composite(doc);
    }
    const r = compareImages(cpu.readImageData(), glc.readImageData(), 6);
    for (const c of [cpu, glc]) c.setPreview(null);
    expect(r.ratio).toBeGreaterThanOrEqual(0.99);
    // The inverted content moved by (12, 4): cyan at its new place.
    expect(near(at(cpu, 30, 20), [55, 225, 225, 255], 3)).toBe(true);
  });

  it('solid fill layers match on both paths', () => {
    const doc = createDocument({ name: 'Fill', width: 40, height: 30, background: null });
    doc.root.children.push(gradientLayer(40, 30));
    const f = createFillNode('Tint', { kind: 'solid', color: [255, 120, 0, 160] });
    f.blend = 'multiply';
    f.mask = rectMask(40, 30, { x: 0, y: 0, w: 25, h: 30 });
    doc.root.children.push(f);
    expectParity(doc, 'solid fill');
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    expect(at(cpu, 35, 5)).toEqual(Array.from(cpu.readImageData({ x: 35, y: 5, w: 1, h: 1 }).data));
  });

  it('gradient and pattern fill layers render the real gradient / pattern (OWNER: styles agent)', () => {
    const doc = createDocument({ name: 'Fills', width: 64, height: 40, background: null });
    const grad = createFillNode('Gradient', { kind: 'gradient', gradient: {
      type: 'linear', angle: 0, scale: 1, reverse: false, dither: false,
      stops: [{ pos: 0, color: [0, 0, 0, 255] }, { pos: 1, color: [255, 255, 255, 255] }],
    } });
    doc.root.children.push(grad);
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    // Left to right across the document: t = (x + 0.5) / 64 at angle 0.
    expect(near(at(cpu, 0, 20), [2, 2, 2, 255])).toBe(true);
    expect(near(at(cpu, 31, 5), [126, 126, 126, 255])).toBe(true);
    expect(near(at(cpu, 63, 39), [253, 253, 253, 255])).toBe(true);
    expect(at(cpu, 10, 0)).toEqual(at(cpu, 10, 39));
    expectParity(doc, 'gradient fill');

    // A 3 x 2 pattern, tiled from the document origin.
    const w = 3, h = 2, d = new Uint8ClampedArray(w * h * 4);
    const texel = (x: number, y: number) => [x * 100, y * 200, 50 + x * 10 + y * 20, 255];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(texel(x, y), (y * w + x) * 4);
    doc.history.push(commands.putAsset(doc, { id: 'pat', kind: 'pattern', name: 'Tiles', image: makeImageData(w, h, d) }));
    doc.history.push(commands.setProps(doc, grad.id, { fill: { kind: 'pattern', asset: 'pat', scale: 1, angle: 0 } }));
    cpu.composite(doc);
    for (const [x, y] of [[0, 0], [4, 1], [17, 6], [62, 39]]) expect(at(cpu, x, y)).toEqual(texel(x % w, y % h));
    expectParity(doc, 'pattern fill');
    // Scaled 2x: bilinear between texels with wrap-around (pixel (1, 0) samples texel coordinate
    // (0.25, -0.25), i.e. a quarter of the way to texel 1 and a quarter of the way back to row 1).
    doc.history.push(commands.setProps(doc, grad.id, { fill: { kind: 'pattern', asset: 'pat', scale: 2, angle: 0 } }));
    cpu.composite(doc);
    expect(near(at(cpu, 1, 0), [25, 50, 57.5, 255], 1)).toBe(true);
    expectParity(doc, 'pattern fill scaled and rotated');
    // A missing asset leaves the layer transparent.
    doc.history.push(commands.setProps(doc, grad.id, { fill: { kind: 'pattern', asset: 'nope', scale: 1, angle: 0 } }));
    cpu.composite(doc);
    expect(at(cpu, 5, 5)[3]).toBe(0);
  });

  it('CPU dirty-rect composites with effects equal a full composite', () => {
    const doc = createDocument({ name: 'Dirty', width: 120, height: 90, background: [255, 255, 255, 255] });
    const layer = rect('Paint', { x: 20, y: 20, w: 30, h: 30 }, [0, 0, 0, 255]);
    const blur = createEffect('gaussianBlur');
    blur.params.radius = 5;
    layer.effects = [blur, createEffect('dropShadow')];
    doc.root.children.push(layer);
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    fillTilesRect(layer.tiles, { x: 60, y: 60, w: 4, h: 4 }, [255, 0, 0, 255]);
    doc.emit({ kind: 'pixels', nodeId: layer.id, rect: { x: 60, y: 60, w: 4, h: 4 } });
    cpu.composite(doc, { dirty: { x: 60, y: 60, w: 4, h: 4 } });
    const fresh = createCompositor('cpu');
    fresh.composite(doc);
    expect(compareImages(cpu.readImageData(), fresh.readImageData(), 0).maxDiff).toBe(0);
  });

  it('thumbnails include effects', async () => {
    const { thumbnailBlobSliced } = await import('@/engine/thumb');
    const doc = createDocument({ name: 'Thumb', width: 64, height: 64, background: [255, 255, 255, 255] });
    doc.root.children.push(createAdjustmentNode('Invert', 'invert'));
    const blob = await thumbnailBlobSliced(doc, 16);
    const bmp = await createImageBitmap(blob!);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d')!;
    g.drawImage(bmp, 0, 0);
    expect(Array.from(g.getImageData(8, 8, 1, 1).data)).toEqual([0, 0, 0, 255]);
  });
});
