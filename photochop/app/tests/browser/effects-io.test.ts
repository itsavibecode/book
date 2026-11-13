// .photochop files and IndexedDB keep every live effect, node kind and asset; autosave rewrites an
// asset blob only when the asset changed.
import { describe, expect, it } from 'vitest';
import {
  commands, createAdjustmentNode, createAutosave, createCompositor, createEffect, createFillNode, store,
  type DocumentLike, type RasterNode,
} from '@/engine';
import { openProject, saveProject } from '@/io';
import { compareImages, parityFixture } from './effect-parity';

function fxDoc(): DocumentLike {
  const { doc, layerId } = parityFixture();
  const blur = createEffect('gaussianBlur');
  blur.params.radius = 2;
  doc.history.push(commands.setEffects(doc, layerId, [blur, createEffect('dropShadow'), createEffect('invert')]));
  doc.history.push(commands.setProps(doc, layerId, { fillOpacity: 0.7 }));
  const adj = createAdjustmentNode('Invert', 'invert');
  adj.opacity = 0.3;
  doc.history.push(commands.addNode(doc, adj, null, doc.root.children.length));
  doc.history.push(commands.addNode(doc, createFillNode('Tint', { kind: 'solid', color: [255, 200, 0, 60] }), null, 0));
  doc.history.push(commands.putAsset(doc, { id: 'lut', kind: 'lut', name: 'L', size: 2, data: new Float32Array(24).fill(0.25) }));
  const img = new ImageData(new Uint8ClampedArray([1, 2, 3, 255, 9, 8, 7, 128]), 2, 1);
  doc.history.push(commands.putAsset(doc, { id: 'pat', kind: 'pattern', name: 'P', image: img }));
  return doc;
}

function look(doc: DocumentLike): ImageData {
  const c = createCompositor('cpu');
  c.composite(doc);
  return c.readImageData();
}

describe('effects in files', () => {
  it('.photochop round trip keeps effects, adjustment and fill layers, assets and the picture', async () => {
    const doc = fxDoc();
    const blob = await saveProject(doc, createCompositor('cpu'));
    const back = await openProject(blob);
    expect(back.root.children.map((n) => n.type)).toEqual(doc.root.children.map((n) => n.type));
    const src = doc.root.children.find((n) => n.name === 'Subject') as RasterNode;
    const dst = back.root.children.find((n) => n.name === 'Subject') as RasterNode;
    expect(dst.effects).toEqual(src.effects);
    expect(dst.fillOpacity).toBe(0.7);
    expect([...back.assets.keys()].sort()).toEqual(['lut', 'pat']);
    const p = back.assets.get('pat')!;
    expect(p.kind === 'pattern' && Array.from(p.image.data)).toEqual([1, 2, 3, 255, 9, 8, 7, 128]);
    expect(compareImages(look(back), look(doc), 0).maxDiff).toBe(0);
  });

  it('IndexedDB keeps them, and autosave rewrites asset blobs only when they change', async () => {
    const doc = fxDoc();
    await store.saveDocument(doc);
    const back = (await store.loadDocument(doc.id))!;
    expect(compareImages(look(back), look(doc), 0).maxDiff).toBe(0);
    expect(back.assets.size).toBe(2);

    const auto = createAutosave();
    auto.attach(back);
    await auto.flush();
    // Change something unrelated: the stored LUT blob object must be the same one afterwards.
    const readBlob = async () => {
      const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open('photochop'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const tx = db.transaction('blobs', 'readonly');
      const v = await new Promise<Blob>((res) => { const r = tx.objectStore('blobs').get(`${back.id}/asset/lut`); r.onsuccess = () => res(r.result as Blob); });
      db.close();
      return new Uint8Array(await v.arrayBuffer());
    };
    const first = await readBlob();
    back.history.push(commands.setDocumentName(back, 'Renamed'));
    await auto.flush();
    expect(Array.from(await readBlob())).toEqual(Array.from(first));
    back.history.push(commands.putAsset(back, { id: 'lut', kind: 'lut', name: 'L2', size: 2, data: new Float32Array(24).fill(0.75) }));
    await auto.flush();
    expect(Array.from(await readBlob())).not.toEqual(Array.from(first));
    auto.detach();
    await store.deleteDocument(doc.id);
  });
});
