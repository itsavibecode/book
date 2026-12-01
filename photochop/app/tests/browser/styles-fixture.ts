// Extras for the layer-style tests on top of the shared parity fixture: text-like thin strokes in
// the fixture's transparent hole, and a pattern asset with transparent texels.
import { commands, type DocumentLike, type NodeId, type RasterNode } from '@/engine';
import { makeImageData } from '@/engine/util';

export const PATTERN_ID = 'styles-test-pattern';

/** 1 px, 2 px and diagonal strokes plus a small 'T' inside the hole (layer pixels 21..45 x 31..59). */
export function addThinStrokes(doc: DocumentLike, layerId: NodeId): void {
  const n = doc.root.children.find((c) => c.id === layerId) as RasterNode;
  const w = 24, h = 28, d = new Uint8ClampedArray(w * h * 4);
  const set = (x: number, y: number, a: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    d[i] = 20; d[i + 1] = 30; d[i + 2] = 40; d[i + 3] = Math.max(d[i + 3], Math.round(a * 255));
  };
  for (let x = 2; x < 22; x++) set(x, 3, 1);                              // 1 px horizontal
  for (let y = 6; y < 26; y++) { set(3, y, 1); set(4, y, 1); }             // 2 px vertical
  for (let t = 0; t < 18; t += 0.25) {                                     // anti-aliased diagonal
    const x = 7 + t, y = 7 + t * 0.9, fx = Math.floor(x), fy = Math.floor(y);
    set(fx, fy, 1 - (y - fy)); set(fx, fy + 1, y - fy);
  }
  for (let x = 12; x < 22; x++) set(x, 9, 1);                              // 'T' bar
  for (let y = 10; y < 22; y++) set(17, y, 1);                             // 'T' stem
  n.tiles.write(makeImageData(w, h, d), 22, 32);
}

/** A 6 x 5 pattern with colours, a transparent texel column and half-transparent texels. */
export function addPattern(doc: DocumentLike): void {
  const w = 6, h = 5, d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    d[i] = x * 40; d[i + 1] = 255 - y * 50; d[i + 2] = (x * y * 30) % 256; d[i + 3] = x === 5 ? 0 : y === 4 ? 128 : 255;
  }
  doc.history.push(commands.putAsset(doc, { id: PATTERN_ID, kind: 'pattern', name: 'Test', image: makeImageData(w, h, d) }));
}

/** setup for expectEffectParity: thin strokes, plus the pattern. */
export function styleSetup(doc: DocumentLike, layerId: NodeId): void {
  addThinStrokes(doc, layerId);
  addPattern(doc);
}
