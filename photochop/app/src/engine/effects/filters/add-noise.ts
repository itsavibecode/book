// Add noise: seeded grain from the shared integer hash (glsl.ts), so the CPU and GL produce the
// same pattern, and undo, export and the screen always match. Uniform noise spreads evenly over
// +-amount / 2; Gaussian uses Box-Muller on two hashes (sigma = amount / 4). Applied to straight
// colour and premultiplied again, so alpha is kept and transparent pixels stay transparent.
import { num } from '../common';
import { hash01 } from '../glsl';
import type { EffectModule, Params, Pass } from '../types';
import { clampNum, fmt, img, intParam, pick, putStraight } from './_shared';

type Dist = 'uniform' | 'gaussian';
interface State { amount: number; dist: Dist; mono: boolean; seed: number }

/**
 * The noise value for channel c at document pixel (x, y): the pure maths both paths share (the
 * unit tests check it is stable). Seeds: seed * 8 + 2c and + 1 (mono uses channel 0 for all).
 */
export function noiseAt(x: number, y: number, c: number, s: State): number {
  const base = (s.seed * 8 + 2 * (s.mono ? 0 : c)) >>> 0;
  const h1 = hash01(x, y, base);
  if (s.dist === 'uniform') return (h1 - 0.5) * s.amount;
  const h2 = hash01(x, y, base + 1);
  return Math.sqrt(-2 * Math.log(1 - h1)) * Math.cos(2 * Math.PI * h2) * s.amount * 0.25;
}

function noisePass(s: State): Pass {
  return {
    name: 'noisy', inputs: ['src'],
    glsl: `uniform float u_amount;
uniform uint u_base;
uniform int u_gauss;
uniform int u_mono;
float noise(ivec2 p, uint seed) {
  float h1 = hash01(p, seed);
  if (u_gauss == 0) return (h1 - 0.5) * u_amount;
  float h2 = hash01(p, seed + 1u);
  return sqrt(-2.0 * log(1.0 - h1)) * cos(6.283185307179586 * h2) * u_amount * 0.25;
}
vec4 run(ivec2 p) {
  vec4 c = src(p);
  if (c.a <= 0.0) return vec4(0.0);
  vec3 s = clamp(c.rgb / c.a, 0.0, 1.0);
  float n0 = noise(p, u_base);
  vec3 n = u_mono == 1 ? vec3(n0) : vec3(n0, noise(p, u_base + 2u), noise(p, u_base + 4u));
  return vec4(clamp(s + n, 0.0, 1.0) * c.a, c.a);
}`,
    uniforms(u) { u.f('u_amount', s.amount); u.ui('u_base', (s.seed * 8) >>> 0); u.i('u_gauss', s.dist === 'gaussian' ? 1 : 0); u.i('u_mono', s.mono ? 1 : 0); },
    cpu(out, inp) {
      const S = img(inp, 'src'), d = S.data, od = out.data;
      for (let y = 0; y < out.h; y++) {
        const gy = y + out.y, ly = gy - S.y;
        if (ly < 0 || ly >= S.h) continue;
        for (let x = 0, o = y * out.w * 4; x < out.w; x++, o += 4) {
          const gx = x + out.x, lx = gx - S.x;
          if (lx < 0 || lx >= S.w) continue;
          const i = (ly * S.w + lx) * 4, a = d[i + 3];
          if (a === 0) continue;
          const n0 = noiseAt(gx, gy, 0, s);
          const n1 = s.mono ? n0 : noiseAt(gx, gy, 1, s), n2 = s.mono ? n0 : noiseAt(gx, gy, 2, s);
          putStraight(od, o, Math.min(1, d[i] / a) + n0, Math.min(1, d[i + 1] / a) + n1, Math.min(1, d[i + 2] / a) + n2, a);
        }
      }
    },
  };
}

export function prepareNoise(p: Params): State {
  return {
    amount: clampNum(p, 'amount', 12, 0, 100) / 100,
    dist: pick(p, 'distribution', ['uniform', 'gaussian'] as const, 'gaussian'),
    mono: p.mono === true,
    seed: intParam(p, 'seed', 1, 0, 99999),
  };
}

export const addNoise: EffectModule = {
  def: {
    type: 'addNoise', kind: 'filter', name: 'Add noise', category: 'Noise',
    summary: 'Adds film or sensor grain; hides banding in smooth gradients and makes retouched areas match the rest.',
    params: [
      { key: 'amount', label: 'Amount', kind: 'number', min: 0, max: 100, step: 0.5, unit: '%', default: 12, why: 'Strength of the grain. A few percent hides banding; heavy amounts look like high-ISO film.' },
      {
        key: 'distribution', label: 'Distribution', kind: 'select', default: 'gaussian', options: [['uniform', 'Uniform'], ['gaussian', 'Gaussian']],
        why: 'Gaussian grain is mostly subtle with occasional strong specks, like film; uniform grain is flatter and more even.',
      },
      { key: 'mono', label: 'Monochromatic', kind: 'bool', default: false, why: 'Grey grain changes only brightness, like black and white film; off adds coloured speckles like a phone sensor.' },
      { key: 'seed', label: 'Seed', kind: 'number', min: 0, max: 99999, step: 1, default: 1, why: 'Picks a different but repeatable grain pattern; the same seed always gives the same grain.' },
    ],
    describe: (p) => `${fmt(num(p, 'amount'))}%${p.mono === true ? ', mono' : ''}`,
  },
  impl: {
    kind: 'filter',
    prepare: (p: Params): State => prepareNoise(p),
    identity: (s: State) => s.amount === 0,
    reach: () => 0,
    expandsAlpha: () => false,
    passes: (s: State) => [noisePass(s)],
  },
};
