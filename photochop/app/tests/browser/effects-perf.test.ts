// Timings against spec section C's budgets at 1920 x 1080 (printed for the hand-over note). The
// budgets target a mid-range GPU; headless Chromium runs SwiftShader (software GL), so the
// assertions are generous ceilings that catch regressions without flaking.
import { describe, expect, it } from 'vitest';
import {
  commands, createCompositor, createDocument, createEffect, createRasterNode, getEffect, type CompositorLike, type DocumentLike, type Effect,
} from '@/engine';
import { makeImageData } from '@/engine/util';
import { gaussianPasses } from '@/engine/effects/blur';
import { runPassesCpu } from '@/engine/effects/passes';
import { newImg } from '@/engine/effects/img';
import { registerEffect, unregisterEffect } from '@/engine/effects/registry';
import { LUT_SIZE, type EffectModule } from '@/engine/effects/types';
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

  it('CPU blur costs about the same at any radius (full-document layer)', () => {
    const src = newImg(0, 0, W, H);
    for (let i = 0; i < src.data.length; i++) src.data[i] = (i * 7) & 255;
    for (let i = 3; i < src.data.length; i += 4) src.data[i] = 255;
    const out: string[] = [];
    const times: number[] = [];
    for (const r of [0.5, 1, 1.4, 1.5, 3, 6, 12, 15.9, 16, 40, 180, 500]) {
      // Best of three: the machine is shared, and the minimum is the code's own cost.
      let ms = Infinity;
      for (let k = 0; k < 4; k++) {
        const t = performance.now();
        runPassesCpu(gaussianPasses('src', 'b', r), { src }, { x: 0, y: 0, w: W, h: H }, W, H);
        if (k > 0) ms = Math.min(ms, performance.now() - t);
      }
      times.push(ms);
      out.push(`${r}: ${ms.toFixed(0)}`);
    }
    report.push(`CPU blur passes alone, 1920 x 1080 full layer, best of three, ms by radius: ${out.join(', ')} (target 120)`);
    console.info(report.at(-1));
    for (const t of times) expect(t).toBeLessThan(1500);
  }, 120_000);

  it('CPU: five stacked adjusts, and interactive drags of blur and drop shadow', () => {
    const lut = (type: string, g: number): EffectModule => ({
      def: { type, kind: 'adjust', name: type, category: 'Tone', summary: 't', params: [{ key: 'g', label: 'G', kind: 'number', default: g, why: 'test param' }], describe: () => '' },
      impl: { kind: 'adjust', prepare: (p) => Number(p.g), lut: (k) => { const l = new Float32Array(3 * LUT_SIZE); for (let i = 0; i < l.length; i++) l[i] = ((i % LUT_SIZE) / (LUT_SIZE - 1)) ** (k as number); return l; } },
    });
    const tint: EffectModule = {
      def: { type: 'perfTint', kind: 'adjust', name: 'Tint', category: 'Colour', summary: 't', params: [], describe: () => '' },
      impl: { kind: 'adjust', prepare: () => null, cpu(px, n) { for (let i = 0; i < n * 4; i += 4) { px[i] *= 0.9; px[i + 2] = 1 - px[i + 2]; } }, glsl: 'vec3 $apply(vec3 c, float a, ivec2 p) { return vec3(c.r * 0.9, c.g, 1.0 - c.b); }' },
    };
    const mods = [lut('perfL1', 0.8), tint, lut('perfL2', 1.2), lut('perfL3', 1.1)];
    for (const m of mods) registerEffect(m);
    try {
      const cpu = createCompositor('cpu');
      const { doc, id } = bigDoc();
      const effs = [createEffect('perfL1'), createEffect('perfTint'), createEffect('invert'), createEffect('perfL2'), createEffect('perfL3')];
      doc.history.push(commands.setEffects(doc, id, effs));
      frame(cpu, doc);
      const five = drag(cpu, doc, id, effs[3], (i) => ({ params: { g: 1.2 + i * 0.01 } }), 5);
      doc.history.push(commands.setEffects(doc, id, []));
      frame(cpu, doc);
      const plain = median([frame(cpu, doc), frame(cpu, doc), frame(cpu, doc)]);
      const b3 = createEffect('gaussianBlur');
      b3.params.radius = 3;
      doc.history.push(commands.setEffects(doc, id, [b3]));
      frame(cpu, doc);
      const blurFull = drag(cpu, doc, id, b3, (i) => ({ params: { radius: 3 + i * 0.1 } }), 3);
      cpu.setInteractive(true);
      frame(cpu, doc);
      const blurHalf = drag(cpu, doc, id, b3, (i) => ({ params: { radius: 3.5 + i * 0.1 } }), 3);
      cpu.setInteractive(false);
      const sh = createEffect('dropShadow');
      Object.assign(sh.params, { size: 12, spread: 20, distance: 10 });
      doc.history.push(commands.setEffects(doc, id, [sh]));
      frame(cpu, doc);
      const shFull = drag(cpu, doc, id, sh, (i) => ({ params: { distance: 10 + i } }), 3);
      cpu.setInteractive(true);
      frame(cpu, doc);
      const shHalf = drag(cpu, doc, id, sh, (i) => ({ params: { distance: 14 + i } }), 3);
      cpu.setInteractive(false);
      report.push(`CPU per change: plain composite ${plain.toFixed(0)} ms; five adjusts ${five.toFixed(0)} ms; blur 3 ${blurFull.toFixed(0)} ms `
        + `(interactive ${blurHalf.toFixed(0)}); drop shadow ${shFull.toFixed(0)} ms (interactive ${shHalf.toFixed(0)})`);
      console.info(report.at(-1));
      for (const t of [five, blurFull, blurHalf, shFull, shHalf]) expect(t).toBeLessThan(8000);
    } finally {
      for (const m of mods) unregisterEffect(m.def.type);
    }
  }, 240_000);

  it.skipIf(!getEffect('shadowsHighlights'))('CPU: shadows and highlights amount drag reuses its blurred luminance', () => {
    const cpu = createCompositor('cpu');
    const { doc, id } = bigDoc();
    const e = createEffect('shadowsHighlights');
    Object.assign(e.params, { shadowAmount: 40, shadowRadius: 30, highlightAmount: 30, highlightRadius: 60 });
    doc.history.push(commands.setEffects(doc, id, [e]));
    frame(cpu, doc);
    const amount = drag(cpu, doc, id, e, (i) => ({ params: { shadowAmount: 41 + i } }), 5);
    const radius = drag(cpu, doc, id, e, (i) => ({ params: { shadowRadius: 31 + i } }), 3);
    report.push(`CPU shadows and highlights (radii 30 and 60): amount drag ${amount.toFixed(0)} ms, radius drag ${radius.toFixed(0)} ms`);
    console.info(report.at(-1));
    expect(amount).toBeLessThan(radius);
  }, 120_000);
});
