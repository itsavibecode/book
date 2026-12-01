// Follow-up 2 items: multi-picture styles (bevel highlight and shadow each in their own blend
// mode), the stacking order of repeated styles, the shared layer bounds for "Align with layer",
// and blurs that share one reduced input (gaussianPassesFrom).
import { afterAll, describe, expect, it } from 'vitest';
import {
  createCompositor, createDocument, createEffect, createRasterNode, type CompositorLike, type DocumentLike,
  type Effect, type EffectValue, type GradientDef, type RasterNode,
} from '@/engine';
import { fillTilesRect } from '@/engine/tiles';
import { registerEffect, unregisterEffect } from '@/engine/effects/registry';
import { gaussianPasses, gaussianPassesFrom, reducePass } from '@/engine/effects/blur';
import { docAlphaBounds, glAlphaBounds } from '@/engine/effects/bounds';
import { GlRunner } from '@/engine/effects/gl-runner';
import type { EffectModule, Img, Pass } from '@/engine/effects/types';
import { compareImages, expectEffectParity, glAvailable, parityFixture, sharedGl } from './effect-parity';

const gl = glAvailable();

function fx(type: string, params: Record<string, EffectValue> = {}, amount?: number): Effect {
  const e = createEffect(type);
  Object.assign(e.params, params);
  if (amount !== undefined) e.amount = amount;
  return e;
}

const comps = (): Array<{ name: string; c: CompositorLike }> => [
  { name: 'CPU', c: createCompositor('cpu') },
  ...(gl ? [{ name: 'GL', c: sharedGl() as CompositorLike }] : []),
];
const pix = (img: ImageData, x: number, y: number) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

function card(doc: DocumentLike, rect = { x: 10, y: 10, w: 20, h: 10 }): RasterNode {
  const n = createRasterNode('Card');
  fillTilesRect(n.tiles, rect, [30, 60, 220, 255]);
  doc.root.children.push(n);
  return n;
}

// ----- bevel: highlight and shadow in their own blend modes -----

/** The fixture layer with one bevel; renderNodeWithEffects on a path. */
function bevelLook(c: CompositorLike, params: Record<string, EffectValue>): ImageData {
  const { doc, layerId } = parityFixture();
  (doc.root.children.find((n) => n.id === layerId) as RasterNode).effects = [fx('bevel', { size: 6, ...params })];
  return c.renderNodeWithEffects(doc, layerId);
}

const SPLITS: Array<Record<string, EffectValue>> = [
  { highlightMode: 'screen', highlightColor: [255, 190, 90, 255], shadowMode: 'multiply', shadowColor: [30, 60, 170, 255] },
  { highlightMode: 'overlay', highlightColor: [255, 255, 255, 255], shadowMode: 'color-burn', shadowColor: [120, 20, 20, 255], highlightOpacity: 90, shadowOpacity: 60 },
  { highlightMode: 'linear-dodge', highlightColor: [90, 200, 120, 200], shadowMode: 'difference', shadowColor: [200, 200, 40, 255] },
];

describe('bevel highlight and shadow blend separately', () => {
  it.skipIf(!gl)('CPU and GL agree for mixed modes and tinted colours', () => {
    for (const p of SPLITS) {
      const r = expectEffectParity('bevel', { size: 6, ...p });
      expect(r.ratio).toBeGreaterThanOrEqual(0.995);
    }
    expectEffectParity('bevel', { size: 9, soften: 3, style: 'emboss', ...SPLITS[0] });
    expectEffectParity('bevel', { style: 'outerBevel', technique: 'chiselHard', ...SPLITS[1] });
  });

  it('each part uses its own mode: the split result equals the highlight-only and shadow-only looks', () => {
    for (const { name, c } of comps()) {
      for (const p of SPLITS) {
        const both = bevelLook(c, p);
        // Highlight only, both modes the highlight's; shadow only, both modes the shadow's.
        const hiOnly = bevelLook(c, { ...p, shadowMode: p.highlightMode, shadowOpacity: 0 });
        const shOnly = bevelLook(c, { ...p, highlightMode: p.shadowMode, highlightOpacity: 0 });
        const plain = bevelLook(c, { ...p, highlightOpacity: 0, shadowOpacity: 0 });
        let lit = 0, shaded = 0;
        for (let i = 0; i < both.data.length; i += 4) {
          const diff = (a: ImageData) => Math.max(...[0, 1, 2, 3].map((k) => Math.abs(a.data[i + k] - plain.data[i + k])));
          const ref = diff(hiOnly) > 0 ? hiOnly : diff(shOnly) > 0 ? shOnly : plain;
          if (ref === hiOnly) lit++;
          if (ref === shOnly) shaded++;
          for (let k = 0; k < 4; k++) {
            if (Math.abs(both.data[i + k] - ref.data[i + k]) > 1) {
              throw new Error(`${name} ${JSON.stringify(p)}: pixel ${(i / 4) % both.width}, ${Math.floor(i / 4 / both.width)} is ${pix(both, (i / 4) % both.width, Math.floor(i / 4 / both.width))}, expected ${Array.from(ref.data.subarray(i, i + 4))}`);
            }
          }
        }
        expect(lit, `${name} lit pixels`).toBeGreaterThan(100);
        expect(shaded, `${name} shaded pixels`).toBeGreaterThan(100);
      }
    }
  });

  it('tinted Screen highlight is exact (no Normal approximation): it never darkens a channel', () => {
    for (const { name, c } of comps()) {
      const p = SPLITS[0];
      const both = bevelLook(c, p), plain = bevelLook(c, { ...p, highlightOpacity: 0, shadowOpacity: 0 });
      const shOnly = bevelLook(c, { ...p, highlightOpacity: 0 });
      let checked = 0;
      for (let i = 0; i < both.data.length; i += 4) {
        // Opaque pixels the shadow does not touch.
        if (plain.data[i + 3] < 255 || [0, 1, 2, 3].some((k) => shOnly.data[i + k] !== plain.data[i + k])) continue;
        for (let k = 0; k < 3; k++) expect(both.data[i + k] + 1, `${name} screen never darkens`).toBeGreaterThanOrEqual(plain.data[i + k]);
        checked++;
      }
      expect(checked).toBeGreaterThan(1000);
    }
  });
});

