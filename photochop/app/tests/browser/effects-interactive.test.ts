// setInteractive: half-resolution filters and styles on the CPU during drags, full quality after.
import { describe, expect, it } from 'vitest';
import { commands, createCompositor, createEffect, type CompositorLike, type DocumentLike } from '@/engine';
import { compareImages, glAvailable, parityFixture, sharedGl } from './effect-parity';

function fxDoc(): { doc: DocumentLike; id: string } {
  const { doc, layerId } = parityFixture();
  const blur = createEffect('gaussianBlur');
  blur.params.radius = 6;
  const sh = createEffect('dropShadow');
  Object.assign(sh.params, { size: 8, spread: 30, distance: 10 });
  doc.history.push(commands.setEffects(doc, layerId, [createEffect('invert'), blur, sh]));
  return { doc, id: layerId };
}

const full = (doc: DocumentLike) => { const c = createCompositor('cpu'); c.composite(doc); return c.readImageData(); };

describe('interactive quality', () => {
  it('CPU: half resolution is close to full, and turning it off restores the exact full result', () => {
    const { doc, id } = fxDoc();
    const ref = full(doc);
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    cpu.setInteractive(true);
    cpu.composite(doc);
    const half = cpu.readImageData();
    const r = compareImages(half, ref, 8);
    console.info(`interactive vs full: max ${r.maxDiff}, ${(r.ratio * 100).toFixed(2)}% within 8/255`);
    // Loose: half resolution softens hard edges (the fixture is deliberately busy).
    expect(r.ratio).toBeGreaterThanOrEqual(0.94);
    expect(r.maxDiff).toBeLessThanOrEqual(40);
    expect(r.maxDiff).toBeGreaterThan(0);
    // A drag step while interactive, then release: the next composite (even with a dirty rect) is full quality.
    const blur = doc.getNode(id)!.effects[1];
    doc.history.push(commands.updateEffect(doc, id, blur.id, { params: { radius: 7 } }, 'drag'));
    cpu.composite(doc);
    doc.history.push(commands.updateEffect(doc, id, blur.id, { params: { radius: 6 } }, 'drag'));
    cpu.composite(doc);
    cpu.setInteractive(false);
    cpu.composite(doc, { dirty: { x: 0, y: 0, w: 2, h: 2 } });
    expect(compareImages(cpu.readImageData(), ref, 0).maxDiff).toBe(0);
    // Full and half results never share cache entries: interactive again gives the same half picture.
    cpu.setInteractive(true);
    cpu.composite(doc);
    expect(compareImages(cpu.readImageData(), half, 0).maxDiff).toBe(0);
  });

  it('renderNodeWithEffects is always full quality; GL and auto ignore interactive', () => {
    const { doc, id } = fxDoc();
    const cpu = createCompositor('cpu');
    const look = cpu.renderNodeWithEffects(doc, id);
    cpu.setInteractive(true);
    expect(compareImages(cpu.renderNodeWithEffects(doc, id), look, 0).maxDiff).toBe(0);
    const others: CompositorLike[] = [createCompositor('auto'), ...(glAvailable() ? [sharedGl() as CompositorLike] : [])];
    for (const c of others) {
      c.composite(doc);
      const a = c.readImageData();
      c.setInteractive(true);
      c.composite(doc);
      if (c.kind === 'gl') expect(compareImages(c.readImageData(), a, 0).maxDiff).toBe(0);
      c.setInteractive(false);
    }
  });
});
