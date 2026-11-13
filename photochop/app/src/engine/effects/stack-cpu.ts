// Runs one node's effect stack on the CPU: stages (fused adjusts, filters) with per-stage caching,
// then styles (shared distance field, under pictures, body = content x fill with over-styles).
// Mirrors stack-gl.ts step for step.
import type { Effect, Rect } from '../types';
import { blendIndex, blendPixel } from '../compositor/blend';
import { rectIntersect } from '../util';
import { runFusedCpu } from './adjust-fused';
import { auxAllCpu } from './aux-inputs';
import type { EffectCache, NodeEntry } from './cache';
import { layerDistance } from './distance';
import { newImg, premultiply, unpremultiply } from './img';
import { runPassesCpu } from './passes';
import { planIsEmpty, planStack, type StackPlan } from './stack';
import type { EffectEnv, Img, PassInputs } from './types';

export interface CpuStyleLayer { img: Img; mode: number; amount: number }

export interface CpuFx {
  /** Content after the adjust and filter stages (before fill opacity). */
  content: Img;
  premul: boolean;
  /** Under-style pictures (straight RGBA8) in drawing order. */
  under: CpuStyleLayer[];
  /** Straight content x fill with over-styles drawn on; null when the stack has no styles. */
  body: Img | null;
}

export interface FxOptions {
  env: EffectEnv;
  envKey: string;
  nodeId: string;
  /** Identifies the content pixels; null disables caching (adjustment layers). */
  contentKey: string | null;
  fill: number;
}

export function expandRegion(r: Rect, by: number, env: EffectEnv): Rect {
  const doc = { x: 0, y: 0, w: env.docW, h: env.docH };
  if (!Number.isFinite(by)) return doc;
  const e = Math.ceil(Math.max(0, by));
  return rectIntersect({ x: r.x - e, y: r.y - e, w: r.w + 2 * e, h: r.h + 2 * e }, doc) ?? { x: r.x, y: r.y, w: 0, h: 0 };
}

function asPremul(img: Img, premul: boolean): Img {
  return premul ? img : premultiply(img, newImg(img.x, img.y, img.w, img.h, img.scale));
}

function asStraight(img: Img, premul: boolean): Img {
  return premul ? unpremultiply(img, newImg(img.x, img.y, img.w, img.h, img.scale)) : img;
}

let nonce = 0;

/** null when the stack does nothing (the caller draws the content directly). */
export function runEffectsCpu(effects: readonly Effect[], content: () => Img, o: FxOptions, cache: EffectCache<Img> | null): CpuFx | null {
  const plan = planStack(effects, o.env, o.envKey, o.contentKey ?? `nocache${nonce++}`);
  if (planIsEmpty(plan)) return null;
  const useCache = cache && o.contentKey !== null ? cache : null;
  const entry = useCache ? useCache.use(o.nodeId) : null;
  try {
    let cur: Img | null = null;
    let premul = false;
    let missed = false;
    for (let i = 0; i < plan.stages.length; i++) {
      const st = plan.stages[i];
      const hit = !missed && entry ? entry.stages[i] : undefined;
      if (hit && hit.key === st.key) {
        cur = hit.buf;
        premul = hit.premul;
        continue;
      }
      if (!missed) {
        missed = true;
        if (entry && useCache) useCache.truncate(entry, i);
      }
      if (!cur) { cur = content(); premul = false; }
      const nextIsFilter = plan.stages[i + 1]?.kind === 'filter';
      if (st.kind === 'fused') {
        const inputs: PassInputs[] = [];
        let srcP: Img | null = null;
        for (const it of st.items) {
          const aux = auxAllCpu(it.impl.aux?.(it.state, o.env), o.env) ?? {};
          const pre = it.impl.pre?.(it.state, o.env);
          if (pre && pre.length) {
            if (!srcP) srcP = asPremul(cur, premul);
            const last = runPassesCpu(pre, { src: srcP, ...aux }, cur, o.env.docW, o.env.docH);
            inputs.push({ ...aux, [pre[pre.length - 1].name]: last });
          } else {
            inputs.push(aux);
          }
        }
        cur = runFusedCpu(cur, premul, st.items, inputs, nextIsFilter);
        premul = nextIsFilter;
      } else {
        const it = st.item;
        const aux = auxAllCpu(it.impl.aux?.(it.state, o.env), o.env);
        if (aux) {
          const reach = it.impl.expandsAlpha(it.state) ? it.impl.reach(it.state) : 0;
          const region = expandRegion(cur, reach, o.env);
          cur = runPassesCpu(it.impl.passes(it.state, o.env), { src: asPremul(cur, premul), ...aux }, region, o.env.docW, o.env.docH);
          premul = true;
        }
      }
      if (entry) entry.stages[i] = { key: st.key, buf: cur, premul, bytes: cur.data.length };
    }
    if (!cur) { cur = content(); premul = false; }
    if (plan.styles.length === 0) return { content: cur, premul, under: [], body: null };
    return runStylesCpu(plan, cur, premul, o, entry, useCache);
  } finally {
    useCache?.unpin(o.nodeId);
  }
}

