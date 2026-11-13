// The effect pipeline's building blocks: fused adjust passes, stage caching, the pass runner's
// accessors (bilinear, float fields, 3D LUTs, the shared hash) and the shared distance field.
import { afterAll, describe, expect, it } from 'vitest';
import { commands, createCompositor, createEffect, type CompositorLike } from '@/engine';
import { registerEffect, unregisterEffect } from '@/engine/effects/registry';
import { runFusedCpu, runFusedGl, type FusedItem } from '@/engine/effects/adjust-fused';
import { GlRunner } from '@/engine/effects/gl-runner';
import { runPassesCpu, runPassesGl } from '@/engine/effects/passes';
import { bilinear, fieldAt, lut3, newImg } from '@/engine/effects/img';
import { hash01 } from '@/engine/effects/glsl';
import { layerDistance } from '@/engine/effects/distance';
import { prepare } from '@/engine/effects/stack';
import { LUT_SIZE, type AdjustImpl, type EffectModule, type Img, type Pass } from '@/engine/effects/types';
import { glAvailable, parityFixture, sharedGl } from './effect-parity';

const gl = glAvailable();
const env = { docW: 64, docH: 48, assets: new Map(), globalLight: { angle: 120, altitude: 30 } };

// Test effects: a LUT adjust (gamma), a GLSL adjust (tint), and a counting filter.
const gamma: EffectModule = {
  def: { type: 'tGamma', kind: 'adjust', name: 'Gamma', category: 'Tone', summary: 't', params: [{ key: 'g', label: 'G', kind: 'number', default: 1.6, why: 'test param' }], describe: () => '' },
  impl: {
    kind: 'adjust', prepare: (p) => Number(p.g),
    lut: (g) => {
      const l = new Float32Array(3 * LUT_SIZE);
      // A levels-like straight line per channel (slope below 1, so 8-bit steps never amplify).
      for (let c = 0; c < 3; c++) for (let i = 0; i < LUT_SIZE; i++) l[c * LUT_SIZE + i] = (i / (LUT_SIZE - 1)) * (0.6 + 0.1 * c) / (g as number) + 0.08;
      return l;
    },
  },
};
const tint: EffectModule = {
  def: { type: 'tTint', kind: 'adjust', name: 'Tint', category: 'Colour', summary: 't', params: [], describe: () => '' },
  impl: {
    kind: 'adjust', prepare: () => null,
    cpu(px, n) { for (let i = 0; i < n * 4; i += 4) { px[i] = px[i] * 0.9 + 0.08; px[i + 1] = px[i + 1] * 0.7; px[i + 2] = px[i + 2] * 1.3 - 0.1; } },
    glsl: 'vec3 $apply(vec3 c, float a, ivec2 p) { return vec3(c.r * 0.9 + 0.08, c.g * 0.7, c.b * 1.3 - 0.1); }',
  },
};
const counts: Record<string, number> = {};
function counter(type: string): EffectModule {
  return {
    def: { type, kind: 'filter', name: type, category: 'Blur', summary: 't', params: [{ key: 'k', label: 'K', kind: 'number', default: 1, why: 'test param' }], describe: () => '' },
    impl: {
      kind: 'filter', prepare: (p) => Number(p.k), reach: () => 1, expandsAlpha: () => false,
      passes: (k) => {
        counts[type] = (counts[type] ?? 0) + 1;
        const pass: Pass = {
          name: 'out', inputs: ['src'],
          glsl: 'uniform float u_k; vec4 run(ivec2 p) { return src(p) * u_k; }',
          uniforms: (u) => u.f('u_k', k as number),
          cpu(out, inp) {
            const s = inp.src as Img;
            for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
              const i = ((y + out.y - s.y) * s.w + (x + out.x - s.x)) * 4, o = (y * out.w + x) * 4;
              for (let c = 0; c < 4; c++) out.data[o + c] = s.data[i + c] * (k as number);
            }
          },
        };
        return [pass];
      },
    },
  };
}
registerEffect(gamma);
registerEffect(tint);
registerEffect(counter('tCountA'));
registerEffect(counter('tCountB'));
afterAll(() => { for (const t of ['tGamma', 'tTint', 'tCountA', 'tCountB']) unregisterEffect(t); });

function testImg(): Img {
  const img = newImg(3, 2, 61, 45);
  for (let i = 0; i < 61 * 45; i++) {
    const x = i % 61, y = Math.floor(i / 61);
    img.data[i * 4] = (x * 4) % 256; img.data[i * 4 + 1] = (y * 5) % 256; img.data[i * 4 + 2] = (x * y) % 256;
    img.data[i * 4 + 3] = x < 5 ? 0 : 255 - y * 2;
  }
  return img;
}

