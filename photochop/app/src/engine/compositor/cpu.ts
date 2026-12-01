// CPU compositor: the fallback on devices without WebGL2, and the reference the GL path is tested
// against. Works on straight-alpha RGBA8 buffers and restricts work to the dirty rect (grown by
// the furthest any live effect reaches; documents whose adjustment layers read neighbourhoods
// recomposite whole). The tree walk itself lives in cpu-tree.ts.
import type { CompositeOptions, CompositorLike, DocumentLike } from '../contract';
import type { AnyNode, NodeId, Rect } from '../types';
import { canCreateCanvas, createCanvas, get2d, makeImageData, rectIntersect, rectOuter, type Canvas } from '../util';
import { ContentCache } from './content';
import { CpuPreview } from './preview-cpu';
import { treeHasEffects } from './plan';
import {
  clearRegion, compositeChildren, createCpuContext, envOf, renderContent, renderLook, type CpuContext,
} from './cpu-tree';
import { planStack, stagesReach, stylesReach } from '../effects/stack';

export type { Surface } from './content';
export { blendLayer, blendSurface } from './cpu-blend';
export {
  clearRegion, compositeChildren, compositeDocument, createCpuContext, drawNode, effectiveMask, envOf, layerFx,
  nodeSurfaces, renderContent, renderLook, type CpuContext,
} from './cpu-tree';

type CompositorPreview = Parameters<CompositorLike['setPreview']>[0];

/**
 * How far a change can spread through live effects: `pad` px for layer stacks (cached whole, so
 * a dirty rect only needs growing), `full` when an adjustment layer reads a neighbourhood of the
 * backdrop (its input would be clipped by a dirty rect).
 */
export function effectPadding(doc: DocumentLike, ctx: CpuContext): { pad: number; full: boolean } {
  if (!treeHasEffects(doc.root.children)) return { pad: 0, full: false };
  const env = envOf(ctx);
  if (!env) return { pad: 0, full: false };
  let pad = 0, full = false;
  const walk = (ns: AnyNode[]) => {
    for (const n of ns) {
      if (n.type === 'adjustment') {
        const plan = planStack([n.effect, ...n.effects], env, ctx.versions.envKey, 'pad');
        if (stagesReach(plan) > 0) full = true;
      } else if (n.effects.length) {
        const plan = planStack(n.effects, env, ctx.versions.envKey, 'pad');
        pad = Math.max(pad, stagesReach(plan) + stylesReach(plan));
      }
      if (n.type === 'group') walk(n.children);
    }
  };
  walk(doc.root.children);
  return { pad: Number.isFinite(pad) ? pad : 1e9, full };
}

export class CpuCompositor implements CompositorLike {
  readonly kind = 'cpu' as const;
  private W = 0;
  private H = 0;
  private image: ImageData = makeImageData(0, 0);
  private surf = { data: new Uint8ClampedArray(0), x: 0, y: 0, w: 0, h: 0 };
  private _canvas: Canvas | null = null;
  private ctx2d: ReturnType<typeof get2d> | null = null;
  private ctx: CpuContext = createCpuContext(new ContentCache());
  /** Transform-gesture preview, drawn with Canvas2D at composite time (see preview-cpu.ts). */
  preview: CompositorPreview = null;
  private pv = new CpuPreview();
  /** The canvas currently shows a preview frame, so the next normal composite must be full. */
  private previewShown = false;
  private compareMode: 'off' | 'noEffects' = 'off';
  /** Interactive (drag) quality: filters and styles at half resolution. */
  private interactive = false;
  /** Quality of the last composite; a change forces a full composite. */
  private interactiveAs = false;
  /** The last composite ran in a different compare mode, so the next one must be full. */
  private comparedAs: 'off' | 'noEffects' = 'off';
  private doc: DocumentLike | null = null;
  private unsub: (() => void) | null = null;

  /** canvas: draw into this canvas instead of creating one (the auto wrapper's stable canvas). */
  constructor(canvas?: Canvas) {
    if (canvas) this._canvas = canvas;
  }

  get canvas(): HTMLCanvasElement | OffscreenCanvas {
    if (!this._canvas || !this.ctx2d) {
      if (!this._canvas) this._canvas = createCanvas(Math.max(1, this.W), Math.max(1, this.H));
      else if (this.W > 0 && this.H > 0) { this._canvas.width = this.W; this._canvas.height = this.H; }
      this.ctx2d = get2d(this._canvas);
      if (this.W > 0 && this.H > 0) this.ctx2d.putImageData(this.image, 0, 0);
    }
    return this._canvas;
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
    if (w === this.W && h === this.H) return;
    this.W = w;
    this.H = h;
    this.image = makeImageData(w, h);
    this.surf = { data: this.image.data, x: 0, y: 0, w, h };
    this.ctx.pool.clear();
    this.ctx.fx.clear();
    this.ctx.fills.clear();
    if (this._canvas) {
      this._canvas.width = w;
      this._canvas.height = h;
      this.ctx2d = get2d(this._canvas);
    }
  }

