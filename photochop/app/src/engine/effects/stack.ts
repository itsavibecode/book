// Turns a node's effect list into stages, the same way for the CPU and GL paths:
//  - consecutive adjust effects fuse into one stage (an adjust with pre() starts a new one),
//  - every filter is its own stage,
//  - styles are pulled out and sorted by Photoshop's fixed order (reverse list order within one
//    style, so the instance listed first is drawn on top).
// Each stage carries a key = content key + every effect up to and including it, so a slider drag
// on effect k only invalidates stage k onwards (the cache reuses the outputs before it).
import type { Effect } from '../types';
import { getImpl } from './registry';
import { LUT_SIZE, type AdjustImpl, type EffectEnv, type FilterImpl, type StyleImpl } from './types';

export interface Prepared<I> { effect: Effect; impl: I; state: unknown; lut: Float32Array | null }

export type Stage =
  | { kind: 'fused'; items: Array<Prepared<AdjustImpl>>; key: string }
  | { kind: 'filter'; item: Prepared<FilterImpl>; key: string };

export interface StackPlan {
  stages: Stage[];
  styles: Array<Prepared<StyleImpl>>;
  /** Key of the content after every stage (the input of the styles). */
  contentKey: string;
  /** Key covering the styles too (the layer's whole result). */
  styleKey: string;
}

const paramJson = new WeakMap<object, string>();

/** Stable signature of one effect's settings (params JSON is memoised per params object). */
export function effectSig(e: Effect): string {
  let j = paramJson.get(e.params);
  if (j === undefined) { j = JSON.stringify(e.params); paramJson.set(e.params, j); }
  return `${e.type}:${e.amount}:${j}`;
}

interface Memo { sig: string; env: string; state: unknown; lut: Float32Array | null }
const memo = new WeakMap<Effect, Memo>();

/** impl.prepare (and impl.lut) once per settings change; envKey changes with assets or global light. */
export function prepare<I extends AdjustImpl | FilterImpl | StyleImpl>(e: Effect, impl: I, env: EffectEnv, envKey: string): Prepared<I> {
  const sig = effectSig(e);
  let m = memo.get(e);
  if (!m || m.sig !== sig || m.env !== envKey) {
    const state = impl.prepare(e.params, env);
    let lut: Float32Array | null = null;
    if (impl.kind === 'adjust' && impl.lut) {
      lut = impl.lut(state);
      if (lut.length !== 3 * LUT_SIZE) throw new Error(`Adjust effect '${e.type}' returned a LUT of ${lut.length} floats, expected ${3 * LUT_SIZE}`);
    }
    m = { sig, env: envKey, state, lut };
    memo.set(e, m);
  }
  return { effect: e, impl, state: m.state, lut: m.lut };
}

function active(e: Effect): boolean {
  return e.enabled && e.amount > 0;
}

/** False when an asset the effect declares (aux) is missing or of the wrong kind: it is then skipped. */
function assetsPresent(p: Prepared<AdjustImpl | FilterImpl | StyleImpl>, env: EffectEnv): boolean {
  const decls = p.impl.aux?.(p.state, env);
  if (!decls) return true;
  for (const d of decls) {
    if (d.kind !== 'asset') continue;
    const a = env.assets.get(d.id);
    if (!a || (d.assetKind && a.kind !== d.assetKind)) return false;
  }
  return true;
}

/**
 * Plan for a list of effects. contentKey identifies the input pixels (null = never cache, e.g. an
 * adjustment layer's backdrop). Unknown and disabled effects, amount 0 and identity settings are skipped.
 */
export function planStack(effects: readonly Effect[], env: EffectEnv, envKey: string, contentKey: string): StackPlan {
  const stages: Stage[] = [];
  const styles: Array<Prepared<StyleImpl>> = [];
  let key = contentKey;
  let fused: Array<Prepared<AdjustImpl>> | null = null;
  const closeFused = () => {
    if (fused && fused.length) stages.push({ kind: 'fused', items: fused, key });
    fused = null;
  };
  for (const e of effects) {
    if (!active(e)) continue;
    const impl = getImpl(e.type);
    if (!impl) continue;
    if (impl.kind === 'style') {
      const p = prepare(e, impl, env, envKey);
      if (!impl.identity?.(p.state) && assetsPresent(p, env)) styles.push(p);
      continue;
    }
    if (impl.kind === 'adjust') {
      const p = prepare(e, impl, env, envKey);
      if (impl.identity?.(p.state) || !assetsPresent(p, env)) continue;
      if (impl.pre && fused) closeFused();
      if (!fused) fused = [];
      fused.push(p);
      key = `${key}|${effectSig(e)}`;
      continue;
    }
    const p = prepare(e, impl, env, envKey);
    if (impl.identity?.(p.state) || !assetsPresent(p, env)) continue;
    closeFused();
    key = `${key}|${effectSig(e)}`;
    stages.push({ kind: 'filter', item: p, key });
  }
  closeFused();
  // Sort by Photoshop order, bottom to top. Instances of one style draw in reverse list order, so
  // index 0 (the top of the UI list) ends up on top, as in Photoshop.
  const order = styles.map((s, i) => ({ s, i })).sort((a, b) => a.s.impl.order - b.s.impl.order || b.i - a.i).map((x) => x.s);
  let styleKey = key;
  for (const s of order) styleKey = `${styleKey}|${effectSig(s.effect)}`;
  return { stages, styles: order, contentKey: key, styleKey };
}

/** Furthest any adjust or filter stage can move content (for CPU dirty rects and regions). */
export function stagesReach(plan: StackPlan): number {
  let r = 0;
  for (const s of plan.stages) {
    if (s.kind === 'filter') r += s.item.impl.reach(s.item.state);
    else for (const it of s.items) r += it.impl.reach?.(it.state) ?? 0;
  }
  return r;
}

export function stylesReach(plan: StackPlan): number {
  let r = 0;
  for (const s of plan.styles) r = Math.max(r, s.impl.reach(s.state));
  return r;
}

/** True when the plan does anything (otherwise the compositor draws the content as before). */
export function planIsEmpty(plan: StackPlan): boolean {
  return plan.stages.length === 0 && plan.styles.length === 0;
}
