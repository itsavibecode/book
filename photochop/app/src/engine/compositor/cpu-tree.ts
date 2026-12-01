// CPU compositing of a node tree with live effects (order of operations: spec A2):
//   content -> adjust and filter effects -> fill opacity -> styles (under into the backdrop, over
//   onto the content) -> mask -> clipping -> opacity and blend.
// Nodes without effects take the 0.1.0 path unchanged (tile surfaces blended straight in), so
// documents without effects composite byte for byte as before. gl-tree.ts mirrors this file.
import type { DocumentLike } from '../contract';
import { TILE, type AdjustmentNode, type AnyNode, type Mask, type NodeId, type Rect } from '../types';
import { nodeDocBounds } from '../document';
import { rectIntersect } from '../util';
import { blendIndex } from './blend';
import { blendAdjust, blendLayer, blendSurface, type ClipSurface } from './cpu-blend';
import { ContentCache, sharedContentCache, type Surface } from './content';
import { planChildren, type DrawItem } from './plan';
import { ContentVersions, EffectCache } from '../effects/cache';
import { fillKey, renderFill } from '../effects/fill';
import { copyInto, newImg } from '../effects/img';
import { flattenFx, runEffectsCpu, type CpuFx } from '../effects/stack-cpu';
import type { EffectEnv, Img } from '../effects/types';

/** Scratch buffers reused between composites, keyed by role and nesting depth. */
export class ScratchPool {
  private bufs = new Map<number, Uint8ClampedArray>();
  get(key: number, len: number): Uint8ClampedArray {
    let b = this.bufs.get(key);
    if (!b || b.length !== len) {
      b = new Uint8ClampedArray(len);
      this.bufs.set(key, b);
    }
    return b;
  }
  clear(): void {
    this.bufs.clear();
  }
}

/** Scratch keys: groups use `depth`, clipping runs RUN + depth and CLIP + depth. */
const RUN = 512, CLIP = 768;

export interface CpuContext {
  cache: ContentCache;
  pool: ScratchPool;
  /** Supplies size, assets and global light to effects. Without a document, effects are skipped. */
  doc: DocumentLike | null;
  /** Compare mode: draw without effects, styles and adjustment layers. */
  compare: boolean;
  /** Interactive quality: filter and style stages at half resolution (CPU drags). */
  interactive: boolean;
  fx: EffectCache<Img>;
  versions: ContentVersions;
  fills: Map<NodeId, { key: string; img: Img }>;
}

export function createCpuContext(cache: ContentCache = sharedContentCache, doc: DocumentLike | null = null): CpuContext {
  return { cache, pool: new ScratchPool(), doc, compare: false, interactive: false, fx: new EffectCache<Img>(() => undefined), versions: new ContentVersions(), fills: new Map() };
}

export function envOf(ctx: CpuContext): EffectEnv | null {
  const d = ctx.doc;
  return d ? { docW: d.width, docH: d.height, assets: d.assets, globalLight: d.globalLight } : null;
}

export function clearRegion(s: Surface, r: Rect): void {
  const x0 = Math.max(r.x, s.x), x1 = Math.min(r.x + r.w, s.x + s.w);
  const y0 = Math.max(r.y, s.y), y1 = Math.min(r.y + r.h, s.y + s.h);
  if (x1 <= x0 || y1 <= y0) return;
  for (let y = y0; y < y1; y++) {
    const i = ((y - s.y) * s.w + (x0 - s.x)) * 4;
    s.data.fill(0, i, i + (x1 - x0) * 4);
  }
}

function copyRegion(dst: Surface, src: Surface, r: Rect): void {
  const x0 = Math.max(r.x, src.x, dst.x), x1 = Math.min(r.x + r.w, src.x + src.w, dst.x + dst.w);
  const y0 = Math.max(r.y, src.y, dst.y), y1 = Math.min(r.y + r.h, src.y + src.h, dst.y + dst.h);
  for (let y = y0; y < y1; y++) {
    const s = ((y - src.y) * src.w + (x0 - src.x)) * 4;
    dst.data.set(src.data.subarray(s, s + (x1 - x0) * 4), ((y - dst.y) * dst.w + (x0 - dst.x)) * 4);
  }
}

export function effectiveMask(node: AnyNode): Mask | null {
  return node.mask && node.maskEnabled ? node.mask : null;
}

function fillImage(node: Extract<AnyNode, { type: 'fill' }>, ctx: CpuContext): Img | null {
  const d = ctx.doc;
  if (!d) return null;
  const key = fillKey(node.fill, d.width, d.height, d.assets);
  const hit = ctx.fills.get(node.id);
  if (hit && hit.key === key) return hit.img;
  const img = renderFill(node.fill, d.width, d.height, d.assets);
  ctx.fills.set(node.id, { key, img });
  return img;
}

