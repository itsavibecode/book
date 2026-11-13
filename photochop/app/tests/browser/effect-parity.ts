// Shared parity helper for every effect: runs one effect through the CPU and GL compositors on a
// fixture that has a photo-like gradient with alpha, a hard-edged shape, fully transparent areas
// and a soft edge, and asserts spec section B's tolerances on PREMULTIPLIED values (what is
// visible; straight colour of a nearly transparent pixel is noise on both paths):
//   default: within 2/255 on at least 99.5 percent of pixels, 8/255 everywhere
//   'loose' (distortion and noise filters): within 4/255 on at least 99 percent, 8/255 everywhere
// Usage (see effects-foundation-0.3.0-notes.md):
//   it.skipIf(!glAvailable())('levels agrees', () => { expectEffectParity('levels', { gamma: 1.4 }); });
// Without WebGL2 the helper logs a visible warning and returns { skipped: true }.
import { expect } from 'vitest';
import {
  commands, createAdjustmentNode, createCompositor, createDocument, createEffect, createRasterNode, getEffect,
  type CompositorLike, type DocumentLike, type EffectValue, type NodeId,
} from '@/engine';
import { makeImageData } from '@/engine/util';

export const PW = 200;
export const PH = 150;

export interface ParityOptions {
  /** 'loose' for distortion and noise filters. */
  tolerance?: 'default' | 'loose';
  /** Override the 8/255 ceiling. */
  maxDiff?: number;
  amount?: number;
  /** Run as an adjustment layer over the fixture instead of on the layer's own stack (adjust and filter only). */
  via?: 'layer' | 'adjustmentLayer';
  /** Extra setup on the fixture document (assets, global light) before the effect is added. */
  setup?: (doc: DocumentLike, layerId: NodeId) => void;
  /** Assert that these params leave the picture unchanged (within 1/255). */
  identity?: boolean;
  /** Assert that fully transparent input stays fully transparent (default: true for adjust effects). */
  keepsTransparent?: boolean;
  label?: string;
}

export interface ParityResult {
  skipped?: boolean;
  maxDiff: number;
  /** Fraction of pixels within the tolerance. */
  ratio: number;
  worst: { x: number; y: number; cpu: number[]; gl: number[] } | null;
  cpu: ImageData | null;
  gl: ImageData | null;
}

let glCompositor: CompositorLike | null | undefined;

/** One GL compositor shared by every parity call (browsers cap live WebGL contexts). */
export function sharedGl(): CompositorLike | null {
  if (glCompositor === undefined) {
    try { glCompositor = createCompositor('gl'); } catch { glCompositor = null; }
  }
  return glCompositor;
}

export function glAvailable(): boolean {
  return sharedGl() !== null;
}

function px(w: number, h: number, f: (x: number, y: number) => [number, number, number, number]): ImageData {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = f(x, y), i = (y * w + x) * 4;
    d[i] = v[0]; d[i + 1] = v[1]; d[i + 2] = v[2]; d[i + 3] = v[3];
  }
  return makeImageData(w, h, d);
}

/** The shared fixture: a 200 x 150 document with one raster layer 'Subject' (returned id). */
export function parityFixture(): { doc: DocumentLike; layerId: NodeId } {
  const doc = createDocument({ name: 'Parity', width: PW, height: PH, background: null });
  const n = createRasterNode('Subject');
  const W = 170, H = 128;
  n.tiles.write(px(W, H, (x, y) => {
    // Hole: fully transparent rectangle in the middle-left.
    if (x > 20 && x < 46 && y > 30 && y < 60) return [0, 0, 0, 0];
    // Hard-edged opaque shape.
    if (x > 110 && x < 150 && y > 14 && y < 50) return [230, 40, 60, 255];
    // Soft edge: a disc fading out towards the bottom right.
    const dx = x - 120, dy = y - 95, r = Math.hypot(dx, dy);
    const soft = r < 22 ? 255 : r < 34 ? Math.round(255 * (34 - r) / 12) : -1;
    if (soft >= 0) return [40, 180, 220, soft];
    // Photo-like gradient with texture and alpha falling to the left edge.
    const t = Math.sin(x * 0.21) * Math.cos(y * 0.17) * 30;
    return [(x * 255) / W * 0.8 + t + 20, (y * 255) / H * 0.7 + 30, 140 - t, Math.min(255, 60 + x * 2)];
  }), 0, 0);
  n.tiles.prune();
  n.x = 14;
  n.y = 9;
  doc.root.children.push(n);
  return { doc, layerId: n.id };
}

