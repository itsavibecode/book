// Spec section C budget for styles at 1920 x 1080: a layer with drop shadow + stroke + bevel under
// 16 ms once cached and under 60 ms after its alpha changes (GL, mid-range GPU in mind). Headless
// Chromium runs SwiftShader, so the assertions are generous ceilings; the printed numbers go into
// the hand-over note.
import { describe, expect, it } from 'vitest';
import { commands, createCompositor, createDocument, createEffect, createRasterNode, type CompositorLike, type DocumentLike } from '@/engine';
import { makeImageData } from '@/engine/util';
import { glAvailable, sharedGl } from './effect-parity';

const W = 1920, H = 1080;

function bigDoc(): { doc: DocumentLike; id: string } {
  const doc = createDocument({ name: 'Perf', width: W, height: H, background: [255, 255, 255, 255] });
  const n = createRasterNode('Photo');
  const w = W - 200, h = H - 160, d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) {
    const p = i / 4, x = p % w, y = Math.floor(p / w);
    // A big rounded card: opaque inside, transparent corners, so the styles have edges to follow.
    const cx = Math.max(0, Math.abs(x - w / 2) - (w / 2 - 80)), cy = Math.max(0, Math.abs(y - h / 2) - (h / 2 - 80));
    d[i] = x & 255; d[i + 1] = y & 255; d[i + 2] = (x ^ y) & 255; d[i + 3] = Math.hypot(cx, cy) < 80 ? 255 : 0;
  }
  n.tiles.write(makeImageData(w, h, d), 100, 80);
  doc.root.children.push(n);
  const sh = createEffect('dropShadow');
  Object.assign(sh.params, { size: 12, spread: 20, distance: 10 });
  const st = createEffect('stroke');
  st.params.size = 4;
  doc.history.push(commands.setEffects(doc, n.id, [sh, st, createEffect('bevel')]));
  return { doc, id: n.id };
}

function frame(c: CompositorLike, doc: DocumentLike): number {
  const t = performance.now();
  c.composite(doc);
  c.readImageData({ x: 0, y: 0, w: 1, h: 1 });
  return performance.now() - t;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

function measure(c: CompositorLike, n: number): { cached: number; changed: number } {
  const { doc, id } = bigDoc();
  frame(c, doc);
  const cached = median(Array.from({ length: n }, () => frame(c, doc)));
  const changed: number[] = [];
  for (let i = 0; i < n; i++) {
    doc.emit({ kind: 'pixels', nodeId: id, rect: { x: 100, y: 80, w: 10, h: 10 } });
    changed.push(frame(c, doc));
  }
  return { cached, changed: median(changed) };
}

describe('layer style performance at 1920 x 1080', () => {
  it.skipIf(!glAvailable())('GL: drop shadow + stroke + bevel, cached and after an alpha change', () => {
    const r = measure(sharedGl() as CompositorLike, 5);
    console.info(`styles GL (SwiftShader): drop shadow + stroke + bevel cached ${r.cached.toFixed(1)} ms (budget 16), after an alpha change ${r.changed.toFixed(1)} ms (budget 60)`);
    expect(r.cached).toBeLessThan(3000);
    expect(r.changed).toBeLessThan(5000);
  }, 120_000);

  it('CPU: drop shadow + stroke + bevel, cached and after an alpha change', () => {
    const r = measure(createCompositor('cpu'), 3);
    console.info(`styles CPU: drop shadow + stroke + bevel cached ${r.cached.toFixed(1)} ms, after an alpha change ${r.changed.toFixed(1)} ms (budget 400 per change)`);
    expect(r.changed).toBeLessThan(10000);
  }, 120_000);
});