/** The surfaces that make up a non-group node's content, filtered to those touching region. */
export function nodeSurfaces(node: AnyNode, region: Rect, ctx: CpuContext): Surface[] {
  if (node.type === 'raster') {
    const out: Surface[] = [];
    const nx = Math.round(node.x), ny = Math.round(node.y);
    node.tiles.forEach((buf, tx, ty) => {
      const x = nx + tx * TILE, y = ny + ty * TILE;
      if (x >= region.x + region.w || y >= region.y + region.h || x + TILE <= region.x || y + TILE <= region.y) return;
      out.push({ data: buf, x, y, w: TILE, h: TILE });
    });
    return out;
  }
  if (node.type === 'text' || node.type === 'shape') {
    const s = ctx.cache.surface(node);
    return s ? [s] : [];
  }
  if (node.type === 'fill') {
    const img = fillImage(node, ctx);
    return img ? [img] : [];
  }
  return [];
}

/** A node's content (before effects) as one straight image covering its bounds inside the document. */
function contentImg(node: AnyNode, ctx: CpuContext, depth: number, env: EffectEnv): Img {
  const doc = { x: 0, y: 0, w: env.docW, h: env.docH };
  const b = nodeDocBounds(node, env.docW, env.docH);
  const r = (b && rectIntersect(b, doc)) ?? { x: 0, y: 0, w: 0, h: 0 };
  const img = newImg(r.x, r.y, r.w, r.h);
  if (r.w === 0) return img;
  if (node.type === 'group') compositeChildren(node.children, img, r, ctx, depth + 1);
  else for (const s of nodeSurfaces(node, r, ctx)) copyInto(img, s);
  return img;
}

/** The node's effect results, or null when it has no live effects (or in compare mode). */
export function layerFx(node: AnyNode, ctx: CpuContext, depth: number): CpuFx | null {
  if (ctx.compare || node.effects.length === 0 || node.type === 'adjustment') return null;
  const env = envOf(ctx);
  if (!env) return null;
  return runEffectsCpu(node.effects, () => contentImg(node, ctx, depth, env), {
    env, envKey: ctx.versions.envKey, nodeId: node.id, contentKey: ctx.versions.contentKey(node), fill: node.fillOpacity,
    interactive: ctx.interactive,
  }, ctx.fx);
}

export function compositeChildren(children: AnyNode[], dst: Surface, region: Rect, ctx: CpuContext, depth: number): void {
  for (const it of planChildren(children, ctx.compare)) {
    const n = it.base;
    if (it.members.length === 0 || n.type === 'adjustment') {
      drawNode(n, dst, region, ctx, depth, n.opacity, effectiveMask(n), blendIndex(n.blend));
      // An adjustment layer cannot be a clipping base: its clipped layers draw as ordinary ones.
      for (const m of it.members) drawNode(m, dst, region, ctx, depth, m.opacity, effectiveMask(m), blendIndex(m.blend));
    } else {
      drawRun(it, dst, region, ctx, depth);
    }
  }
}

/** Draws one node's whole look into dst with the given opacity, mask, mode and optional clip. */
export function drawNode(node: AnyNode, dst: Surface, region: Rect, ctx: CpuContext, depth: number,
  opacity: number, mask: Mask | null, mode: number, clip: ClipSurface | null = null): void {
  if (node.type === 'adjustment') {
    drawAdjustment(node, dst, region, ctx, opacity, mask, mode, clip);
    return;
  }
  const fx = layerFx(node, ctx, depth);
  if (!fx) {
    const k = opacity * node.fillOpacity;
    if (node.type === 'group') {
      // Groups are isolated: children composite into a transparent scratch, which then blends as one layer.
      const scratch: Surface = { data: ctx.pool.get(depth, dst.data.length), x: dst.x, y: dst.y, w: dst.w, h: dst.h };
      clearRegion(scratch, region);
      compositeChildren(node.children, scratch, region, ctx, depth + 1);
      blendLayer(dst, scratch, region, k, mask, mode, false, clip);
      return;
    }
    for (const s of nodeSurfaces(node, region, ctx)) blendLayer(dst, s, region, k, mask, mode, false, clip);
    return;
  }
  for (const u of fx.under) blendLayer(dst, u.img, region, opacity * u.amount, mask, u.mode, false, clip);
  if (fx.body) blendLayer(dst, fx.body, region, opacity, mask, mode, false, clip);
  else blendLayer(dst, fx.content, region, opacity * node.fillOpacity, mask, mode, fx.premul, clip);
}

