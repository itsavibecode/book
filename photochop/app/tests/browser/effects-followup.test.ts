// Follow-up items: effects with a missing or wrong-kind asset are skipped on both paths, and
// adjust pre() outputs (blurred luminance) are reused when only an apply-step slider moves.
import { afterAll, describe, expect, it } from 'vitest';
import { commands, createCompositor, createEffect, getEffect, type CompositorLike, type DocumentLike } from '@/engine';
import { registerEffect, unregisterEffect } from '@/engine/effects/registry';
import { gaussianPasses } from '@/engine/effects/blur';
import { planStack } from '@/engine/effects/stack';
import type { EffectModule, Img, Pass } from '@/engine/effects/types';
import { compareImages, glAvailable, parityFixture, sharedGl } from './effect-parity';

const counts = { pre: 0 };

/** pre(): luminance then a blur; the luminance pass counts its CPU runs. */
function localMod(type: string, withKey: boolean): EffectModule {
  const luma: Pass = {
    name: 'luma', inputs: ['src'],
    glsl: 'vec4 run(ivec2 p) { vec4 s = unpremul(src(p)); return vec4(0.0, 0.0, 0.0, lum(s.rgb)); }',
    cpu(out, inp) {
      counts.pre++;
      const s = inp.src as Img;
      for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
        const sx = x + out.x - s.x, sy = y + out.y - s.y;
        if (sx < 0 || sy < 0 || sx >= s.w || sy >= s.h) continue;
        const i = (sy * s.w + sx) * 4, a = s.data[i + 3], k = a > 0 ? 1 / a : 0;
        out.data[(y * out.w + x) * 4 + 3] = (Math.min(1, s.data[i] * k) * 0.3 + Math.min(1, s.data[i + 1] * k) * 0.59 + Math.min(1, s.data[i + 2] * k) * 0.11) * 255;
      }
    },
  };
  return {
    def: {
      type, kind: 'adjust', name: type, category: 'Tone', summary: 't', describe: () => '',
      params: [
        { key: 'amount', label: 'A', kind: 'number', default: 0.5, why: 'test param' },
        { key: 'radius', label: 'R', kind: 'number', default: 8, why: 'test param' },
      ],
    },
    impl: {
      kind: 'adjust',
      prepare: (p) => ({ amount: Number(p.amount), radius: Number(p.radius) }),
      reach: (s) => Math.ceil((s as { radius: number }).radius * 3),
      pre: (s) => [luma, ...gaussianPasses('luma', 'around', (s as { radius: number }).radius)],
      ...(withKey ? { preKey: (s: unknown) => String((s as { radius: number }).radius) } : {}),
      cpu(px, n, s, ctx) {
        const around = ctx.inputs.around as Img, amt = (s as { amount: number }).amount;
        for (let k = 0, i = 0; k < n; k++, i += 4) {
          const x = ctx.x + k - around.x, y = ctx.y - around.y;
          const m = x < 0 || y < 0 || x >= around.w || y >= around.h ? 0 : around.data[(y * around.w + x) * 4 + 3] / 255;
          const g = 1 + amt * (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 - m);
          px[i] *= g; px[i + 1] *= g; px[i + 2] *= g;
        }
      },
      glsl: 'uniform float $amt;\nvec3 $apply(vec3 c, float a, ivec2 p) { return c * (1.0 + $amt * (lum(c) - $around(p).a)); }',
      uniforms(s, u) { u.f('$amt', (s as { amount: number }).amount); },
    },
  };
}

const needsLut: EffectModule = {
  def: { type: 'fuNeedsLut', kind: 'adjust', name: 'Needs LUT', category: 'Colour', summary: 't', describe: () => '', params: [{ key: 'lut', label: 'L', kind: 'asset', assetKind: 'lut', default: { asset: '' }, why: 'test param' }] },
  impl: {
    kind: 'adjust',
    prepare: (p) => (p.lut as { asset: string }).asset,
    aux: (id) => [{ name: 'cube', kind: 'asset', id: id as string, assetKind: 'lut' }],
    // Would crash without its asset: the plan must never run it then.
    cpu(_px, _n, _s, ctx) { if (!ctx.inputs.cube) throw new Error('ran without its LUT'); },
    glsl: 'vec3 $apply(vec3 c, float a, ivec2 p) { return $cube(c); }',
  },
};