function items(types: string[]): FusedItem[] {
  return types.map((t) => {
    const e = createEffect(t);
    const p = prepare(e, (registered[t]) as AdjustImpl, env, 'e');
    return { effect: e, impl: p.impl, state: p.state, lut: p.lut };
  });
}
const registered: Record<string, AdjustImpl> = {
  tGamma: gamma.impl as AdjustImpl, tTint: tint.impl as AdjustImpl,
  invert: { kind: 'adjust', prepare: () => null, cpu(px, n) { for (let i = 0; i < n * 4; i += 4) { px[i] = 1 - px[i]; px[i + 1] = 1 - px[i + 1]; px[i + 2] = 1 - px[i + 2]; } }, glsl: 'vec3 $apply(vec3 c, float a, ivec2 p) { return 1.0 - c; }' },
};

function maxDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

/** Pixels where a and b differ by more than 1 (as a fraction). */
function over1(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1) n++;
  return n / a.length;
}

describe('fused adjust pass', () => {
  const chain = ['tGamma', 'tTint', 'invert', 'tGamma'];

  it('CPU: one fused pass equals the effects applied one by one within 1/255', () => {
    const src = testImg();
    // Two effects (LUT path + code path): one 8-bit rounding apart, so within 1 everywhere.
    const pair = runFusedCpu(src, false, items(['tGamma', 'tTint']), [], false);
    const seq2 = runFusedCpu(runFusedCpu(src, false, items(['tGamma']), [], false), false, items(['tTint']), [], false);
    expect(maxDiff(pair.data, seq2.data)).toBeLessThanOrEqual(1);
    // Four effects: sequential application rounds three more times; fused stays the reference.
    const fused = runFusedCpu(src, false, items(chain), [], false);
    let seq = src;
    for (const t of chain) seq = runFusedCpu(seq, false, items([t]), [], false);
    expect(maxDiff(fused.data, seq.data)).toBeLessThanOrEqual(2);
    expect(over1(fused.data, seq.data)).toBeLessThan(0.01);
    // Transparent pixels stay fully transparent (no colour bleeding).
    for (let i = 3; i < src.data.length; i += 4) if (src.data[i] === 0) expect(fused.data.subarray(i - 3, i + 1).every((v) => v === 0)).toBe(true);
  });

  it.skipIf(!gl)('GL: one fused pass equals sequential passes, and matches the CPU', () => {
    const r = GlRunner.standalone();
    const src = testImg();
    const W = src.w, H = src.h;
    const tex = r.uploadRgba8(W, H, src.data);
    const before = r.draws;
    const fused = runFusedGl(r, { tex, w: W, h: H }, false, items(chain), [], false);
    expect(r.draws - before).toBe(1);
    let cur = { tex, w: W, h: H }, prev = null as null | { target: Parameters<GlRunner['release']>[0] };
    for (const t of chain) {
      const o = runFusedGl(r, cur, false, items([t]), [], false);
      if (prev) r.release(prev.target);
      prev = o;
      cur = o;
    }
    const a = r.read(fused.target), b = r.read((prev as { target: NonNullable<Parameters<GlRunner['release']>[0]> }).target);
    expect(maxDiff(a, b)).toBeLessThanOrEqual(2);
    expect(over1(a, b)).toBeLessThan(0.01);
    const cpu = runFusedCpu({ ...src, x: 0, y: 0 }, false, items(chain), [], false);
    expect(maxDiff(a, cpu.data)).toBeLessThanOrEqual(2);
    r.dispose();
  });

  it('amount mixes each effect with its own input', () => {
    const src = testImg();
    const it = items(['invert']);
    it[0].effect.amount = 0.25;
    const out = runFusedCpu(src, false, it, [], false);
    const i = (10 * 61 + 30) * 4;
    expect(Math.abs(out.data[i] - (src.data[i] * 0.75 + (255 - src.data[i]) * 0.25))).toBeLessThanOrEqual(1);
  });
});

describe('stage cache', () => {
  function run(c: CompositorLike) {
    const { doc, layerId } = parityFixture();
    const a = createEffect('tCountA'), b = createEffect('tCountB'), inv = createEffect('invert');
    doc.history.push(commands.setEffects(doc, layerId, [a, inv, b]));
    counts.tCountA = 0; counts.tCountB = 0;
    c.composite(doc);
    expect([counts.tCountA, counts.tCountB]).toEqual([1, 1]);
    // A drag on the LAST effect reuses everything before it.
    for (const k of [0.9, 0.8, 0.7]) {
      doc.history.push(commands.updateEffect(doc, layerId, b.id, { params: { k } }, 'drag'));
      c.composite(doc);
    }
    expect([counts.tCountA, counts.tCountB]).toEqual([1, 4]);
    // Editing an earlier effect recomputes it and everything after.
    doc.history.push(commands.updateEffect(doc, layerId, a.id, { params: { k: 0.95 } }));
    c.composite(doc);
    expect([counts.tCountA, counts.tCountB]).toEqual([2, 5]);
    // A prop change (opacity) and a re-composite reuse every stage.
    doc.history.push(commands.setProps(doc, layerId, { opacity: 0.5 }));
    c.composite(doc);
    expect([counts.tCountA, counts.tCountB]).toEqual([2, 5]);
    // New pixels invalidate the whole stack.
    doc.emit({ kind: 'pixels', nodeId: layerId, rect: { x: 0, y: 0, w: 4, h: 4 } });
    c.composite(doc);
    expect([counts.tCountA, counts.tCountB]).toEqual([3, 6]);
  }

  it('CPU reuses the stages before the edited effect', () => run(createCompositor('cpu')));
  it.skipIf(!gl)('GL reuses the stages before the edited effect', () => run(sharedGl() as CompositorLike));
});

