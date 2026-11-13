// Timings against spec section C's budgets at 1920 x 1080 (printed for the hand-over note). The
// budgets target a mid-range GPU; headless Chromium runs SwiftShader (software GL), so the
// assertions are generous ceilings that catch regressions without flaking.
import { describe, expect, it } from 'vitest';
import {
  commands, createCompositor, createDocument, createEffect, createRasterNode, type CompositorLike, type DocumentLike, type Effect,
} from '@/engine';
import { makeImageData } from '@/engine/util';
import { glAvailable, sharedGl } from './effect-parity';

const W = 1920, H = 1080;

function bigDoc(): { doc: DocumentLike; id: string } {
  const doc = createDocument({ name: 'Perf', width: W, height: H, background: [255, 255, 255, 255] });
  const n = createRasterNode('Photo');
  const d = new Uint8ClampedArray((W - 200) * (H - 160) * 4);
  for (let i = 0; i < d.length; i += 4) {
    const p = i / 4, x = p % (W - 200), y = Math.floor(p / (W - 200));
    d[i] = x & 255; d[i + 1] = y & 255; d[i + 2] = (x ^ y) & 255; d[i + 3] = 255;
  }
  n.tiles.write(makeImageData(W - 200, H - 160, d), 100, 80);
  doc.root.children.push(n);
  return { doc, id: n.id };
}

/** composite + a 1 px read, which waits for the GPU to finish. */
function frame(c: CompositorLike, doc: DocumentLike): number {
  const t = performance.now();
  c.composite(doc);
  c.readImageData({ x: 0, y: 0, w: 1, h: 1 });
  return performance.now() - t;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** Median frame time of n slider steps on `e` (param key, values). */
function drag(c: CompositorLike, doc: DocumentLike, id: string, e: Effect, patch: (i: number) => Parameters<typeof commands.updateEffect>[3], n = 6): number {
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    doc.history.push(commands.updateEffect(doc, id, e.id, patch(i), 'perf'));
    times.push(frame(c, doc));
  }
  return median(times);
}

const report: string[] = [];

describe('effect performance at 1920 x 1080', () => {
  it.skipIf(!glAvailable())('GL: adjust drag, blur 40, drop shadow cached and after an alpha change', () => {
    const gl = sharedGl() as CompositorLike;
    const { doc, id } = bigDoc();
    const inv = createEffect('invert');
    const blur = createEffect('gaussianBlur');
    blur.params.radius = 40;
    doc.history.push(commands.setEffects(doc, id, [inv]));
    frame(gl, doc);
    const adjust = drag(gl, doc, id, inv, (i) => ({ amount: 0.5 + i * 0.05 }));
    doc.history.push(commands.setEffects(doc, id, [blur]));
    frame(gl, doc);
    const blur40 = drag(gl, doc, id, blur, (i) => ({ params: { radius: 40 + i * 0.5 } }));
    const sh = createEffect('dropShadow');
    Object.assign(sh.params, { size: 12, spread: 20, distance: 10 });
    doc.history.push(commands.setEffects(doc, id, [sh]));
    frame(gl, doc);
    const cached = median([frame(gl, doc), frame(gl, doc), frame(gl, doc)]);
    const changed: number[] = [];
    for (let i = 0; i < 3; i++) {
      doc.emit({ kind: 'pixels', nodeId: id, rect: { x: 100, y: 80, w: 10, h: 10 } });
      changed.push(frame(gl, doc));
    }
    const shadowNew = median(changed);
    report.push(`GL (SwiftShader): adjust drag ${adjust.toFixed(1)} ms (budget 8), blur 40 drag ${blur40.toFixed(1)} ms (budget 16), `
      + `drop shadow cached ${cached.toFixed(1)} ms (budget 16 with stroke and bevel), after an alpha change ${shadowNew.toFixed(1)} ms (budget 60)`);
    console.info(report.at(-1));
    for (const t of [adjust, blur40, cached, shadowNew]) expect(t).toBeLessThan(3000);
  }, 120_000);

  it('CPU: one change of any single reference effect', () => {
    const cpu = createCompositor('cpu');
    const { doc, id } = bigDoc();
    const out: string[] = [];
    const cases: Array<[string, Effect, (i: number) => Parameters<typeof commands.updateEffect>[3]]> = [];
    const inv = createEffect('invert');
    cases.push(['invert', inv, (i) => ({ amount: 0.6 + i * 0.1 })]);
    const b3 = createEffect('gaussianBlur');
    b3.params.radius = 3;
    cases.push(['blur 3', b3, (i) => ({ params: { radius: 3 + i * 0.2 } })]);
    const b40 = createEffect('gaussianBlur');
    b40.params.radius = 40;
    cases.push(['blur 40', b40, (i) => ({ params: { radius: 40 + i } })]);
    const sh = createEffect('dropShadow');
    Object.assign(sh.params, { size: 12, spread: 20, distance: 10 });
    cases.push(['drop shadow', sh, (i) => ({ params: { distance: 10 + i } })]);
    const times: number[] = [];
    for (const [name, e, patch] of cases) {
      doc.history.push(commands.setEffects(doc, id, [e]));
      frame(cpu, doc);
      const t = drag(cpu, doc, id, e, patch, 3);
      times.push(t);
      out.push(`${name} ${t.toFixed(0)} ms`);
    }
    report.push(`CPU: ${out.join(', ')} (budget 400 per change)`);
    console.info(report.at(-1));
    for (const t of times) expect(t).toBeLessThan(8000);
  }, 240_000);
});
