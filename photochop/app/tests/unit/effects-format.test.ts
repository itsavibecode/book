// Format 3: effects, clip, fill opacity, adjustment and fill nodes, assets and the global light
// survive a round trip; unknown effects pass through unchanged; format 2 files still load.
import { describe, expect, it } from 'vitest';
import {
  commands, createAdjustmentNode, createDocument, createEffect, createFillNode, createRasterNode, type DocumentLike,
} from '@/engine';
import { deserializeParts, serializeParts, snapshotParts } from '@/engine/serialize';
import { decodeFloatAsset, encodeFloatAsset } from '@/engine/serialize-fx';
import { validateEffect } from '@/engine/effects/registry';
import { encodePng } from '@/engine/png';
import { lossList } from '@/io/loss';
import type { SerializedDocumentJson } from '@/engine/contract';
import type { AdjustmentNode, FillNode, RasterNode } from '@/engine/types';

function richDoc(): DocumentLike {
  const doc = createDocument({ name: 'Rich', width: 32, height: 24, background: [10, 20, 30, 255] });
  const layer = createRasterNode('Layer');
  layer.clip = true;
  layer.fillOpacity = 0.4;
  const blur = createEffect('gaussianBlur');
  blur.params.radius = 3.5;
  blur.amount = 0.8;
  const future = validateEffect({ id: 'f1', type: 'quantumBlur', enabled: true, amount: 1, params: { q: [1, 2, { z: 3 }] }, extra: { keep: true } })!;
  layer.effects = [blur, future, createEffect('dropShadow')];
  doc.root.children.push(layer);
  const adj = createAdjustmentNode('Invert', 'invert');
  adj.opacity = 0.5;
  doc.root.children.push(adj);
  doc.root.children.push(createFillNode('Solid', { kind: 'solid', color: [1, 2, 3, 200] }));
  doc.root.children.push(createFillNode('Pattern', { kind: 'pattern', asset: 'pat', scale: 2, angle: 15 }));
  doc.history.push(commands.putAsset(doc, { id: 'lut', kind: 'lut', name: 'Cube', size: 2, data: new Float32Array(Array.from({ length: 24 }, (_, i) => i / 23)) }));
  doc.history.push(commands.putAsset(doc, { id: 'fld', kind: 'field', name: 'Liquify', w: 3, h: 2, data: new Float32Array([0.5, -1, 2, 3.25, 0, 0, 1e-3, 7, 8, 9, -10, 11]) }));
  const img = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 128]) } as unknown as ImageData;
  doc.history.push(commands.putAsset(doc, { id: 'pat', kind: 'pattern', name: 'Pat', image: img }));
  doc.history.push(commands.setGlobalLight(doc, { angle: 45, altitude: 60 }));
  return doc;
}