const premul = (d: Uint8ClampedArray, i: number, c: number) => (c === 3 ? d[i + 3] : (d[i + c] * d[i + 3]) / 255);

export function compareImages(a: ImageData, b: ImageData, tol: number): Omit<ParityResult, 'cpu' | 'gl'> {
  let maxDiff = 0, within = 0, worst: ParityResult['worst'] = null;
  const n = a.width * a.height;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    let d = 0;
    for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(premul(a.data, i, c) - premul(b.data, i, c)));
    if (d <= tol) within++;
    if (d > maxDiff) {
      maxDiff = d;
      worst = { x: p % a.width, y: Math.floor(p / a.width), cpu: Array.from(a.data.subarray(i, i + 4)), gl: Array.from(b.data.subarray(i, i + 4)) };
    }
  }
  return { maxDiff: Math.round(maxDiff * 100) / 100, ratio: within / n, worst };
}

function render(c: CompositorLike, doc: DocumentLike, id: NodeId, via: 'layer' | 'adjustmentLayer'): ImageData {
  if (via === 'adjustmentLayer') {
    c.composite(doc);
    return c.readImageData();
  }
  return c.renderNodeWithEffects(doc, id);
}

/** Runs `type` with `params` through both paths and asserts the tolerances. */
export function expectEffectParity(type: string, params: Record<string, EffectValue> = {}, opts: ParityOptions = {}): ParityResult {
  const gl = sharedGl();
  const label = opts.label ?? `${type} ${JSON.stringify(params)}`;
  if (!gl) {
    console.warn(`expectEffectParity(${label}) SKIPPED: WebGL2 is not available`);
    return { skipped: true, maxDiff: 0, ratio: 1, worst: null, cpu: null, gl: null };
  }
  const { doc, layerId } = parityFixture();
  opts.setup?.(doc, layerId);
  const before = createCompositor('cpu').renderNodeWithEffects(doc, layerId);
  const e = createEffect(type);
  Object.assign(e.params, params);
  if (opts.amount !== undefined) e.amount = opts.amount;
  const via = opts.via ?? 'layer';
  if (via === 'adjustmentLayer') {
    const adj = createAdjustmentNode('Adjustment', type);
    adj.effect = e;
    doc.history.push(commands.addNode(doc, adj, null, doc.root.children.length));
  } else {
    doc.history.push(commands.addEffect(doc, layerId, e));
  }
  const cpu = render(createCompositor('cpu'), doc, layerId, via);
  const glImg = render(gl, doc, layerId, via);
  const loose = opts.tolerance === 'loose';
  const tol = loose ? 4 : 2, need = loose ? 0.99 : 0.995, ceiling = opts.maxDiff ?? 8;
  const r = compareImages(cpu, glImg, tol);
  const msg = `${label}: max diff ${r.maxDiff}/255, ${(r.ratio * 100).toFixed(3)}% within ${tol}/255`
    + (r.worst ? `, worst pixel (${r.worst.x}, ${r.worst.y}) CPU ${r.worst.cpu.join(',')} GL ${r.worst.gl.join(',')}` : '');
  console.info(msg);
  expect(r.ratio, msg).toBeGreaterThanOrEqual(need);
  expect(r.maxDiff, msg).toBeLessThanOrEqual(ceiling);
  if (opts.identity) {
    const id = compareImages(cpu, before, 1);
    expect(id.maxDiff, `${label} should leave the picture unchanged; max diff ${id.maxDiff}`).toBeLessThanOrEqual(1);
  }
  if (via === 'layer' && (opts.keepsTransparent ?? getEffect(type)?.kind === 'adjust')) {
    for (let i = 3; i < before.data.length; i += 4) {
      if (before.data[i] !== 0) continue;
      expect(cpu.data[i], `${label}: CPU made a transparent pixel visible at ${(i - 3) / 4}`).toBe(0);
      expect(glImg.data[i], `${label}: GL made a transparent pixel visible at ${(i - 3) / 4}`).toBe(0);
    }
  }
  return { ...r, cpu, gl: glImg };
}
