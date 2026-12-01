// Timings for the heaviest adjustments and the histogram at 1920 x 1080 (printed for the hand-over
// note). Headless Chromium runs SwiftShader, so GL ceilings are generous regression guards.
import { describe, expect, it } from 'vitest';
import {
  commands, createCompositor, createDocument, createEffect, createRasterNode, histogram,
  type CompositorLike, type DocumentLike, type Effect, type EffectValue,
} from '@/engine';
import { makeImageData } from '@/engine/util';
import { histogramFromPixels } from '@/engine/effects/analysis';
import { parseCubeLut } from '@/engine/effects/lut';
import { glAvailable, sharedGl } from './effect-parity';

const W = 1920, H = 1080;

function bigDoc(): { doc: DocumentLike; id: string } {
  const doc = createDocument({ name: 'Perf', width: W, height: H, background: [255, 255, 255, 255] });
  const n = createRasterNode('Photo');
  const d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < d.length; i += 4) {
    const p = i / 4, x = p % W, y = Math.floor(p / W);
    d[i] = x & 255; d[i + 1] = y & 255; d[i + 2] = (x ^ y) & 255; d[i + 3] = 255;
  }
  n.tiles.write(makeImageData(W, H, d), 0, 0);
  doc.root.children.push(n);
  return { doc, id: n.id };
}

function frame(c: CompositorLike, doc: DocumentLike): number {
  const t = performance.now();
  c.composite(doc);
  c.readImageData({ x: 0, y: 0, w: 1, h: 1 });
  return performance.now() - t;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

function lutText(n: number): string {
  let t = `LUT_3D_SIZE ${n}\n`;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) t += `${(r / (n - 1)) ** 0.8} ${g / (n - 1)} ${(b / (n - 1)) ** 1.2}\n`;
  return t;
}

/** Median time of `steps` param changes of one effect. */
function timeEffect(c: CompositorLike, type: string, params: Record<string, EffectValue>, step: (i: number) => Record<string, EffectValue>, steps = 4): number {
  const { doc, id } = bigDoc();
  const lut = parseCubeLut(lutText(33), 'perf');
  doc.history.push(commands.putAsset(doc, lut));
  const e: Effect = createEffect(type);
  Object.assign(e.params, params, type === 'colourLookup' ? { lut: { asset: lut.id } } : {});
  doc.history.push(commands.addEffect(doc, id, e));
  frame(c, doc);
  const times: number[] = [];
  for (let i = 0; i < steps; i++) {
    const patch = type === 'colourLookup' ? { amount: 0.9 - i * 0.05 } : { params: step(i) };
    doc.history.push(commands.updateEffect(doc, id, e.id, patch, 'perf'));
    times.push(frame(c, doc));
  }
  return median(times);
}

const CASES: Array<[string, Record<string, EffectValue>, (i: number) => Record<string, EffectValue>]> = [
  ['shadowsHighlights', { shadowAmount: 50, highlightAmount: 30 }, (i) => ({ shadowAmount: 40 + i * 5 })],
  ['shadowsHighlights', { shadowAmount: 50, highlightAmount: 30, highlightRadius: 60 }, (i) => ({ shadowAmount: 40 + i * 5 })],
  ['selectiveColour', { redsCyan: 30, neutralsBlack: 10 }, (i) => ({ redsCyan: 30 + i * 5 })],
  ['colourLookup', {}, () => ({})],
];

describe('adjust performance at 1920 x 1080', () => {
  it.skipIf(!glAvailable())('GL (SwiftShader): heaviest adjustments', () => {
    const gl = sharedGl() as CompositorLike;
    const out = CASES.map(([t, p, s]) => `${t} ${timeEffect(gl, t, p, s).toFixed(1)} ms`);
    console.info(`GL per change: ${out.join(', ')}`);
    for (const line of out) expect(parseFloat(line.split(' ')[1])).toBeLessThan(5000);
  }, 180_000);

  it('CPU: heaviest adjustments', () => {
    const cpu = createCompositor('cpu');
    const out = CASES.map(([t, p, s]) => `${t} ${timeEffect(cpu, t, p, s).toFixed(1)} ms`);
    console.info(`CPU per change: ${out.join(', ')}`);
    for (const line of out) expect(parseFloat(line.split(' ')[1])).toBeLessThan(5000);
  }, 180_000);

  it('histogram under 40 ms at 1920 x 1080', () => {
    const { doc } = bigDoc();
    const cpu = createCompositor('cpu');
    cpu.composite(doc);
    const img = cpu.readImageData();
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      histogramFromPixels(img.data, img.width, img.height, null);
      times.push(performance.now() - t);
    }
    const t0 = performance.now();
    const h = histogram(cpu, doc);
    const whole = performance.now() - t0;
    console.info(`histogram 1920 x 1080: counting ${median(times).toFixed(1)} ms, with the composite read-back ${whole.toFixed(1)} ms`);
    expect(h.count).toBe(W * H);
    expect(median(times)).toBeLessThan(40);
  });
});