function runStylesCpu(plan: StackPlan, cur: Img, premul: boolean, o: FxOptions, entry: NodeEntry<Img> | null,
  cache: EffectCache<Img> | null): CpuFx {
  const key = `${plan.styleKey}|fill${o.fill}`;
  if (entry?.styled && entry.styled.key === key) return entry.styled.value as CpuFx;
  const env = o.env;
  const srcP = asPremul(cur, premul);
  const inputs: PassInputs = { src: srcP };
  let maxReach = 0;
  for (const s of plan.styles) maxReach = Math.max(maxReach, s.impl.reach(s.state));
  if (plan.styles.some((s) => s.impl.usesDistance?.(s.state))) {
    let dist = entry?.dist && entry.dist.key === plan.contentKey ? entry.dist.value : null;
    if (!dist) {
      dist = layerDistance(srcP, env.docW, env.docH, maxReach + 2);
      if (entry && cache) cache.setDist(entry, { key: plan.contentKey, value: dist, bytes: (dist as { data: Float32Array }).data.byteLength });
    }
    inputs.dist = dist as PassInputs[string];
  }
  const under: CpuStyleLayer[] = [];
  const over: CpuStyleLayer[] = [];
  let bodyRegion: Rect = { x: cur.x, y: cur.y, w: cur.w, h: cur.h };
  for (const s of plan.styles) {
    const aux = auxAllCpu(s.impl.aux?.(s.state, env), env);
    if (!aux) continue;
    const region = expandRegion(cur, s.impl.reach(s.state), env);
    const img = runPassesCpu(s.impl.passes(s.state, env), { ...inputs, ...aux }, region, env.docW, env.docH);
    const layer = { img, mode: blendIndex(s.impl.blend(s.state)), amount: s.effect.amount };
    if (s.impl.placement === 'under') under.push(layer);
    else {
      over.push(layer);
      bodyRegion = unionRect(bodyRegion, region);
    }
  }
  const body = newImg(bodyRegion.x, bodyRegion.y, bodyRegion.w, bodyRegion.h);
  const straight = asStraight(cur, premul);
  drawScaled(body, straight, o.fill);
  for (const l of over) drawStyle(body, l);
  const fx: CpuFx = { content: cur, premul, under, body };
  if (entry && cache) {
    let bytes = body.data.length;
    for (const u of under) bytes += u.img.data.length;
    cache.setStyled(entry, { key, value: fx, bytes });
  }
  return fx;
}

function unionRect(a: Rect, b: Rect): Rect {
  if (b.w <= 0 || b.h <= 0) return a;
  if (a.w <= 0 || a.h <= 0) return b;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** dst = src with alpha x k (straight), over the overlap. */
function drawScaled(dst: Img, src: Img, k: number): void {
  const x0 = Math.max(dst.x, src.x), x1 = Math.min(dst.x + dst.w, src.x + src.w);
  const y0 = Math.max(dst.y, src.y), y1 = Math.min(dst.y + dst.h, src.y + src.h);
  for (let y = y0; y < y1; y++) {
    let si = ((y - src.y) * src.w + (x0 - src.x)) * 4, di = ((y - dst.y) * dst.w + (x0 - dst.x)) * 4;
    for (let x = x0; x < x1; x++, si += 4, di += 4) {
      const a = src.data[si + 3];
      if (a === 0) continue;
      dst.data[di] = src.data[si]; dst.data[di + 1] = src.data[si + 1]; dst.data[di + 2] = src.data[si + 2];
      dst.data[di + 3] = k === 1 ? a : (a / 255) * k * 255;
    }
  }
}

/** Blends a straight style picture onto the body with the style's mode and amount. */
function drawStyle(body: Img, l: CpuStyleLayer): void {
  const s = l.img;
  const x0 = Math.max(body.x, s.x), x1 = Math.min(body.x + body.w, s.x + s.w);
  const y0 = Math.max(body.y, s.y), y1 = Math.min(body.y + body.h, s.y + s.h);
  for (let y = y0; y < y1; y++) {
    let si = ((y - s.y) * s.w + (x0 - s.x)) * 4, di = ((y - body.y) * body.w + (x0 - body.x)) * 4;
    for (let x = x0; x < x1; x++, si += 4, di += 4) {
      const a = s.data[si + 3];
      if (a === 0) continue;
      blendPixel(body.data, di, s.data[si] / 255, s.data[si + 1] / 255, s.data[si + 2] / 255, (a / 255) * l.amount, l.mode, x, y);
    }
  }
}

/** The layer's look on its own (under-styles then body), straight, for renderNodeWithEffects and baking. */
export function flattenFx(fx: CpuFx, fill: number): Img {
  let r: Rect = { x: fx.content.x, y: fx.content.y, w: fx.content.w, h: fx.content.h };
  for (const u of fx.under) r = unionRect(r, u.img);
  if (fx.body) r = unionRect(r, fx.body);
  const out = newImg(r.x, r.y, r.w, r.h);
  for (const u of fx.under) drawStyle(out, u);
  if (fx.body) drawStyle(out, { img: fx.body, mode: 0, amount: 1 });
  else drawStyle(out, { img: asStraight(fx.content, fx.premul), mode: 0, amount: fill });
  return out;
}