// ----- stacking order of repeated styles -----

describe('repeated styles: the instance listed first is drawn on top', () => {
  it('two strokes and two drop shadows, both paths', () => {
    const doc = createDocument({ name: 'Order', width: 60, height: 50, background: null });
    const layer = card(doc);
    layer.effects = [
      fx('stroke', { size: 2, color: [0, 255, 0, 255] }),
      fx('stroke', { size: 5, color: [255, 255, 0, 255] }),
      fx('dropShadow', { distance: 12, size: 0, mode: 'normal', useGlobalLight: false, angle: 90, color: [255, 0, 0, 255] }, 1),
      fx('dropShadow', { distance: 12, size: 0, mode: 'normal', useGlobalLight: false, angle: 90, color: [0, 0, 255, 255] }, 1),
    ];
    for (const { name, c } of comps()) {
      const img = c.renderNodeWithEffects(doc, layer.id);
      expect(pix(img, 20, 9), `${name} 1 px outside: first stroke on top`).toEqual([0, 255, 0, 255]);
      expect(pix(img, 20, 6), `${name} 3 px outside: only the second stroke`).toEqual([255, 255, 0, 255]);
      expect(pix(img, 20, 30), `${name} shadow: first shadow on top`).toEqual([255, 0, 0, 255]);
    }
  });
});

// ----- shared layer bounds -----

describe('layer bounds for "Align with layer"', () => {
  it.skipIf(!gl)('glAlphaBounds equals docAlphaBounds (empty, corners, odd sizes)', () => {
    const r = GlRunner.standalone();
    try {
      const cases: Array<{ W: number; H: number; pts: Array<[number, number]> }> = [
        { W: 37, H: 23, pts: [] },
        { W: 20, H: 9, pts: [[19, 8], [3, 2]] },
        { W: 37, H: 23, pts: [[0, 0]] },
        { W: 37, H: 23, pts: [[36, 22]] },
        { W: 300, H: 17, pts: [[5, 16], [290, 3]] },
        { W: 70, H: 260, pts: [[33, 33], [34, 200], [12, 259]] },
      ];
      for (const { W, H, pts } of cases) {
        const data = new Uint8ClampedArray(W * H * 4);
        for (const [x, y] of pts) data[(y * W + x) * 4 + 3] = 1;
        const t = r.target(W, H);
        r.uploadRgba8(W, H, data, t.tex);
        expect(glAlphaBounds(r, t, W, H), `${W} x ${H} ${JSON.stringify(pts)}`).toEqual(docAlphaBounds({ data, x: 0, y: 0, w: W, h: H }, W, H));
        r.release(t);
      }
    } finally {
      r.dispose();
    }
  });

  it.skipIf(!gl)('gradient overlay and gradient stroke aligned with the layer agree on both paths', () => {
    const grad: GradientDef = { type: 'linear', angle: 30, scale: 0.8, reverse: false, dither: false, stops: [{ pos: 0, color: [255, 0, 0, 255] }, { pos: 1, color: [0, 0, 255, 255] }] };
    expectEffectParity('gradientOverlay', { gradient: grad, alignWithLayer: true });
    expectEffectParity('gradientOverlay', { gradient: { ...grad, type: 'radial' }, alignWithLayer: true });
    expectEffectParity('stroke', { fillType: 'gradient', gradient: grad, alignWithLayer: true, size: 6 });
  });

  it('the gradient spans the layer, not the document', () => {
    const doc = createDocument({ name: 'Align', width: 100, height: 40, background: null });
    const layer = card(doc, { x: 60, y: 10, w: 30, h: 20 });
    const grad: GradientDef = { type: 'linear', angle: 0, scale: 1, reverse: false, dither: false, stops: [{ pos: 0, color: [0, 0, 0, 255] }, { pos: 1, color: [255, 255, 255, 255] }] };
    layer.effects = [fx('gradientOverlay', { gradient: grad, alignWithLayer: true })];
    for (const { name, c } of comps()) {
      const img = c.renderNodeWithEffects(doc, layer.id);
      expect(pix(img, 60, 20)[0], `${name} left edge of the layer is dark`).toBeLessThan(12);
      expect(pix(img, 89, 20)[0], `${name} right edge of the layer is light`).toBeGreaterThan(243);
    }
  });
});

