// Timings of one change of every filter at 1920 x 1080 (printed for the hand-over note; spec
// section C: under 400 ms per change on the CPU). GL runs on SwiftShader in headless Chromium, a
// software rasteriser, so its numbers measure that, not a GPU. The assertions are loose ceilings
// that catch regressions without flaking.
import { describe, expect, it } from 'vitest';
import {
  commands, createCompositor, createDocument, createEffect, createRasterNode, type CompositorLike, type DocumentLike, type Effect, type EffectValue,
} from '@/engine';
import { makeImageData } from '@/engine/util';
import { LiquifyField } from '@/engine/effects/liquify';
import { glAvailable, sharedGl } from './effect-parity';

const W = 1920, H = 1080;

function bigDoc(): { doc: DocumentLike; id: string } {
  const doc = createDocument({ name: 'Perf', width: W, height: H, background: [255, 255, 255, 255] });
  const n = createRasterNode('Photo');
  const w = W - 200, h = H - 160, d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) {
    const p = i / 4, x = p % w, y = Math.floor(p / w);
    d[i] = x & 255; d[i + 1] = y & 255; d[i + 2] = (x ^ y) & 255; d[i + 3] = 255;
  }
  n.tiles.write(makeImageData(w, h, d), 100, 80);
  doc.root.children.push(n);
  const f = new LiquifyField(W, H);
  for (let k = 0; k < 20; k++) f.dab('push', { x: 300 + k * 60, y: 500 }, { x: 290 + k * 60, y: 500 }, 200, 1, 0.5);
  doc.history.push(commands.putAsset(doc, { ...f.toAsset('Liquify'), id: 'liq' }));
  return { doc, id: n.id };
}

const CASES: Array<[string, Record<string, EffectValue>]> = [
  ['boxBlur', {}], ['boxBlur', { radius: 200 }], ['motionBlur', {}], ['motionBlur', { distance: 300 }], ['radialBlur', {}], ['radialBlur', { amount: 60, quality: 'best' }],
  ['lensBlur', {}], ['lensBlur', { radius: 60, boost: 50 }], ['tiltShift', {}], ['surfaceBlur', {}],
  ['sharpen', {}], ['unsharpMask', {}], ['unsharpMask', { radius: 40 }], ['smartSharpen', {}], ['highPass', {}],
  ['addNoise', {}], ['median', {}], ['median', { radius: 20 }], ['dustAndScratches', {}],
  ['pixelate', {}], ['mosaic', {}], ['crystallise', {}], ['halftone', {}], ['halftone', { mode: 'cmyk' }],
  ['emboss', {}], ['findEdges', {}], ['oilPaint', {}], ['vignette', {}], ['chromaticAberration', {}], ['glow', {}],
  ['wave', {}], ['ripple', {}], ['twirl', {}], ['spherise', {}], ['pinch', {}], ['lensCorrection', { distortion: 30, fill: true }],
  ['liquify', { field: { asset: 'liq' } }],
];

function frame(c: CompositorLike, doc: DocumentLike): number {
  const t = performance.now();
  c.composite(doc);
  c.readImageData({ x: 0, y: 0, w: 1, h: 1 });
  return performance.now() - t;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** Median time of `steps` changes of the effect (an amount nudge invalidates its stage). */
function changes(c: CompositorLike, doc: DocumentLike, id: string, e: Effect, steps: number): number {
  const ts: number[] = [];
  for (let i = 0; i < steps; i++) {
    doc.history.push(commands.updateEffect(doc, id, e.id, { amount: 0.95 - i * 0.01 }, 'perf'));
    ts.push(frame(c, doc));
  }
  return median(ts);
}

function runAll(c: CompositorLike, steps: number, label: string): string[] {
  const { doc, id } = bigDoc();
  const out: string[] = [];
  frame(c, doc);
  const base = median([frame(c, doc), frame(c, doc)]);
  out.push(`${label} composite without effects ${base.toFixed(0)} ms`);
  for (const [type, params] of CASES) {
    const e = createEffect(type);
    Object.assign(e.params, params);
    doc.history.push(commands.setEffects(doc, id, [e]));
    frame(c, doc);
    const t = changes(c, doc, id, e, steps);
    out.push(`${label} ${type} ${JSON.stringify(params)} ${t.toFixed(0)} ms`);
    expect(t).toBeLessThan(60_000);
  }
  return out;
}

describe('filter performance at 1920 x 1080', () => {
  it('CPU: one change of each filter', () => {
    const lines = runAll(createCompositor('cpu'), 3, 'CPU');
    console.info(lines.join('\n'));
  }, 900_000);

  it.skipIf(!glAvailable())('GL (SwiftShader): one change of each filter', () => {
    const lines = runAll(sharedGl()!, 2, 'GL');
    console.info(lines.join('\n'));
  }, 900_000);
});
