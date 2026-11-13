// GL compositing of a node tree with live effects; mirrors cpu-tree.ts step for step (same plan,
// same order of operations, same blending maths in gl-shaders.ts). Every accumulation buffer is a
// document-sized RGBA8 target from the runner's pool, used ping-pong: each draw reads the old
// target and writes a fresh one.
import type { CompositorLike, DocumentLike } from '../contract';
import type { AdjustmentNode, AnyNode, Rect } from '../types';
import type { ContentVersions } from '../effects/cache';
import type { GlRunner, Target } from '../effects/gl-runner';
import type { GlEffects, GlFx } from '../effects/stack-gl';
import type { EffectEnv } from '../effects/types';
import { blendIndex } from './blend';
import { FS_ADJUST, FS_BLEND, FS_PLACE } from './gl-shaders';
import { planChildren, type DrawItem } from './plan';

export interface Src { tex: WebGLTexture; x: number; y: number; w: number; h: number; temp?: Target }
interface Clip { src: Src; mask: WebGLTexture | null }

/** What the tree needs from the compositor that owns the textures. */
export interface GlTreeHost {
  readonly r: GlRunner;
  readonly W: number;
  readonly H: number;
  readonly fx: GlEffects;
  readonly versions: ContentVersions;
  readonly compare: boolean;
  readonly preview: Parameters<CompositorLike['setPreview']>[0];
  readonly doc: DocumentLike | null;
  readonly dummyMask: WebGLTexture;
  /** Raw content of a raster, text, shape or fill node (groups and adjustments return null). */
  source(node: AnyNode): Src | null;
  maskTexture(node: AnyNode): WebGLTexture | null;
  previewTarget(src: Src, mask: WebGLTexture | null, bounds: Rect | null): Target;
}

export class GlTree {
  constructor(private h: GlTreeHost) {}

  private env(): EffectEnv | null {
    const d = this.h.doc;
    return d ? { docW: d.width, docH: d.height, assets: d.assets, globalLight: d.globalLight } : null;
  }

  private target(): Target {
    return this.h.r.target(this.h.W, this.h.H);
  }

  private cleared(): Target {
    const t = this.target();
    this.h.r.clear(t);
    return t;
  }

  private srcOf(t: Target): Src {
    return { tex: t.tex, x: 0, y: 0, w: t.w, h: t.h };
  }

  /** acc' = src blended into acc (acc is released). */
  blend(acc: Target, src: Src, opacity: number, mask: WebGLTexture | null, mode: number, premul = false, clip: Clip | null = null): Target {
    const r = this.h.r, out = this.target();
    r.draw(r.program(FS_BLEND), out, (u, bind) => {
      bind('u_back', acc.tex);
      bind('u_src', src.tex);
      bind('u_mask', mask ?? this.h.dummyMask);
      bind('u_clip', clip ? clip.src.tex : this.h.dummyMask);
      bind('u_clipMask', clip?.mask ?? this.h.dummyMask);
      r.iv2('u_srcOff', src.x, src.y);
      r.iv2('u_srcSize', src.w, src.h);
      r.iv2('u_clipOff', clip ? clip.src.x : 0, clip ? clip.src.y : 0);
      r.iv2('u_clipSize', clip ? clip.src.w : 0, clip ? clip.src.h : 0);
      u.i('u_hasMask', mask ? 1 : 0);
      u.i('u_hasClip', clip ? 1 : 0);
      u.i('u_hasClipMask', clip?.mask ? 1 : 0);
      u.i('u_premul', premul ? 1 : 0);
      u.f('u_opacity', opacity);
      u.i('u_mode', mode);
    });
    r.release(acc);
    return out;
  }

  /** A source placed in document space, copied into its own document-sized target. */
  place(src: Src): Target {
    const r = this.h.r, out = this.target();
    r.draw(r.program(FS_PLACE), out, (_u, bind) => {
      bind('u_src', src.tex);
      r.iv2('u_off', src.x, src.y);
      r.iv2('u_size', src.w, src.h);
    });
    return out;
  }