/** A clipping run (plan.ts): base into a buffer, members clipped to the base, buffer into dst. */
function drawRun(it: DrawItem, dst: Surface, region: Rect, ctx: CpuContext, depth: number): void {
  const base = it.base;
  const mask = effectiveMask(base);
  const run: Surface = { data: ctx.pool.get(RUN + depth, dst.data.length), x: dst.x, y: dst.y, w: dst.w, h: dst.h };
  const clip: Surface = { data: ctx.pool.get(CLIP + depth, dst.data.length), x: dst.x, y: dst.y, w: dst.w, h: dst.h };
  clearRegion(run, region);
  clearRegion(clip, region);
  const fx = layerFx(base, ctx, depth);
  if (fx) {
    for (const u of fx.under) blendLayer(dst, u.img, region, base.opacity * u.amount, mask, u.mode, false, null);
    blendLayer(clip, fx.content, region, 1, mask, 0, fx.premul, null);
    if (fx.body) blendLayer(run, fx.body, region, 1, mask, 0, false, null);
    else blendLayer(run, fx.content, region, base.fillOpacity, mask, 0, fx.premul, null);
  } else {
    // The clip alpha is the base's content times its mask; the run starts as that times fill.
    drawNode({ ...base, fillOpacity: 1 } as AnyNode, clip, region, ctx, depth, 1, mask, 0);
    if (base.fillOpacity === 1) copyRegion(run, clip, region);
    else drawNode(base, run, region, ctx, depth, 1, mask, 0);
  }
  for (const m of it.members) drawNode(m, run, region, ctx, depth, m.opacity, effectiveMask(m), blendIndex(m.blend), clip);
  blendSurface(dst, run, region, base.opacity, null, blendIndex(base.blend));
}

/** Adjustment layer: its effect applied to the backdrop so far, mixed back through mask, opacity, mode, clip. */
function drawAdjustment(node: AdjustmentNode, dst: Surface, region: Rect, ctx: CpuContext,
  opacity: number, mask: Mask | null, mode: number, clip: ClipSurface | null): void {
  const env = envOf(ctx);
  if (!env || ctx.compare) return;
  const r = rectIntersect(region, { x: dst.x, y: dst.y, w: dst.w, h: dst.h });
  if (!r) return;
  const input = newImg(r.x, r.y, r.w, r.h);
  copyInto(input, dst);
  const fx = runEffectsCpu([node.effect, ...node.effects], () => input, {
    env, envKey: ctx.versions.envKey, nodeId: node.id, contentKey: null, fill: 1, interactive: ctx.interactive,
  }, null);
  if (!fx) return;
  blendAdjust(dst, fx.body ?? fx.content, region, opacity, mask, mode, fx.body ? false : fx.premul, clip);
}

/** Node content alone (no own opacity, blend, mask or effects) into a fresh surface covering region. */
export function renderContent(node: AnyNode, region: Rect, ctx: CpuContext): Surface {
  const dst: Surface = { data: new Uint8ClampedArray(region.w * region.h * 4), x: region.x, y: region.y, w: region.w, h: region.h };
  if (node.type === 'group') compositeChildren(node.children, dst, region, ctx, 1);
  else if (node.type !== 'adjustment') for (const s of nodeSurfaces(node, region, ctx)) blendSurface(dst, s, region, 1, null, 0);
  return dst;
}

/**
 * The node's look on its own (effects, fill opacity, styles; no mask, opacity or blend) over
 * region. An adjustment layer renders its effect applied to what is below it in its parent.
 */
export function renderLook(doc: DocumentLike, node: AnyNode, region: Rect, ctx: CpuContext): Surface {
  if (node.type === 'adjustment') {
    const parent = doc.parentOf(node.id) ?? doc.root;
    const below = parent.children.slice(0, parent.children.indexOf(node));
    const dst: Surface = { data: new Uint8ClampedArray(region.w * region.h * 4), ...region };
    compositeChildren(below, dst, region, ctx, 1);
    const env = envOf(ctx);
    if (!env || ctx.compare) return dst;
    const fx = runEffectsCpu([node.effect, ...node.effects], () => ({ ...dst, scale: 1 }), {
      env, envKey: ctx.versions.envKey, nodeId: node.id, contentKey: null, fill: 1,
    }, null);
    if (!fx) return dst;
    const out: Surface = { data: new Uint8ClampedArray(region.w * region.h * 4), ...region };
    blendLayer(out, fx.body ?? fx.content, region, 1, null, 0, fx.body ? false : fx.premul, null);
    return out;
  }
  const fx = layerFx(node, ctx, 1);
  const out: Surface = { data: new Uint8ClampedArray(region.w * region.h * 4), ...region };
  if (!fx) {
    const c = renderContent(node, region, ctx);
    blendSurface(out, c, region, node.fillOpacity, null, 0);
    return out;
  }
  blendLayer(out, flattenFx(fx, node.fillOpacity), region, 1, null, 0, false, null);
  return out;
}

/** Whole-document composite at document size. */
export function compositeDocument(doc: DocumentLike, ctx: CpuContext = createCpuContext(sharedContentCache, doc)): Surface {
  ctx.doc = doc;
  const region = { x: 0, y: 0, w: doc.width, h: doc.height };
  const dst: Surface = { data: new Uint8ClampedArray(doc.width * doc.height * 4), ...region };
  compositeChildren(doc.root.children, dst, region, ctx, 0);
  return dst;
}
