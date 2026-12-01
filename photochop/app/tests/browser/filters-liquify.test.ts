// Liquify end to end: strokes become a field asset, the asset drives a live 'liquify' effect that
// both compositors render alike, the effect survives a .photochop round trip, and the stored field
// reopens for further editing.
import { describe, expect, it } from 'vitest';
import { commands, createCompositor, createEffect, type DocumentLike, type NodeId, type RasterNode } from '@/engine';
import { openProject, saveProject } from '@/io';
import { createLiquify, LiquifyField } from '@/engine/effects/liquify';
import { compareImages, expectEffectParity, glAvailable, parityFixture } from './effect-parity';

function strokes(doc: DocumentLike, id: NodeId, assetId: string): void {
  const liq = createLiquify(doc, id);
  liq.dab('push', { x: 80, y: 60 }, { x: 60, y: 60 }, 60, 1, 0.5);
  liq.dab('push', { x: 95, y: 70 }, { x: 80, y: 60 }, 60, 1, 0.5);
  liq.dab('bloat', { x: 130, y: 95 }, { x: 130, y: 95 }, 50, 1, 0.5);
  liq.dab('twirlCw', { x: 130, y: 35 }, { x: 130, y: 35 }, 60, 1, 0.7);
  doc.history.push(commands.putAsset(doc, { ...liq.toAsset('Liquify'), id: assetId }));
}

describe('liquify effect', () => {
  it.skipIf(!glAvailable())('renders alike on both paths and is an identity without a field', () => {
    const r = expectEffectParity('liquify', { field: { asset: 'liq' } }, { tolerance: 'loose', setup: (doc, id) => strokes(doc, id, 'liq') });
    expect(r.cpu).not.toBeNull();
    expectEffectParity('liquify', {}, { identity: true, label: 'liquify without a field' });
    expectEffectParity('liquify', { field: { asset: 'nothing-here' } }, { identity: true, label: 'liquify with a missing field' });
    expectEffectParity('liquify', { field: { asset: 'lut' } }, {
      identity: true, label: 'liquify pointing at a LUT',
      setup: (doc) => doc.history.push(commands.putAsset(doc, { id: 'lut', kind: 'lut', name: 'Not a field', size: 2, data: new Float32Array(24) })),
    });
  });

  it('changes the picture, survives a .photochop round trip and reopens for editing', async () => {
    const { doc, layerId } = parityFixture();
    const cpu = createCompositor('cpu');
    const before = cpu.renderNodeWithEffects(doc, layerId);
    strokes(doc, layerId, 'liq');
    const e = createEffect('liquify');
    e.params.field = { asset: 'liq' };
    doc.history.push(commands.addEffect(doc, layerId, e));
    const after = createCompositor('cpu').renderNodeWithEffects(doc, layerId);
    expect(compareImages(after, before, 1).maxDiff).toBeGreaterThan(50);

    const back = await openProject(await saveProject(doc, createCompositor('cpu')));
    const node = back.root.children.find((n) => n.name === 'Subject') as RasterNode;
    expect(node.effects[0].params.field).toEqual({ asset: 'liq' });
    const stored = back.assets.get('liq');
    expect(stored?.kind).toBe('field');
    expect(compareImages(createCompositor('cpu').renderNodeWithEffects(back, node.id), after, 0).maxDiff).toBe(0);

    // Reopen the stored field, keep editing, store it as a new asset and point the effect at it.
    const liq = createLiquify(back, node.id, stored) as LiquifyField;
    if (stored?.kind === 'field') expect(Array.from(liq.data)).toEqual(Array.from(stored.data));
    // Pucker over the fixture's transparent hole: the hole shrinks.
    for (let i = 0; i < 5; i++) liq.dab('pucker', { x: 47, y: 54 }, { x: 47, y: 54 }, 60, 1, 0.5);
    const next = liq.toAsset('Liquify');
    back.history.push(commands.putAsset(back, next));
    back.history.push(commands.updateEffect(back, node.id, node.effects[0].id, { params: { field: { asset: next.id } } }));
    const edited = createCompositor('cpu').renderNodeWithEffects(back, node.id);
    expect(compareImages(edited, after, 1).maxDiff).toBeGreaterThan(20);
    // Undo returns to the first field's picture.
    back.history.undo();
    expect(compareImages(createCompositor('cpu').renderNodeWithEffects(back, node.id), after, 0).maxDiff).toBe(0);
  });
});