describe('pass runner accessors agree with the CPU helpers', () => {
  it.skipIf(!gl)('bilinear, float fields with fill, 3D LUT, hash', () => {
    const r = GlRunner.standalone();
    const W = 40, H = 30;
    const src = newImg(0, 0, 8, 6);
    for (let i = 0; i < src.data.length; i++) src.data[i] = (i * 37) % 256;
    const field = { data: new Float32Array(5 * 4 * 2).map((_, i) => i * 0.37 - 3), x: 2, y: 3, w: 5, h: 4, channels: 2 as const, scale: 1, fill: [7, -2, 0, 0] };
    const lut = { size: 3, data: new Float32Array(27 * 3).map((_, i) => ((i * 7) % 11) / 10) };
    const pass: Pass = {
      name: 'out', inputs: ['img', 'fld', 'lut'],
      glsl: `vec4 run(ivec2 p) {
  if (p.y < 10) return img_bl(vec2(p) * 0.37 + vec2(0.2, 0.1));
  if (p.y < 20) { vec4 f = fld(p - ivec2(10, 10)); return vec4(fract(abs(f.x) * 0.1), f.x < 0.0 ? 1.0 : 0.0, fract(abs(f.y) * 0.1), 1.0); }
  vec3 c = lut(vec3(float(p.x) / 39.0, float(p.y - 20) / 9.0, 0.3));
  return vec4(c, hash01(p, 99u));
}`,
      cpu(out) {
        const t = new Float64Array(4);
        for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
          const o = (y * out.w + x) * 4;
          if (y < 10) { bilinear(src, x * 0.37 + 0.2, y * 0.37 + 0.1, t); for (let c = 0; c < 4; c++) out.data[o + c] = t[c] * 255; continue; }
          if (y < 20) {
            const fx = fieldAt(field, x - 10, y - 10, 0), fy = fieldAt(field, x - 10, y - 10, 1);
            const fr = (v: number) => v - Math.floor(v);
            out.data[o] = fr(Math.abs(fx) * 0.1) * 255; out.data[o + 1] = fx < 0 ? 255 : 0; out.data[o + 2] = fr(Math.abs(fy) * 0.1) * 255; out.data[o + 3] = 255;
            continue;
          }
          lut3(lut, x / 39, (y - 20) / 9, 0.3, t);
          out.data[o] = t[0] * 255; out.data[o + 1] = t[1] * 255; out.data[o + 2] = t[2] * 255; out.data[o + 3] = hash01(x, y, 99) * 255;
        }
      },
    };
    const cpu = runPassesCpu([pass], { img: src, fld: field, lut }, { x: 0, y: 0, w: W, h: H }, W, H);
    const glOut = runPassesGl(r, [pass], {
      img: { kind: 'img', tex: r.uploadRgba8(8, 6, src.data), w: 8, h: 6, scale: 1 },
      fld: { kind: 'field', tex: r.uploadFloat(5, 4, 2, field.data), w: 5, h: 4, channels: 2, scale: 1, x: 2, y: 3, fill: field.fill },
      lut: { kind: 'lut3', tex: r.uploadLut3(3, lut.data), size: 3 },
    }, W, H);
    expect(maxDiff(cpu.data, r.read(glOut.target))).toBeLessThanOrEqual(1);
    // The program cache is keyed by source: running again compiles nothing new.
    const n = r.programCount;
    runPassesGl(r, [pass], { img: { kind: 'img', tex: r.uploadRgba8(8, 6, src.data), w: 8, h: 6, scale: 1 }, fld: { kind: 'field', tex: r.uploadFloat(5, 4, 2, field.data), w: 5, h: 4, channels: 2, scale: 1 }, lut: { kind: 'lut3', tex: r.uploadLut3(3, lut.data), size: 3 } }, W, H);
    expect(r.programCount).toBe(n);
    r.dispose();
  });

  it('the shared distance field is exact', () => {
    const a = newImg(0, 0, 20, 20);
    for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) a.data[(y * 20 + x) * 4 + 3] = 255;
    const f = layerDistance(a, 20, 20, 3);
    expect([f.x, f.y, f.w, f.h]).toEqual([2, 2, 16, 16]);
    expect(fieldAt(f, 10, 10, 0)).toBe(5);
    expect(fieldAt(f, 10, 10, 1)).toBe(0);
    expect(fieldAt(f, 2, 10, 1)).toBe(3);
    expect(fieldAt(f, 3, 3, 1)).toBeCloseTo(Math.SQRT2 * 2);
    expect(fieldAt(f, 0, 0, 1)).toBe(1e6);
  });
});