// ----- blurs sharing one reduced input -----

const SHARED = 'fu2SharedBlur';
const shared: EffectModule = {
  def: {
    type: SHARED, kind: 'filter', name: 'Shared blur', category: 'Blur', summary: 't', describe: () => '',
    params: [
      { key: 'a', label: 'A', kind: 'number', default: 3, why: 'test param' },
      { key: 'b', label: 'B', kind: 'number', default: 24, why: 'test param' },
      { key: 'only', label: 'O', kind: 'bool', default: false, why: 'test param' },
    ],
  },
  impl: {
    kind: 'filter',
    prepare: (p) => ({ a: Number(p.a), b: Number(p.b), only: !!p.only }),
    reach: () => 120,
    expandsAlpha: () => true,
    passes(s) {
      const st = s as { a: number; b: number; only: boolean };
      if (st.only) return [reducePass('src', 'small', 2), ...gaussianPassesFrom('small', 2, 'ba', st.a)];
      const mix: Pass = {
        name: 'mix', inputs: ['ba', 'bb'],
        glsl: 'vec4 run(ivec2 p) { return (ba(p) + bb(p)) * 0.5; }',
        cpu(out, inp) {
          const a = inp.ba as Img, b = inp.bb as Img;
          for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
            const gx = x + out.x, gy = y + out.y, o = (y * out.w + x) * 4;
            for (let c = 0; c < 4; c++) {
              const va = gx < a.x || gy < a.y || gx >= a.x + a.w || gy >= a.y + a.h ? 0 : a.data[((gy - a.y) * a.w + gx - a.x) * 4 + c];
              const vb = gx < b.x || gy < b.y || gx >= b.x + b.w || gy >= b.y + b.h ? 0 : b.data[((gy - b.y) * b.w + gx - b.x) * 4 + c];
              out.data[o + c] = (va + vb) * 0.5;
            }
          }
        },
      };
      return [reducePass('src', 'small', 2), ...gaussianPassesFrom('small', 2, 'ba', st.a), ...gaussianPassesFrom('small', 2, 'bb', st.b), mix];
    },
  },
};
registerEffect(shared);
afterAll(() => unregisterEffect(SHARED));

describe('gaussianPassesFrom: blurs sharing one reduced input', () => {
  it.skipIf(!gl)('CPU and GL agree in every regime', () => {
    for (const [a, b] of [[0.05, 1], [2, 3], [5, 40], [8, 200]]) expectEffectParity(SHARED, { a, b }, { label: `shared ${a} / ${b}` });
  });

  it('a blur from the half-size input is close to the full-resolution blur', () => {
    const exact: EffectModule = {
      def: { ...shared.def, type: 'fu2Full' },
      impl: { ...shared.impl, passes: (s) => gaussianPasses('src', 'out', (s as { a: number }).a) } as EffectModule['impl'],
    };
    registerEffect(exact);
    try {
      for (const sigma of [6, 12, 40]) {
        const { doc, layerId } = parityFixture();
        const n = doc.root.children.find((x) => x.id === layerId) as RasterNode;
        const c = createCompositor('cpu');
        n.effects = [fx(SHARED, { a: sigma, only: true })];
        const half = c.renderNodeWithEffects(doc, layerId);
        n.effects = [fx('fu2Full', { a: sigma })];
        const full = createCompositor('cpu').renderNodeWithEffects(doc, layerId);
        const r = compareImages(half, full, 3);
        expect(r.ratio, `sigma ${sigma}: ${JSON.stringify(r.worst)}`).toBeGreaterThan(0.98);
        expect(r.maxDiff).toBeLessThanOrEqual(10);
      }
    } finally {
      unregisterEffect('fu2Full');
    }
  });
});
