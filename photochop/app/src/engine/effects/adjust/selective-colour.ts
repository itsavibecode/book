// Selective colour: adds or removes cyan, magenta, yellow and black ink in nine target ranges.
// Target weights (selectiveWeights): reds / greens / blues = max - mid when that channel is the
// largest; cyans / magentas / yellows = mid - min when the opposite channel is the smallest;
// whites = 2 (min - 0.5) above mid grey; blacks = 2 (0.5 - max) below it; neutrals = 1 - (|max -
// 0.5| + |min - 0.5|). Each channel is treated as ink (1 - value): Relative scales the ink already
// there (white stays white), Absolute adds ink outright. Black adds ink to all three channels.
// Keys: '<target><Ink>' with target in SELECTIVE_TARGETS and ink Cyan | Magenta | Yellow | Black,
// e.g. 'redsCyan', 'neutralsBlack'; plus 'method' ('relative' | 'absolute').
import type { EffectParamSpec } from '../../contract';
import { num } from '../common';
import type { EffectModule, Params } from '../types';

export const SELECTIVE_TARGETS = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas', 'whites', 'neutrals', 'blacks'] as const;
const TARGET_LABELS = ['Reds', 'Yellows', 'Greens', 'Cyans', 'Blues', 'Magentas', 'Whites', 'Neutrals', 'Blacks'];
export const SELECTIVE_INKS = ['Cyan', 'Magenta', 'Yellow', 'Black'] as const;

interface S { adj: Float32Array; relative: boolean }

/** The nine target weights of a pixel, in SELECTIVE_TARGETS order, into out[0..8]. */
export function selectiveWeights(r: number, g: number, b: number, out: Float64Array | Float32Array): void {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), md = r + g + b - mx - mn;
  const prim = mx - md, sec = md - mn;
  out[0] = r >= g && r >= b ? prim : 0;
  out[1] = b <= r && b <= g ? sec : 0;
  out[2] = g > r && g >= b ? prim : 0;
  out[3] = r < g && r <= b ? sec : 0;
  out[4] = b > r && b > g ? prim : 0;
  out[5] = g < r && g < b ? sec : 0;
  out[6] = mn > 0.5 ? (mn - 0.5) * 2 : 0;
  out[7] = Math.max(0, 1 - (Math.abs(mx - 0.5) + Math.abs(mn - 0.5)));
  out[8] = mx < 0.5 ? (0.5 - mx) * 2 : 0;
}

/** New value of one channel for one target: ink shift a (-1..1) and black k (-1..1). */
export function selectiveChannel(v: number, a: number, k: number, relative: boolean): number {
  const ink = 1 - v;
  let i1 = relative ? ink + ink * a : ink + a;
  i1 = i1 < 0 ? 0 : i1 > 1 ? 1 : i1;
  let i2 = relative ? i1 + i1 * k : i1 + k;
  i2 = i2 < 0 ? 0 : i2 > 1 ? 1 : i2;
  return 1 - i2;
}

function specs(t: number): EffectParamSpec[] {
  const target = SELECTIVE_TARGETS[t];
  return SELECTIVE_INKS.map((ink) => ({
    key: target + ink, label: ink, kind: 'number', min: -100, max: 100, step: 1, unit: '%', default: 0, group: TARGET_LABELS[t],
    why: ink === 'Black'
      ? `Darkens (positive) or lightens (negative) the ${target} without changing their colour.`
      : `Adds ${ink.toLowerCase()} to the ${target} (positive) or removes it, which pushes them towards ${ink === 'Cyan' ? 'red' : ink === 'Magenta' ? 'green' : 'blue'}.`,
  }));
}

const w9 = new Float64Array(9);

