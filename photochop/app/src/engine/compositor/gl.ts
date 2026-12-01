// WebGL2 compositor. Every buffer is straight-alpha RGBA8 and every blend is a full-screen pass
// that reads the backdrop texture and the layer texture and writes a fresh target (ping-pong),
// so the blend math is the same W3C formula as the CPU path (blend.ts) evaluated in a shader.
// The tree walk (clipping runs, adjustment layers, live effects) lives in gl-tree.ts; targets,
// programs and texture uploads go through the shared pass runner (effects/gl-runner.ts).
//
// Row convention: texel row y == document row y in every texture and framebuffer. Only the final
// copy to the visible canvas flips, because the default framebuffer's origin is bottom-left.
import type { CompositeOptions, CompositorLike, DocumentLike } from '../contract';
import type { AnyNode, ChangeEvent, NodeId, Rect, ShapeNode, TextNode } from '../types';
import { makeImageData, rectOuter } from '../util';
import { compile, FS_COPY, VS } from './gl-shaders';
import { GlPreview } from './gl-preview';
import { createTexture, GlRasterCache } from './gl-raster';
import { ContentCache } from './content';
import { GlTree, type GlTreeHost, type Src } from './gl-tree';
import { GlRunner, type Target } from '../effects/gl-runner';
import { GlAux } from '../effects/aux-inputs';
import { ContentVersions, EffectCache } from '../effects/cache';
import { GlEffects } from '../effects/stack-gl';
import { fillKey, renderFill } from '../effects/fill';

type CompositorPreview = Parameters<CompositorLike['setPreview']>[0];

interface ContentTex { rev: number; tex: WebGLTexture | null; w: number; h: number }
interface MaskTex { mask: AnyNode['mask']; tex: WebGLTexture; stale: boolean }
interface FillTex { key: string; tex: WebGLTexture }

export class GlCompositor implements CompositorLike, GlTreeHost {
  readonly kind = 'gl' as const;
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private gl: WebGL2RenderingContext;
  W = 0;
  H = 0;
  private maxTex: number;
  private copyProg: WebGLProgram;
  private uCopyTex: WebGLUniformLocation | null;
  private uCopyH: WebGLUniformLocation | null;
  private vao: WebGLVertexArrayObject;
  private result: Target | null = null;
  readonly dummyMask: WebGLTexture;
  readonly r: GlRunner;
  private raster: GlRasterCache;
  private content = new Map<NodeId, ContentTex>();
  private masks = new Map<NodeId, MaskTex>();
  private fills = new Map<NodeId, FillTex>();
  private cache = new ContentCache();
  private aux: GlAux;
  readonly fx: GlEffects;
  readonly versions = new ContentVersions();
  private tree: GlTree;
  doc: DocumentLike | null = null;
  private unsub: (() => void) | null = null;
  private sweepPending = false;
  private compareMode: 'off' | 'noEffects' = 'off';
  /** Compare mode of the frame being drawn. */
  compare = false;
  /** Transform-gesture preview: the node is drawn through the matrix or warp at composite time. */
  preview: CompositorPreview = null;
  private previewer: GlPreview | null = null;
  /** Set when the context is lost; every later call throws so the auto wrapper can switch to the CPU. */
  lost = false;
  /** Called once when the WebGL context is lost (the auto wrapper listens). */
  onContextLost: (() => void) | null = null;
  /** Test hook: pretend MAX_TEXTURE_SIZE is this small (applies to compositors created afterwards). */
  static maxTextureOverride: number | null = null;

  constructor() {
    this.canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
    const gl = (this.canvas as HTMLCanvasElement).getContext('webgl2', {
      alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, depth: false, stencil: false,
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.maxTex = GlCompositor.maxTextureOverride ?? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
    this.raster = new GlRasterCache(gl, this.maxTex);
    (this.canvas as EventTarget).addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (this.lost) return;
      this.lost = true;
      this.onContextLost?.();
    });
    this.copyProg = compile(gl, VS, FS_COPY);
    this.uCopyTex = gl.getUniformLocation(this.copyProg, 'u_tex');
    this.uCopyH = gl.getUniformLocation(this.copyProg, 'u_h');
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('WebGL2 vertex array creation failed');
    this.vao = vao;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    this.dummyMask = createTexture(this.gl, 1, 1, gl.R8);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
    this.r = new GlRunner(gl);
    this.aux = new GlAux(this.r);
    this.fx = new GlEffects(this.r, this.aux, new EffectCache<Target>((t) => this.r.release(t)));
    this.tree = new GlTree(this);
  }

  // ----- resources -----

