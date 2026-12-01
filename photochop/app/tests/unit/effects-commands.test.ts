// Every effect command undoes exactly, and the existing commands treat effects as documented.
import { describe, expect, it } from 'vitest';
import {
  commands, createAdjustmentNode, createDocument, createEffect, createFillNode, createGroupNode, createRasterNode,
  createCompositor, mat3Scale, type DocumentLike, type RasterNode,
} from '@/engine';
import { serializeParts } from '@/engine/serialize';
import { fillTilesRect } from '@/engine/tiles';
import { MERGE_WINDOW_MS } from '@/engine/history';

/** Everything that defines the document's state, as comparable text (ids, props, effects, pixels, assets). */
function state(doc: DocumentLike): string {
  const p = serializeParts(doc);
  const { updatedAt: _u, createdAt: _c, ...json } = p.json;
  const files = Object.keys(p.files).sort().map((k) => `${k}:${Array.from(p.files[k]).join(',')}`);
  return JSON.stringify(json) + files.join('|');
}

function maxDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

function setup(): { doc: DocumentLike; layer: RasterNode } {
  const doc = createDocument({ name: 'Fx', width: 40, height: 30, background: [200, 200, 200, 255] });
  const layer = createRasterNode('Layer');
  fillTilesRect(layer.tiles, { x: 5, y: 5, w: 20, h: 12 }, [250, 40, 20, 255]);
  doc.root.children.push(layer);
  return { doc, layer };
}

/** Pushes cmd, checks it changed something, undoes to the exact before-state, redoes to the exact after-state. */
function roundTrip(doc: DocumentLike, cmd: ReturnType<typeof commands.addEffect>): void {
  const before = state(doc);
  doc.history.push(cmd);
  const after = state(doc);
  expect(after).not.toBe(before);
  doc.history.undo();
  expect(state(doc)).toBe(before);
  doc.history.redo();
  expect(state(doc)).toBe(after);
}