  /** Raw content of any node (a group is composited); temp targets are the caller's to release. */
  raw(node: AnyNode): Src | null {
    if (node.type === 'group') {
      const t = this.compositeGroup(node.children);
      return { ...this.srcOf(t), temp: t };
    }
    return this.h.source(node);
  }

  layerFx(node: AnyNode): GlFx | null {
    if (this.h.compare || node.effects.length === 0 || node.type === 'adjustment') return null;
    const env = this.env();
    if (!env) return null;
    return this.h.fx.run(node.effects, () => {
      const s = this.raw(node);
      if (!s) return this.cleared();
      if (s.temp) return s.temp;
      return this.place(s);
    }, { env, envKey: this.h.versions.envKey, nodeId: node.id, contentKey: this.h.versions.contentKey(node), fill: node.fillOpacity });
  }

  private releaseFx(fx: GlFx | null): void {
    if (fx) for (const t of fx.transient) this.h.r.release(t);
  }

  compositeGroup(children: AnyNode[]): Target {
    let acc = this.cleared();
    for (const it of planChildren(children, this.h.compare)) {
      const n = it.base;
      if (it.members.length === 0 || n.type === 'adjustment') {
        acc = this.drawNode(acc, n, null);
        for (const m of it.members) acc = this.drawNode(acc, m, null);
      } else {
        acc = this.drawRun(acc, it);
      }
    }
    return acc;
  }

  /** The node's whole look (under-styles, then body) on transparent, as one target; or its raw source. */
  look(node: AnyNode): { src: Src; temps: Target[] } | null {
    const fx = this.layerFx(node);
    if (!fx) {
      const s = this.raw(node);
      if (!s) return null;
      if (node.fillOpacity === 1) return { src: s, temps: s.temp ? [s.temp] : [] };
      const t = this.blend(this.cleared(), s, node.fillOpacity, null, 0);
      if (s.temp) this.h.r.release(s.temp);
      return { src: this.srcOf(t), temps: [t] };
    }
    let t = this.cleared();
    for (const u of fx.under) t = this.blend(t, this.srcOf(u.target), u.amount, null, u.mode);
    t = fx.body ? this.blend(t, this.srcOf(fx.body), 1, null, 0) : this.blend(t, this.srcOf(fx.content), node.fillOpacity, null, 0, fx.premul);
    this.releaseFx(fx);
    return { src: this.srcOf(t), temps: [t] };
  }

  drawNode(acc: Target, node: AnyNode, clip: Clip | null): Target {
    const h = this.h;
    if (node.type === 'adjustment') return this.drawAdjustment(acc, node, clip);
    const mask = h.maskTexture(node), mode = blendIndex(node.blend);
    const pv = h.preview;
    if (pv && node.id === pv.nodeId) {
      const lk = this.look(node);
      if (!lk) return acc;
      const t = h.previewTarget(lk.src, mask, h.doc?.contentBounds(node.id) ?? null);
      for (const x of lk.temps) h.r.release(x);
      const out = this.blend(acc, this.srcOf(t), node.opacity, null, mode, false, clip);
      h.r.release(t);
      return out;
    }
    const fx = this.layerFx(node);
    if (!fx) {
      const s = this.raw(node);
      if (!s) return acc;
      const out = this.blend(acc, s, node.opacity * node.fillOpacity, mask, mode, false, clip);
      if (s.temp) h.r.release(s.temp);
      return out;
    }
    for (const u of fx.under) acc = this.blend(acc, this.srcOf(u.target), node.opacity * u.amount, mask, u.mode, false, clip);
    acc = fx.body
      ? this.blend(acc, this.srcOf(fx.body), node.opacity, mask, mode, false, clip)
      : this.blend(acc, this.srcOf(fx.content), node.opacity * node.fillOpacity, mask, mode, fx.premul, clip);
    this.releaseFx(fx);
    return acc;
  }