  private dropNodeCaches(): void {
    const gl = this.gl;
    for (const e of this.content.values()) if (e.tex) gl.deleteTexture(e.tex);
    for (const e of this.masks.values()) gl.deleteTexture(e.tex);
    for (const e of this.fills.values()) gl.deleteTexture(e.tex);
    this.raster.clear();
    this.content.clear();
    this.masks.clear();
    this.fills.clear();
    this.cache.clear();
    this.fx.cache.clear();
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
    if (w === this.W && h === this.H) return;
    if (w > this.maxTex || h > this.maxTex) throw new Error(`Documents larger than ${this.maxTex} px need the CPU compositor`);
    this.r.release(this.result);
    this.result = null;
    this.dropNodeCaches();
    this.r.trim();
    this.W = w;
    this.H = h;
    this.canvas.width = w;
    this.canvas.height = h;
  }

  // ----- document tracking -----

  private attach(doc: DocumentLike): void {
    this.versions.follow(doc);
    if (this.doc === doc) return;
    this.unsub?.();
    this.dropNodeCaches();
    this.doc = doc;
    this.unsub = doc.subscribe((ev) => this.onChange(ev));
  }

  private onChange(ev: ChangeEvent): void {
    if (ev.kind === 'pixels') {
      this.raster.onPixels(ev.nodeId, ev.rect);
    } else if (ev.kind === 'node') {
      const m = this.masks.get(ev.nodeId);
      if (m) m.stale = true;
    } else if (ev.kind === 'tree') {
      this.sweepPending = true;
    } else if (ev.kind === 'document' && this.doc && (this.doc.width !== this.W || this.doc.height !== this.H)) {
      // Document resize: drop size-bound buffers now; a size beyond MAX_TEXTURE_SIZE throws at the next composite.
      try { this.resize(this.doc.width, this.doc.height); } catch { /* composite reports it */ }
    }
  }

  private sweep(doc: DocumentLike): void {
    this.sweepPending = false;
    const live = new Set<NodeId>();
    const walk = (nodes: AnyNode[]) => {
      for (const n of nodes) {
        live.add(n.id);
        if (n.type === 'group') walk(n.children);
      }
    };
    walk(doc.root.children);
    const gl = this.gl;
    this.raster.sweep(live);
    this.fx.cache.sweep(live);
    for (const [id, e] of this.content) if (!live.has(id)) { if (e.tex) gl.deleteTexture(e.tex); this.content.delete(id); this.cache.delete(id); }
    for (const [id, e] of this.masks) if (!live.has(id)) { gl.deleteTexture(e.tex); this.masks.delete(id); }
    for (const [id, e] of this.fills) if (!live.has(id)) { gl.deleteTexture(e.tex); this.fills.delete(id); }
  }

  // ----- node sources (GlTreeHost) -----

  private contentSource(node: TextNode | ShapeNode): Src | null {
    const ce = this.cache.entry(node);
    if (!ce.data) return null;
    let t = this.content.get(node.id);
    if (!t || t.rev !== ce.rev) {
      if (t?.tex) this.gl.deleteTexture(t.tex);
      if (ce.w > this.maxTex || ce.h > this.maxTex) throw new Error(`A layer larger than ${this.maxTex} px needs the CPU compositor`);
      t = { rev: ce.rev, tex: this.r.uploadRgba8(ce.w, ce.h, ce.data), w: ce.w, h: ce.h };
      this.content.set(node.id, t);
    }
    if (!t.tex) return null;
    return { tex: t.tex, x: Math.round(node.x) + ce.bx, y: Math.round(node.y) + ce.by, w: t.w, h: t.h };
  }

  private fillSource(node: Extract<AnyNode, { type: 'fill' }>): Src {
    const doc = this.doc as DocumentLike;
    const key = fillKey(node.fill, this.W, this.H, doc.assets);
    let f = this.fills.get(node.id);
    if (!f || f.key !== key) {
      if (f) this.gl.deleteTexture(f.tex);
      // Rendered on the CPU (fill.ts) and uploaded, so fill layers match the CPU path exactly.
      const img = renderFill(node.fill, this.W, this.H, doc.assets);
      f = { key, tex: this.r.uploadRgba8(this.W, this.H, img.data) };
      this.fills.set(node.id, f);
    }
    return { tex: f.tex, x: 0, y: 0, w: this.W, h: this.H };
  }