  /** Follows the document so a resize ({ kind: 'document' }) resizes the buffers straight away. */
  private attach(doc: DocumentLike): void {
    this.ctx.doc = doc;
    this.ctx.versions.follow(doc);
    if (this.doc === doc) return;
    this.unsub?.();
    this.doc = doc;
    this.ctx.fx.clear();
    this.ctx.fills.clear();
    this.unsub = doc.subscribe((ev) => {
      if (ev.kind === 'document' && (doc.width !== this.W || doc.height !== this.H)) this.resize(doc.width, doc.height);
      if (ev.kind === 'tree') this.sweep(doc);
    });
  }

  private sweep(doc: DocumentLike): void {
    const live = new Set<NodeId>();
    const walk = (ns: AnyNode[]) => ns.forEach((n) => { live.add(n.id); if (n.type === 'group') walk(n.children); });
    walk(doc.root.children);
    this.ctx.fx.sweep(live);
    for (const id of [...this.ctx.fills.keys()]) if (!live.has(id)) this.ctx.fills.delete(id);
  }

  composite(doc: DocumentLike, opts: CompositeOptions = {}): void {
    this.attach(doc);
    if (doc.width !== this.W || doc.height !== this.H) this.resize(doc.width, doc.height);
    this.ctx.compare = this.compareMode === 'noEffects';
    this.ctx.interactive = this.interactive;
    if (this.preview && canCreateCanvas()) {
      void this.canvas;
      if (this.ctx2d) {
        this.pv.draw(doc, this.preview, this.ctx, this.ctx2d);
        this.previewShown = true;
        return;
      }
    }
    const full = { x: 0, y: 0, w: this.W, h: this.H };
    let region: Rect | null = full;
    if (opts.dirty && !this.previewShown && this.comparedAs === this.compareMode && this.interactiveAs === this.interactive) {
      const fx = effectPadding(doc, this.ctx);
      if (!fx.full) {
        const d = rectOuter(opts.dirty), p = Math.ceil(fx.pad);
        region = rectIntersect({ x: d.x - p, y: d.y - p, w: d.w + 2 * p, h: d.h + 2 * p }, full);
      }
    }
    this.previewShown = false;
    this.comparedAs = this.compareMode;
    this.interactiveAs = this.interactive;
    if (!region) return;
    clearRegion(this.surf, region);
    compositeChildren(doc.root.children, this.surf, region, this.ctx, 0);
    if (!this._canvas && canCreateCanvas()) void this.canvas;
    if (this.ctx2d) this.ctx2d.putImageData(this.image, 0, 0, region.x, region.y, region.w, region.h);
  }

  readImageData(rect?: Rect): ImageData {
    const r = rect ? rectOuter(rect) : { x: 0, y: 0, w: this.W, h: this.H };
    if (this.previewShown && this.ctx2d && r.w > 0 && r.h > 0) return this.ctx2d.getImageData(r.x, r.y, r.w, r.h);
    const out = new Uint8ClampedArray(r.w * r.h * 4);
    const ix = rectIntersect(r, { x: 0, y: 0, w: this.W, h: this.H });
    if (ix) {
      for (let y = ix.y; y < ix.y + ix.h; y++) {
        const s = (y * this.W + ix.x) * 4;
        out.set(this.surf.data.subarray(s, s + ix.w * 4), ((y - r.y) * r.w + (ix.x - r.x)) * 4);
      }
    }
    return makeImageData(r.w, r.h, out);
  }

  /** Content of one node alone at document size, without its own opacity, blend, mask or effects (like a layer thumbnail). */
  renderNode(doc: DocumentLike, id: NodeId): ImageData {
    this.attach(doc);
    const node = doc.getNode(id);
    const region = { x: 0, y: 0, w: doc.width, h: doc.height };
    if (!node) return makeImageData(doc.width, doc.height);
    const s = renderContent(node, region, this.ctx);
    return makeImageData(doc.width, doc.height, s.data);
  }

  renderNodeWithEffects(doc: DocumentLike, id: NodeId): ImageData {
    this.attach(doc);
    this.ctx.compare = this.compareMode === 'noEffects';
    // Thumbnails and histograms always want full quality.
    this.ctx.interactive = false;
    const node = doc.getNode(id);
    const region = { x: 0, y: 0, w: doc.width, h: doc.height };
    if (!node) return makeImageData(doc.width, doc.height);
    return makeImageData(doc.width, doc.height, renderLook(doc, node, region, this.ctx).data);
  }

  setCompare(mode: 'off' | 'noEffects'): void {
    this.compareMode = mode;
  }

  setInteractive(on: boolean): void {
    this.interactive = on;
  }

  /** Takes effect at the next composite(). */
  setPreview(preview: CompositorPreview): void {
    if (!preview || !this.preview || preview.nodeId !== this.preview.nodeId) this.pv.reset();
    this.preview = preview;
  }

  dispose(): void {
    this.unsub?.();
    this.unsub = null;
    this.doc = null;
    this.pv.reset();
    this.ctx.cache.clear();
    this.ctx.pool.clear();
    this.ctx.fx.clear();
    this.ctx.fills.clear();
    this.ctx.versions.dispose();
    this.ctx.doc = null;
    this._canvas = null;
    this.ctx2d = null;
  }
}