for (const m of [localMod('fuLocalAuto', false), localMod('fuLocalKey', true), needsLut]) registerEffect(m);
afterAll(() => { for (const t of ['fuLocalAuto', 'fuLocalKey', 'fuNeedsLut']) unregisterEffect(t); });

const comps = (): CompositorLike[] => [createCompositor('cpu'), ...(glAvailable() ? [sharedGl() as CompositorLike] : [])];
const shot = (c: CompositorLike, doc: DocumentLike) => { c.composite(doc); return c.readImageData(); };

describe('missing or wrong-kind assets skip the effect', () => {
  it('Colour lookup and an unguarded LUT effect, deleted id and a pattern asset, on both paths', () => {
    const { doc, layerId } = parityFixture();
    const plain = comps().map((c) => shot(c, doc));
    const pat = { id: 'pat', kind: 'pattern' as const, name: 'P', image: new ImageData(1, 1) };
    doc.history.push(commands.putAsset(doc, pat));
    const types = [getEffect('colourLookup') ? 'colourLookup' : null, 'fuNeedsLut'].filter((t): t is string => !!t);
    for (const type of types) {
      for (const id of ['deleted-id', 'pat']) {
        const e = createEffect(type);
        e.params.lut = { asset: id };
        doc.history.push(commands.setEffects(doc, layerId, [e]));
        const env = { docW: doc.width, docH: doc.height, assets: doc.assets, globalLight: doc.globalLight };
        expect(planStack([e], env, `t${id}`, 'c').stages, `${type} -> ${id}`).toHaveLength(0);
        comps().forEach((c, k) => expect(compareImages(shot(c, doc), plain[k], 0).maxDiff, `${type} -> ${id} on ${c.kind}`).toBe(0));
      }
    }
  });
});

describe('adjust pre() outputs are cached', () => {
  for (const type of ['fuLocalAuto', 'fuLocalKey']) {
    it(`${type}: an amount drag reuses the blurred input; a radius change recomputes it`, () => {
      const { doc, layerId } = parityFixture();
      const e = createEffect(type);
      doc.history.push(commands.setEffects(doc, layerId, [e]));
      const cpu = createCompositor('cpu');
      counts.pre = 0;
      cpu.composite(doc);
      expect(counts.pre).toBe(1);
      const before = cpu.readImageData().data.slice();
      for (const a of [0.6, 0.7, 0.8]) {
        doc.history.push(commands.updateEffect(doc, layerId, e.id, { params: { amount: a } }, 'amount'));
        cpu.composite(doc);
      }
      expect(counts.pre).toBe(1);
      expect(Array.from(cpu.readImageData().data)).not.toEqual(Array.from(before));
      doc.history.push(commands.updateEffect(doc, layerId, e.id, { params: { radius: 12 } }));
      cpu.composite(doc);
      expect(counts.pre).toBe(2);
      // Cached and fresh results are identical.
      expect(compareImages(cpu.readImageData(), shot(createCompositor('cpu'), doc), 0).maxDiff).toBe(0);
      if (glAvailable()) {
        const gl = sharedGl() as CompositorLike & { r: { draws: number } };
        gl.composite(doc);
        let d0 = gl.r.draws;
        doc.history.push(commands.updateEffect(doc, layerId, e.id, { params: { amount: 0.3 } }, 'amount2'));
        gl.composite(doc);
        const amountDraws = gl.r.draws - d0;
        d0 = gl.r.draws;
        doc.history.push(commands.updateEffect(doc, layerId, e.id, { params: { radius: 14 } }));
        gl.composite(doc);
        const radiusDraws = gl.r.draws - d0;
        // luma + blur passes are skipped on the amount drag.
        expect(radiusDraws - amountDraws).toBeGreaterThanOrEqual(3);
        expect(compareImages(shot(gl, doc), shot(createCompositor('cpu'), doc), 2).ratio).toBeGreaterThan(0.995);
      }
    });
  }
});