  maskTexture(node: AnyNode): WebGLTexture | null {
    const mask = node.mask;
    if (!mask || !node.maskEnabled || mask.w !== this.W || mask.h !== this.H) return null;
    const gl = this.gl;
    let e = this.masks.get(node.id);
    if (!e || e.mask !== mask || e.stale) {
      const tex = e ? e.tex : createTexture(this.gl, this.W, this.H, gl.R8);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.W, this.H, gl.RED, gl.UNSIGNED_BYTE, mask.data as ArrayBufferView<ArrayBuffer>);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      e = { mask, tex, stale: false };
      this.masks.set(node.id, e);
    }
    return e.tex;
  }

  source(node: AnyNode): Src | null {
    switch (node.type) {
      case 'raster': return this.raster.source(node, this.W, this.H);
      case 'text':
      case 'shape': return this.contentSource(node);
      case 'fill': return this.fillSource(node);
      default: return null;
    }
  }

  /** The preview node's source drawn through the preview matrix or warp into a fresh target. */
  previewTarget(src: Src, mask: WebGLTexture | null, bounds: Rect | null): Target {
    const t = this.r.target(this.W, this.H);
    if (!this.previewer) this.previewer = new GlPreview(this.gl);
    this.previewer.draw(t.fbo, this.W, this.H, src, mask, this.dummyMask, this.preview ?? {}, bounds);
    return t;
  }

  // ----- drawing -----

  private checkAlive(): void {
    if (this.lost || this.gl.isContextLost()) {
      this.lost = true;
      throw new Error('The WebGL context was lost');
    }
  }

  private begin(doc: DocumentLike): void {
    this.checkAlive();
    if (doc.width !== this.W || doc.height !== this.H) this.resize(doc.width, doc.height);
    this.attach(doc);
    if (this.sweepPending) this.sweep(doc);
    this.compare = this.compareMode === 'noEffects';
  }

  composite(doc: DocumentLike, _opts?: CompositeOptions): void {
    // The dirty rect is ignored: a full pass per layer is cheap on the GPU.
    this.begin(doc);
    this.r.release(this.result);
    this.result = null;
    let res = this.tree.compositeGroup(doc.root.children);
    if (this.preview && this.preview.nodeId === doc.root.id) {
      const t = this.previewTarget({ tex: res.tex, x: 0, y: 0, w: this.W, h: this.H }, null, { x: 0, y: 0, w: this.W, h: this.H });
      this.r.release(res);
      res = t;
    }
    this.result = res;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.W, this.H);
    gl.useProgram(this.copyProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, res.tex);
    gl.uniform1i(this.uCopyTex, 0);
    gl.uniform1i(this.uCopyH, this.H);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private readTarget(t: Target | null, r: Rect): ImageData {
    if (!t) return makeImageData(r.w, r.h, new Uint8ClampedArray(Math.max(0, r.w * r.h * 4)));
    return makeImageData(r.w, r.h, this.r.read(t, r.x, r.y, r.w, r.h));
  }

  readImageData(rect?: Rect): ImageData {
    this.checkAlive();
    const r = rect ? rectOuter(rect) : { x: 0, y: 0, w: this.W, h: this.H };
    return this.readTarget(this.result, r);
  }

  /** Runs fn with the preview switched off (renders of one node never show the gesture). */
  private withoutPreview<T>(fn: () => T): T {
    const pv = this.preview;
    this.preview = null;
    try {
      return fn();
    } finally {
      this.preview = pv;
    }
  }

  /** Content of one node alone at document size, without its own opacity, blend, mask or effects. */
  renderNode(doc: DocumentLike, id: NodeId): ImageData {
    this.begin(doc);
    return this.withoutPreview(() => {
      const node = doc.getNode(id);
      const full = { x: 0, y: 0, w: this.W, h: this.H };
      if (!node) return makeImageData(this.W, this.H);
      const s = this.tree.raw(node);
      if (!s) return makeImageData(this.W, this.H);
      const t = s.temp ?? this.tree.place(s);
      const img = this.readTarget(t, full);
      this.r.release(t);
      return img;
    });
  }

  renderNodeWithEffects(doc: DocumentLike, id: NodeId): ImageData {
    this.begin(doc);
    return this.withoutPreview(() => {
      const node = doc.getNode(id);
      const full = { x: 0, y: 0, w: this.W, h: this.H };
      if (!node) return makeImageData(this.W, this.H);
      let t: Target;
      if (node.type === 'adjustment') {
        t = this.tree.adjustmentLook(doc, node);
      } else {
        const lk = this.tree.look(node);
        if (!lk) return makeImageData(this.W, this.H);
        t = lk.src.x === 0 && lk.src.y === 0 && lk.src.w === this.W && lk.src.h === this.H && lk.temps.length ? lk.temps[0] : this.tree.place(lk.src);
        for (const x of lk.temps) if (x !== t) this.r.release(x);
      }
      const img = this.readTarget(t, full);
      this.r.release(t);
      return img;
    });
  }

  setCompare(mode: 'off' | 'noEffects'): void {
    this.compareMode = mode;
  }

  /** GL is fast enough at full quality: interactive mode changes nothing here. */
  setInteractive(_on: boolean): void {
    // Intentionally empty.
  }

  /** Takes effect at the next composite(): the node, group or 'root' is drawn through the matrix or warp. */
  setPreview(preview: CompositorPreview): void {
    this.preview = preview;
  }

  dispose(): void {
    this.onContextLost = null;
    this.lost = true;
    this.unsub?.();
    this.unsub = null;
    this.doc = null;
    this.versions.dispose();
    this.dropNodeCaches();
    this.aux.dispose();
    this.r.dispose();
    this.result = null;
    const gl = this.gl;
    this.previewer?.dispose();
    this.previewer = null;
    gl.deleteProgram(this.copyProg);
    gl.deleteVertexArray(this.vao);
    gl.deleteTexture(this.dummyMask);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
