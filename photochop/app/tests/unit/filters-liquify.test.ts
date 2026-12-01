// Liquify dab maths: push moves content by the stroke, the other tools move it the right way,
// reconstruct relaxes to zero, smooth evens the field out, density changes the falloff, toAsset /
// existing round-trip, and one 200 px dab costs well under 2 ms.
import { describe, expect, it } from 'vitest';
import { createDocument, createRasterNode } from '@/engine';
import { createLiquify, densityExponent, LiquifyField, liquifyGridSize } from '@/engine/effects/liquify';

const o = new Float64Array(2);

/** Where the content that sat at (x, y) shows now: the output point q with q + D(q) = (x, y). */
function track(f: LiquifyField, x: number, y: number): [number, number] {
  let qx = x, qy = y;
  for (let i = 0; i < 60; i++) {
    f.sample(qx, qy, o);
    qx += (x - (qx + o[0])) * 0.7;
    qy += (y - (qy + o[1])) * 0.7;
  }
  return [qx, qy];
}

function variance(d: Float32Array): number {
  let s = 0, s2 = 0;
  for (const v of d) { s += v; s2 += v * v; }
  return s2 / d.length - (s / d.length) ** 2;
}

describe('liquify field', () => {
  it('uses about one node per 4 px and covers the document', () => {
    expect(liquifyGridSize(400, 300)).toEqual({ w: 101, h: 76 });
    const big = liquifyGridSize(8000, 6000);
    expect(big.w * big.h).toBeLessThanOrEqual(1_100_000);
  });

  it('push moves the content under the brush centre by the stroke', () => {
    const f = new LiquifyField(400, 300);
    f.dab('push', { x: 112, y: 100 }, { x: 100, y: 100 }, 80, 1, 0.5);
    const [x, y] = track(f, 100, 100);
    expect(x).toBeCloseTo(112, 0);
    expect(Math.abs(y - 100)).toBeLessThan(0.3);
    // Far outside the brush nothing moves.
    f.sample(300, 250, o);
    expect(o[0]).toBe(0);
    expect(o[1]).toBe(0);
  });

  it('strokes compose: two pushes add up', () => {
    const f = new LiquifyField(400, 300);
    f.dab('push', { x: 108, y: 100 }, { x: 100, y: 100 }, 100, 1, 0.5);
    f.dab('push', { x: 116, y: 100 }, { x: 108, y: 100 }, 100, 1, 0.5);
    expect(track(f, 100, 100)[0]).toBeCloseTo(116, 0);
  });

  it('bloat pushes content away from the centre, pucker pulls it in, twirl turns it', () => {
    const c = { x: 200, y: 150 };
    const b = new LiquifyField(400, 300), p = new LiquifyField(400, 300), t = new LiquifyField(400, 300), u = new LiquifyField(400, 300);
    for (let i = 0; i < 10; i++) { b.dab('bloat', c, c, 120, 1, 0.5); p.dab('pucker', c, c, 120, 1, 0.5); t.dab('twirlCw', c, c, 120, 1, 0.5); u.dab('twirlCcw', c, c, 120, 1, 0.5); }
    expect(track(b, 220, 150)[0]).toBeGreaterThan(222);
    expect(track(p, 220, 150)[0]).toBeLessThan(218);
    // Clockwise on screen (y down): a point to the right of the centre moves down.
    expect(track(t, 220, 150)[1]).toBeGreaterThan(151);
    expect(track(u, 220, 150)[1]).toBeLessThan(149);
  });

  it('reconstruct relaxes the field back to zero', () => {
    const f = new LiquifyField(400, 300);
    f.dab('push', { x: 130, y: 100 }, { x: 100, y: 100 }, 120, 1, 0.5);
    expect(f.maxOffset()).toBeGreaterThan(20);
    for (let i = 0; i < 80; i++) f.dab('reconstruct', { x: 115, y: 100 }, { x: 115, y: 100 }, 240, 1, 1);
    expect(f.maxOffset()).toBeLessThan(0.01);
  });

  it('smooth reduces the variance of the field', () => {
    const f = new LiquifyField(400, 300);
    for (let i = 0; i < 6; i++) f.dab('twirlCw', { x: 150 + i * 9, y: 140 }, { x: 150 + i * 9, y: 140 }, 50, 1, 0.9);
    const before = variance(f.data);
    for (let i = 0; i < 5; i++) f.dab('smooth', { x: 175, y: 140 }, { x: 175, y: 140 }, 160, 1, 0.5);
    expect(variance(f.data)).toBeLessThan(before * 0.9);
  });

  it('density really changes the falloff', () => {
    expect(densityExponent(0)).toBe(4);
    expect(densityExponent(0.5)).toBe(1);
    expect(densityExponent(100)).toBe(0.25);
    const soft = new LiquifyField(400, 300), hard = new LiquifyField(400, 300);
    soft.dab('push', { x: 110, y: 100 }, { x: 100, y: 100 }, 100, 1, 0);
    hard.dab('push', { x: 110, y: 100 }, { x: 100, y: 100 }, 100, 1, 1);
    // Near the brush edge the hard (dense) brush moves content much more.
    const ds = track(soft, 140, 100)[0] - 140, dh = track(hard, 140, 100)[0] - 140;
    expect(dh).toBeGreaterThan(ds * 2);
  });

  it('pressure scales strength', () => {
    const a = new LiquifyField(400, 300), b = new LiquifyField(400, 300);
    a.dab('push', { x: 110, y: 100 }, { x: 100, y: 100 }, 100, 1, 0.5);
    b.dab('push', { x: 110, y: 100 }, { x: 100, y: 100 }, 100, 0.5, 0.5);
    expect(track(b, 100, 100)[0] - 100).toBeLessThan(track(a, 100, 100)[0] - 100);
    expect(track(b, 100, 100)[0] - 100).toBeGreaterThan(2);
  });

  it('round-trips through an asset and resumes editing', () => {
    const doc = createDocument({ name: 'L', width: 400, height: 300, background: null });
    const n = createRasterNode('Layer');
    doc.root.children.push(n);
    const liq = createLiquify(doc, n.id);
    liq.dab('push', { x: 120, y: 100 }, { x: 100, y: 100 }, 80, 1, 0.5);
    const a = liq.toAsset('Liquify');
    expect(a.kind).toBe('field');
    if (a.kind !== 'field') return;
    expect(a.data.length).toBe(a.w * a.h * 2);
    const again = createLiquify(doc, n.id, a) as LiquifyField;
    expect(Array.from(again.data)).toEqual(Array.from(a.data));
    again.dab('reset' as never, { x: 0, y: 0 }, { x: 0, y: 0 }, 10, 1, 1);
    again.reset();
    expect(again.maxOffset()).toBe(0);
    // The asset is a copy: editing the session never changes a stored asset.
    expect(a.data.some((v) => v !== 0)).toBe(true);
    expect(() => createLiquify(doc, 'missing')).toThrow();
  });

  it('one dab of a 200 px brush costs well under 2 ms', () => {
    const f = new LiquifyField(1920, 1080);
    const tools = ['push', 'bloat', 'pucker', 'twirlCw', 'twirlCcw', 'reconstruct', 'smooth'] as const;
    for (const t of tools) f.dab(t, { x: 500, y: 500 }, { x: 495, y: 500 }, 200, 1, 0.5);
    const n = 300, t0 = performance.now();
    for (let i = 0; i < n; i++) f.dab(tools[i % tools.length], { x: 500 + i, y: 500 }, { x: 495 + i, y: 500 }, 200, 0.8, 0.5);
    const per = (performance.now() - t0) / n;
    console.info(`liquify dab, 200 px brush: ${per.toFixed(3)} ms`);
    expect(per).toBeLessThan(2);
  });
});