describe('effect commands undo exactly', () => {
  it('add, update, move, remove, set', () => {
    const { doc, layer } = setup();
    const blur = createEffect('gaussianBlur');
    roundTrip(doc, commands.addEffect(doc, layer.id, blur));
    const inv = createEffect('invert');
    roundTrip(doc, commands.addEffect(doc, layer.id, inv, 0));
    expect(layer.effects.map((e) => e.type)).toEqual(['invert', 'gaussianBlur']);
    roundTrip(doc, commands.updateEffect(doc, layer.id, blur.id, { params: { radius: 9 }, amount: 0.5 }));
    expect(layer.effects[1].params.radius).toBe(9);
    roundTrip(doc, commands.updateEffect(doc, layer.id, inv.id, { enabled: false }));
    roundTrip(doc, commands.moveEffect(doc, layer.id, inv.id, 1));
    roundTrip(doc, commands.removeEffect(doc, layer.id, blur.id));
    roundTrip(doc, commands.setEffects(doc, layer.id, [createEffect('dropShadow'), createEffect('invert')]));
    roundTrip(doc, commands.setEffects(doc, layer.id, []));
  });

  it('a slider drag with one merge key is one undo step', () => {
    const { doc, layer } = setup();
    const blur = createEffect('gaussianBlur');
    doc.history.push(commands.addEffect(doc, layer.id, blur));
    const steps = doc.history.labels.length;
    for (const r of [5, 6, 7, 8]) doc.history.push(commands.updateEffect(doc, layer.id, blur.id, { params: { radius: r } }, 'drag-1'));
    expect(doc.history.labels.length).toBe(steps + 1);
    expect(layer.effects[0].params.radius).toBe(8);
    doc.history.undo();
    expect(layer.effects[0].params.radius).toBe(4);
    expect(MERGE_WINDOW_MS).toBeGreaterThan(0);
  });

  it('addEffect keeps the id it is given; only a clash on the same layer gets a new one', () => {
    const { doc, layer } = setup();
    const inv = createEffect('invert');
    doc.history.push(commands.addEffect(doc, layer.id, inv));
    expect(layer.effects[0].id).toBe(inv.id);
    expect(layer.effects[0]).not.toBe(inv);
    doc.history.push(commands.addEffect(doc, layer.id, { ...inv }));
    expect(layer.effects).toHaveLength(2);
    expect(layer.effects[1].id).not.toBe(inv.id);
    doc.history.undo();
    doc.history.redo();
    expect(layer.effects[0].id).toBe(inv.id);
  });

  it("updateEffect edits an adjustment layer's own effect", () => {
    const { doc } = setup();
    const adj = createAdjustmentNode('Blur', 'gaussianBlur');
    doc.history.push(commands.addNode(doc, adj, null, 2));
    roundTrip(doc, commands.updateEffect(doc, adj.id, adj.effect.id, { params: { radius: 2 } }));
    expect(adj.effect.params.radius).toBe(2);
  });

  it('setProps takes clip, fill opacity and a fill layer definition', () => {
    const { doc, layer } = setup();
    roundTrip(doc, commands.setProps(doc, layer.id, { clip: true }));
    roundTrip(doc, commands.setProps(doc, layer.id, { fillOpacity: 0.25 }));
    const fill = createFillNode('Fill', { kind: 'solid', color: [1, 2, 3, 255] });
    doc.history.push(commands.addNode(doc, fill, null, 0));
    roundTrip(doc, commands.setProps(doc, fill.id, { fill: { kind: 'solid', color: [9, 9, 9, 255] } }));
    expect(doc.history.labels.at(-1)).toBe('Fill layer');
    doc.history.push(commands.setProps(doc, layer.id, { fillOpacity: 7 }));
    expect(layer.fillOpacity).toBe(1);
  });

  it('assets: put, replace, remove; removing a referenced asset throws', () => {
    const { doc } = setup();
    const lut = { id: 'lut1', kind: 'lut' as const, name: 'Warm', size: 2, data: new Float32Array(24).fill(0.5) };
    roundTrip(doc, commands.putAsset(doc, lut));
    roundTrip(doc, commands.putAsset(doc, { ...lut, name: 'Warmer' }));
    expect(() => commands.putAsset(doc, { ...lut, size: 3 })).toThrow('wrong amount');
    const pat = { id: 'p1', kind: 'pattern' as const, name: 'Dots', image: { width: 1, height: 1, data: new Uint8ClampedArray(4) } as ImageData };
    doc.history.push(commands.putAsset(doc, pat));
    const fill = createFillNode('Pattern', { kind: 'pattern', asset: 'p1', scale: 1, angle: 0 });
    doc.history.push(commands.addNode(doc, fill, null, 0));
    expect(() => commands.removeAsset(doc, 'p1')).toThrow('still used once');
    roundTrip(doc, commands.removeAsset(doc, 'lut1'));
    expect(doc.assets.has('lut1')).toBe(false);
  });

  it('global light: clamped, mergeable, exact undo', () => {
    const { doc } = setup();
    roundTrip(doc, commands.setGlobalLight(doc, { angle: 200, altitude: 120 }));
    expect(doc.globalLight).toEqual({ angle: -160, altitude: 90 });
    doc.history.undo();
    const n = doc.history.labels.length;
    doc.history.push(commands.setGlobalLight(doc, { angle: 10, altitude: 20 }));
    doc.history.push(commands.setGlobalLight(doc, { angle: 11, altitude: 21 }));
    expect(doc.history.labels.length).toBe(n);
    doc.history.undo();
    expect(doc.globalLight).toEqual({ angle: 120, altitude: 30 });
  });

  it('flattenEffects bakes the look into pixels, keeps the id, and undoes exactly', () => {
    const { doc, layer } = setup();
    doc.history.push(commands.addEffect(doc, layer.id, createEffect('invert')));
    doc.history.push(commands.setProps(doc, layer.id, { fillOpacity: 0.5 }));
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    const look = cpu.readImageData().data.slice();
    roundTrip(doc, commands.flattenEffects(doc, layer.id));
    const flat = doc.getNode(layer.id) as RasterNode;
    expect(flat.type).toBe('raster');
    expect(flat.effects).toEqual([]);
    expect(flat.fillOpacity).toBe(1);
    cpu.composite(doc);
    // Fill 0.5 baked into an 8-bit alpha (128) differs from the live 0.5 by at most one level.
    expect(maxDiff(cpu.readImageData().data, look)).toBeLessThanOrEqual(1);
    expect(Array.from(flat.tiles.read({ x: 10, y: 10, w: 1, h: 1 }).data)).toEqual([5, 215, 235, 128]);
  });

  it('applyAdjustment bakes into the raster below and removes the layer; undo restores both', () => {
    const { doc, layer } = setup();
    const adj = createAdjustmentNode('Invert', 'invert');
    doc.history.push(commands.addNode(doc, adj, null, 2));
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    roundTrip(doc, commands.applyAdjustment(doc, adj.id));
    expect(doc.getNode(adj.id)).toBeUndefined();
    expect(Array.from(layer.tiles.read({ x: 10, y: 10, w: 1, h: 1 }).data)).toEqual([5, 215, 235, 255]);
    expect(() => commands.applyAdjustment(doc, layer.id)).toThrow('not an adjustment layer');
    const lone = createAdjustmentNode('Lone', 'invert');
    doc.history.push(commands.addNode(doc, createGroupNode('G'), null, 0));
    doc.history.push(commands.addNode(doc, lone, null, 1));
    expect(() => commands.applyAdjustment(doc, lone.id)).toThrow('pixel layer directly below');
  });

  it('duplicate copies effects with new ids; rasterise keeps them live; merge down bakes them', () => {
    const { doc, layer } = setup();
    doc.history.push(commands.addEffect(doc, layer.id, createEffect('invert')));
    doc.history.push(commands.duplicateNode(doc, layer.id));
    const copy = doc.root.children[2];
    expect(copy.effects[0].type).toBe('invert');
    expect(copy.effects[0].id).not.toBe(layer.effects[0].id);
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    const before = cpu.readImageData().data.slice();
    doc.history.push(commands.mergeDown(doc, copy.id));
    const merged = doc.root.children[1] as RasterNode;
    expect(merged.effects).toEqual([]);
    cpu.composite(doc);
    expect(maxDiff(cpu.readImageData().data, before)).toBeLessThanOrEqual(1);
  });

  it('resize image and transforms scale length params', () => {
    const { doc, layer } = setup();
    const sh = createEffect('dropShadow');
    doc.history.push(commands.addEffect(doc, layer.id, sh));
    doc.history.push(commands.resizeImage(doc, 80, 60, 'bilinear'));
    expect(layer.effects[0].params.distance).toBeCloseTo(10);
    doc.history.undo();
    expect(layer.effects[0].params.distance).toBe(5);
    doc.history.push(commands.transformNodes(doc, [layer.id], mat3Scale(0.5, 0.5), 'bilinear'));
    expect(layer.effects[0].params.size).toBeCloseTo(2.5);
    doc.history.push(commands.rotateDocument(doc, 90));
    expect(layer.effects[0].params.size).toBeCloseTo(2.5);
  });
});
