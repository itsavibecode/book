// A pure red disc on a transparent layer through every resampling filter: wherever the result is
// visible it must still be pure red (no dark fringe from averaging with transparent black, no
// colour from transparent pixels), on both paths.
import { describe, expect, it } from 'vitest';
import {
  commands, createCompositor, createDocument, createEffect, createRasterNode, type DocumentLike, type EffectValue,
} from '@/engine';
import { makeImageData } from '@/engine/util';
import { LiquifyField } from '@/engine/effects/liquify';
import { glAvailable, sharedGl } from './effect-parity';

const W = 120, H = 100;

function discDoc(): { doc: DocumentLike; id: string } {
  const doc = createDocument({ name: 'Disc', width: W, height: H, background: null });
  const n = createRasterNode('Disc');
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const r = Math.hypot(x + 0.5 - 60, y + 0.5 - 50), a = Math.max(0, Math.min(1, 26 - r));
    const i = (y * W + x) * 4;
    d[i] = 255; d[i + 1] = 0; d[i + 2] = 0; d[i + 3] = Math.round(a * 255);
  }
  n.tiles.write(makeImageData(W, H, d), 0, 0);
  n.tiles.prune();
  doc.root.children.push(n);
  return { doc, id: n.id };
}

const cases: Array<[string, Record<string, EffectValue>]> = [
  ['boxBlur', { radius: 6 }], ['boxBlur', { radius: 60 }], ['motionBlur', { angle: 30, distance: 25 }], ['radialBlur', { amount: 30 }],
  ['radialBlur', { mode: 'zoom', amount: 40 }], ['lensBlur', { radius: 7 }], ['lensBlur', { radius: 30, boost: 80, threshold: 10 }],
  ['tiltShift', { blur: 15, width: 5 }], ['surfaceBlur', { radius: 6, threshold: 60 }], ['median', { radius: 3 }], ['median', { radius: 12 }],
  ['dustAndScratches', { radius: 4, threshold: 0 }], ['pixelate', { size: 7 }], ['crystallise', { size: 9 }], ['glow', { threshold: 0, radius: 10 }],
  ['wave', { wavelength: 17, amplitude: 5, vertical: true }], ['ripple', { amount: 80, size: 11 }], ['twirl', { angle: 150 }],
  ['spherise', { amount: 80 }], ['spherise', { amount: -80 }], ['pinch', { amount: 70 }], ['lensCorrection', { distortion: 60, scale: 120 }],
  ['lensCorrection', { distortion: -60, fill: true }], ['unsharpMask', { amount: 200, radius: 3 }], ['smartSharpen', { amount: 300, radius: 2 }],
  ['sharpen', { amount: 300 }],
];

function check(img: ImageData, label: string): void {
  let visible = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3];
    if (a < 4) continue;
    visible++;
    const tol = 255 / a + 2, where = `${label} at (${(i / 4) % img.width}, ${Math.floor(i / 4 / img.width)}) a=${a}`;
    expect(img.data[i], where).toBeGreaterThanOrEqual(255 - tol);
    expect(img.data[i + 1], where).toBeLessThanOrEqual(2);
    expect(img.data[i + 2], where).toBeLessThanOrEqual(2);
  }
  expect(visible, `${label} shows something`).toBeGreaterThan(100);
}

describe('resampling filters keep colour at transparent edges', () => {
  it('CPU', () => {
    for (const [type, params] of cases) {
      const { doc, id } = discDoc();
      const e = createEffect(type);
      Object.assign(e.params, params);
      doc.history.push(commands.addEffect(doc, id, e));
      check(createCompositor('cpu').renderNodeWithEffects(doc, id), `CPU ${type} ${JSON.stringify(params)}`);
    }
  });

  it.skipIf(!glAvailable())('GL', () => {
    const gl = sharedGl()!;
    for (const [type, params] of cases) {
      const { doc, id } = discDoc();
      const e = createEffect(type);
      Object.assign(e.params, params);
      doc.history.push(commands.addEffect(doc, id, e));
      check(gl.renderNodeWithEffects(doc, id), `GL ${type} ${JSON.stringify(params)}`);
    }
  });

  it('liquify, both paths', () => {
    const { doc, id } = discDoc();
    const f = new LiquifyField(W, H);
    f.dab('push', { x: 75, y: 50 }, { x: 60, y: 50 }, 50, 1, 0.5);
    f.dab('bloat', { x: 50, y: 40 }, { x: 50, y: 40 }, 40, 1, 0.5);
    const a = f.toAsset('Liquify');
    doc.history.push(commands.putAsset(doc, a));
    const e = createEffect('liquify');
    e.params.field = { asset: a.id };
    doc.history.push(commands.addEffect(doc, id, e));
    check(createCompositor('cpu').renderNodeWithEffects(doc, id), 'CPU liquify');
    if (glAvailable()) check(sharedGl()!.renderNodeWithEffects(doc, id), 'GL liquify');
  });
});