describe('format 3', () => {
  it('round-trips effects, node kinds, clip, fill opacity, assets, global light and unknown effects', async () => {
    const doc = richDoc();
    const parts = serializeParts(doc);
    expect(parts.json.format).toBe(3);
    expect(parts.keys).toEqual(expect.arrayContaining(['asset/lut', 'asset/fld', 'asset/pat']));
    const back = await deserializeParts(JSON.parse(JSON.stringify(parts.json)), parts.files);
    const [, layer, adj, solid, pat] = back.root.children as [RasterNode, RasterNode, AdjustmentNode, FillNode, FillNode];
    const src = doc.root.children[1] as RasterNode;
    expect(layer.clip).toBe(true);
    expect(layer.fillOpacity).toBe(0.4);
    expect(layer.effects).toEqual(src.effects);
    expect(layer.effects[1]).toEqual({ id: 'f1', type: 'quantumBlur', enabled: true, amount: 1, params: { q: [1, 2, { z: 3 }] }, extra: { keep: true } });
    expect(adj.type).toBe('adjustment');
    expect(adj.effect).toEqual((doc.root.children[2] as AdjustmentNode).effect);
    expect(adj.opacity).toBe(0.5);
    expect(solid.fill).toEqual({ kind: 'solid', color: [1, 2, 3, 200] });
    expect(pat.fill).toEqual({ kind: 'pattern', asset: 'pat', scale: 2, angle: 15 });
    expect(back.globalLight).toEqual({ angle: 45, altitude: 60 });
    const lut = back.assets.get('lut')!, fld = back.assets.get('fld')!, p = back.assets.get('pat')!;
    expect(lut.kind === 'lut' && Array.from(lut.data)).toEqual(Array.from((doc.assets.get('lut') as { data: Float32Array }).data));
    expect(fld.kind === 'field' && [fld.w, fld.h, ...fld.data]).toEqual([3, 2, ...(doc.assets.get('fld') as { data: Float32Array }).data]);
    expect(p.kind === 'pattern' && Array.from(p.image.data)).toEqual([255, 0, 0, 255, 0, 0, 255, 128]);
    // Saving the loaded document again writes the same JSON (unknown effect untouched).
    const again = serializeParts(back);
    expect(JSON.stringify({ ...again.json, updatedAt: 0 })).toBe(JSON.stringify({ ...parts.json, updatedAt: 0 }));
  });

  it('float asset blobs are little-endian Float32 behind a JSON header', () => {
    const data = new Float32Array([1.5, -2, 3e-8]);
    const bytes = encodeFloatAsset({ kind: 'lut', size: 1 }, data);
    expect(new DataView(bytes.buffer).getUint32(0, true)).toBe(JSON.stringify({ kind: 'lut', size: 1 }).length);
    expect(bytes.length % 4).toBe(0);
    const back = decodeFloatAsset(bytes);
    expect(back.header).toEqual({ kind: 'lut', size: 1 });
    expect(Array.from(back.data)).toEqual(Array.from(data));
  });

  it('skips unchanged asset blobs (autosave reuse)', () => {
    const doc = richDoc();
    const snap = snapshotParts(doc, { assets: new Set(['lut', 'pat']) });
    expect(Object.keys(snap.raw)).toEqual(['asset/fld']);
    expect(snap.jobs.some((j) => j.key === 'asset/pat')).toBe(false);
    expect(snap.keys).toEqual(expect.arrayContaining(['asset/lut', 'asset/pat', 'asset/fld']));
  });

  it('a 0.2.0 (format 2) document loads with format 3 defaults', async () => {
    const px = new Uint8Array(256 * 256 * 4).fill(200);
    const json = {
      app: 'PhotoChop', version: '0.2.0', format: 2, id: 'd2', name: 'Two', width: 20, height: 10, createdAt: 1, updatedAt: 2,
      activeId: 'r', selectionBounds: null, dpi: 150, guides: [{ id: 'g', axis: 'h', pos: 4 }], savedSelections: [],
      root: {
        id: 'root', type: 'group', name: 'Root', visible: true, locked: false, opacity: 1, blend: 'normal', x: 0, y: 0, maskEnabled: true, effects: [], expanded: true, mask: false,
        children: [{ id: 'r', type: 'raster', name: 'Layer', visible: true, locked: false, opacity: 1, blend: 'normal', x: 0, y: 0, maskEnabled: true, effects: [], mask: false, bounds: { x: 0, y: 0, w: 256, h: 256 } }],
      },
    } as unknown as SerializedDocumentJson;
    const doc = await deserializeParts(json, { 'layer/r': encodePng(px, 256, 256, 4) });
    const n = doc.getNode('r')!;
    expect([n.clip, n.fillOpacity, n.effects]).toEqual([false, 1, []]);
    expect(doc.globalLight).toEqual({ angle: 120, altitude: 30 });
    expect(doc.assets.size).toBe(0);
    expect(doc.dpi).toBe(150);
  });

  it('the export loss list counts live effects and adjustment layers', () => {
    const doc = richDoc();
    const texts = lossList(doc, 'png').map((l) => l.text);
    expect(texts).toContain('3 live effects will be flattened');
    expect(texts).toContain('1 adjustment layer will be merged');
    expect(lossList(doc, 'photochop')).toEqual([]);
  });
});