export const selectiveColour: EffectModule = {
  def: {
    type: 'selectiveColour',
    kind: 'adjust',
    name: 'Selective colour',
    category: 'Colour',
    summary: 'Fine-tunes one family of colours (or the whites, greys or blacks) in printing-ink terms, leaving the rest alone.',
    editor: 'selectiveColour',
    params: [
      { key: 'method', label: 'Method', kind: 'select', options: [['relative', 'Relative'], ['absolute', 'Absolute']], default: 'relative', why: 'Relative changes ink in proportion to what is there (gentle, whites stay white); Absolute adds the same amount everywhere in the range (stronger).' },
      ...SELECTIVE_TARGETS.flatMap((_t, i) => specs(i)),
    ],
    describe(p) {
      const n = SELECTIVE_TARGETS.filter((t) => SELECTIVE_INKS.some((k) => num(p, t + k) !== 0)).length;
      return `${n} target${n === 1 ? '' : 's'}, ${p.method === 'absolute' ? 'absolute' : 'relative'}`;
    },
  },
  impl: {
    kind: 'adjust',
    prepare(p: Params): S {
      const adj = new Float32Array(36);
      SELECTIVE_TARGETS.forEach((t, i) => SELECTIVE_INKS.forEach((k, j) => { adj[i * 4 + j] = num(p, t + k) / 100; }));
      return { adj, relative: p.method !== 'absolute' };
    },
    identity: (s: S) => s.adj.every((v) => v === 0),
    cpu(px: Float32Array, n: number, s: S) {
      const adj = s.adj, rel = s.relative;
      for (let i = 0; i < n * 4; i += 4) {
        const r = px[i], g = px[i + 1], b = px[i + 2];
        selectiveWeights(r, g, b, w9);
        let dr = 0, dg = 0, db = 0;
        for (let t = 0; t < 9; t++) {
          const w = w9[t];
          if (w <= 0) continue;
          const o = t * 4, k = adj[o + 3];
          dr += w * (selectiveChannel(r, adj[o], k, rel) - r);
          dg += w * (selectiveChannel(g, adj[o + 1], k, rel) - g);
          db += w * (selectiveChannel(b, adj[o + 2], k, rel) - b);
        }
        px[i] = r + dr; px[i + 1] = g + dg; px[i + 2] = b + db;
      }
    },
    glsl: /* glsl */ `
uniform vec4 $adj[9];
uniform int $rel;
vec3 $ch(vec3 v, vec4 a) {
  vec3 ink = 1.0 - v;
  vec3 i1 = clamp($rel == 1 ? ink + ink * a.xyz : ink + a.xyz, 0.0, 1.0);
  vec3 i2 = clamp($rel == 1 ? i1 + i1 * a.w : i1 + a.w, 0.0, 1.0);
  return 1.0 - i2;
}
vec3 $apply(vec3 c, float a, ivec2 p) {
  float r = c.r, g = c.g, b = c.b;
  float mx = max(r, max(g, b)), mn = min(r, min(g, b)), md = r + g + b - mx - mn;
  float prim = mx - md, sec = md - mn;
  float w[9];
  w[0] = r >= g && r >= b ? prim : 0.0;
  w[1] = b <= r && b <= g ? sec : 0.0;
  w[2] = g > r && g >= b ? prim : 0.0;
  w[3] = r < g && r <= b ? sec : 0.0;
  w[4] = b > r && b > g ? prim : 0.0;
  w[5] = g < r && g < b ? sec : 0.0;
  w[6] = mn > 0.5 ? (mn - 0.5) * 2.0 : 0.0;
  w[7] = max(0.0, 1.0 - (abs(mx - 0.5) + abs(mn - 0.5)));
  w[8] = mx < 0.5 ? (0.5 - mx) * 2.0 : 0.0;
  vec3 d = vec3(0.0);
  for (int t = 0; t < 9; t++) {
    if (w[t] > 0.0) d += w[t] * ($ch(c, $adj[t]) - c);
  }
  return c + d;
}
`,
    uniforms(s: S, u) { u.v4v('$adj', s.adj); u.i('$rel', s.relative ? 1 : 0); },
  },
};