  private drawRun(acc: Target, it: DrawItem): Target {
    const h = this.h, base = it.base;
    const mask = h.maskTexture(base);
    let run = this.cleared();
    const fx = this.layerFx(base);
    let raw: Src | null = null;
    let clip: Clip;
    if (fx) {
      for (const u of fx.under) acc = this.blend(acc, this.srcOf(u.target), base.opacity * u.amount, mask, u.mode);
      run = fx.body ? this.blend(run, this.srcOf(fx.body), 1, mask, 0) : this.blend(run, this.srcOf(fx.content), base.fillOpacity, mask, 0, fx.premul);
      clip = { src: this.srcOf(fx.content), mask };
    } else {
      raw = this.raw(base);
      if (raw) run = this.blend(run, raw, base.fillOpacity, mask, 0);
      clip = { src: raw ?? { tex: h.dummyMask, x: 0, y: 0, w: 0, h: 0 }, mask };
    }
    for (const m of it.members) run = this.drawNode(run, m, clip);
    acc = this.blend(acc, this.srcOf(run), base.opacity, null, blendIndex(base.blend));
    h.r.release(run);
    if (raw?.temp) h.r.release(raw.temp);
    this.releaseFx(fx);
    return acc;
  }

  private drawAdjustment(acc: Target, node: AdjustmentNode, clip: Clip | null): Target {
    const h = this.h, env = this.env();
    if (!env || h.compare) return acc;
    const fx = h.fx.run([node.effect, ...node.effects], () => this.place(this.srcOf(acc)), {
      env, envKey: h.versions.envKey, nodeId: node.id, contentKey: null, fill: 1,
    });
    if (!fx) return acc;
    const res = fx.body ?? fx.content, premul = fx.body ? false : fx.premul;
    const mask = h.maskTexture(node), r = h.r, out = this.target();
    r.draw(r.program(FS_ADJUST), out, (u, bind) => {
      bind('u_back', acc.tex);
      bind('u_src', res.tex);
      bind('u_mask', mask ?? h.dummyMask);
      bind('u_clip', clip ? clip.src.tex : h.dummyMask);
      bind('u_clipMask', clip?.mask ?? h.dummyMask);
      r.iv2('u_clipOff', clip ? clip.src.x : 0, clip ? clip.src.y : 0);
      r.iv2('u_clipSize', clip ? clip.src.w : 0, clip ? clip.src.h : 0);
      u.i('u_hasMask', mask ? 1 : 0);
      u.i('u_hasClip', clip ? 1 : 0);
      u.i('u_hasClipMask', clip?.mask ? 1 : 0);
      u.i('u_premul', premul ? 1 : 0);
      u.f('u_opacity', node.opacity);
      u.i('u_mode', blendIndex(node.blend));
    });
    r.release(acc);
    this.releaseFx(fx);
    return out;
  }

  /** renderNodeWithEffects for an adjustment layer: its effect applied to what is below it in its parent. */
  adjustmentLook(doc: DocumentLike, node: AdjustmentNode): Target {
    const parent = doc.parentOf(node.id) ?? doc.root;
    const below = this.compositeGroup(parent.children.slice(0, parent.children.indexOf(node)));
    const env = this.env();
    if (!env || this.h.compare) return below;
    const fx = this.h.fx.run([node.effect, ...node.effects], () => this.place(this.srcOf(below)), {
      env, envKey: this.h.versions.envKey, nodeId: node.id, contentKey: null, fill: 1,
    });
    if (!fx) return below;
    const out = fx.body ? this.blend(this.cleared(), this.srcOf(fx.body), 1, null, 0) : this.blend(this.cleared(), this.srcOf(fx.content), 1, null, 0, fx.premul);
    this.releaseFx(fx);
    this.h.r.release(below);
    return out;
  }
}
