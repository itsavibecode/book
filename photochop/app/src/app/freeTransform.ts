// Edit > Free transform (Ctrl T in the installed app, Ctrl Alt T in a browser tab): a FreeBox
// around the layers' content on the canvas, previewed live through compositor.setPreview (no
// resampling while dragging), committed as ONE history step through transformNodes / warpNode.
// With a selection on a pixel layer only the selected pixels move: layer via cut, transform and
// merge down are recorded together, and the selection follows.
import { signal } from '@preact/signals';
import {
  commands as cmds, measureText, selectionFromMask, transformMask,
  type AnyNode, type Command, type DocumentLike, type Interpolation, type Mat3, type NodeId, type Rect,
} from '@/engine';
import { onToolChange } from '@/tools';
import { requestRepaint } from './guides';
import { antsTransform, canvasMode, type CanvasMode } from './selectionState';
import { beginSnap, type Snapper } from './snap';
import { activeTab, confirmModal, modals, toast, type DocTab } from './state';
import { boundsOf, FreeBox, frameFromQuad, frameFromRect, type Quad, type TxMode } from './transformModel';
import { errorText, isTypingTarget } from './util';
import { WarpBox } from './warpModel';
import { setActiveNode } from './docs';
import { drawFreeBox, drawWarp } from '@/ui/overlays/transformDraw';
import { sessionEnded, sessionStarted } from './sessions';

export interface FtSession {
  tabKey: number;
  /** Nodes the command transforms. */
  ids: NodeId[];
  /** Node drawn through the preview (a layer, or a temporary group around several). null = outline only. */
  previewId: NodeId | null;
  box: FreeBox;
  warp: WarpBox | null;
  mode: TxMode;
  interp: Interpolation;
  /** W and H fields move together. */
  link: boolean;
  tick: number;
}

/** Non-null while free transform runs (the context bar shows its fields). */
export const freeTx = signal<FtSession | null>(null);

interface Hidden {
  tab: DocTab;
  /** Done outside the history when the session started; undone on cancel. */
  cut: Command | null;
  group: Command | null;
  cleanup: Array<() => void>;
  internal: boolean;
  snap: Snapper | null;
}
let hidden: Hidden | null = null;
let last: { m: Mat3; interp: Interpolation } | null = null;
/** The last applied transform (Edit > Transform > Again). */
export function lastTransform(): { m: Mat3; interp: Interpolation } | null { return last; }

const isVector = (n: AnyNode | undefined) => !!n && (n.type === 'text' || n.type === 'shape');

/** Top-level targets: selected layers (minus any inside another selected group), else the active layer. */
export function transformTargets(doc: DocumentLike): NodeId[] {
  const sel = doc.selectedIds.filter((id) => doc.getNode(id));
  const ids = sel.length ? sel : doc.activeId && doc.getNode(doc.activeId) ? [doc.activeId] : [];
  const set = new Set(ids);
  return ids.filter((id) => { for (let p = doc.parentOf(id); p && p !== doc.root; p = doc.parentOf(p.id)) if (set.has(p.id)) return false; return true; });
}

function unionBounds(doc: DocumentLike, ids: NodeId[]): Rect | null {
  let u: Rect | null = null;
  for (const id of ids) {
    const b = doc.contentBounds(id);
    if (!b) continue;
    if (!u) u = { ...b };
    else { const x = Math.min(u.x, b.x), y = Math.min(u.y, b.y); u = { x, y, w: Math.max(u.x + u.w, b.x + b.w) - x, h: Math.max(u.y + u.h, b.y + b.h) - y }; }
  }
  return u;
}

/** The starting box: a rotated text or shape layer keeps its own rotated box, everything else its content bounds. */
function boxFor(doc: DocumentLike, ids: NodeId[], bounds: Rect): FreeBox {
  const n = ids.length === 1 ? doc.getNode(ids[0]) : undefined;
  if (n && (n.type === 'text' || n.type === 'shape')) {
    const [a, b, c, d] = n.matrix;
    if (!(a === 1 && b === 0 && c === 0 && d === 1)) {
      const r = n.type === 'text' ? measureText({ ...n, matrix: [1, 0, 0, 1] }) : { x: 0, y: 0, w: n.w, h: n.h };
      const map = (x: number, y: number) => ({ x: a * x + c * y + n.x, y: b * x + d * y + n.y });
      const f = frameFromQuad([map(r.x, r.y), map(r.x + r.w, r.y), map(r.x + r.w, r.y + r.h), map(r.x, r.y + r.h)] as Quad);
      if (f) return new FreeBox(f);
    }
  }
  return new FreeBox(frameFromRect(bounds));
}

function previewInterp(i: Interpolation): Interpolation { return i === 'nearest' ? 'nearest' : 'bilinear'; }

export function refreshTransform(): void {
  const s = freeTx.peek();
  const h = hidden;
  if (!s || !h) return;
  const comp = h.tab.compositor;
  if (s.previewId) {
    if (s.warp) comp.setPreview({ nodeId: s.previewId, warp: s.warp.grid(), interpolation: previewInterp(s.interp) });
    else if (s.box.isIdentity()) comp.setPreview(null);
    else comp.setPreview({ nodeId: s.previewId, matrix: s.box.matrix(), interpolation: previewInterp(s.interp) });
  }
  const sel = h.tab.doc.selection;
  if (sel && h.cut && !s.warp) {
    const m = s.box.matrix();
    antsTransform.m = m[6] === 0 && m[7] === 0 ? [m[0], m[3], m[1], m[4], m[2], m[5]] : null;
  }
  requestRepaint();
  freeTx.value = { ...s, tick: s.tick + 1 };
}

function end(): void {
  const h = hidden;
  hidden = null;
  sessionEnded('freeTransform');
  h?.cleanup.forEach((f) => f());
  h?.snap?.end();
  antsTransform.m = null;
  if (canvasMode.peek()?.id === 'freeTransform') canvasMode.value = null;
  freeTx.value = null;
}

function clearPreview(h: Hidden): void {
  try { h.tab.compositor.setPreview(null); } catch { /* compositor gone */ }
  requestRepaint();
}

export function cancelFreeTransform(): void {
  const h = hidden;
  if (!h) { end(); return; }
  clearPreview(h);
  h.internal = true;
  try {
    h.group?.undo(h.tab.doc);
    h.cut?.undo(h.tab.doc);
  } catch (e) { toast(errorText(e), 'error'); }
  end();
}

export function applyFreeTransform(): void {
  const s = freeTx.peek();
  const h = hidden;
  if (!s || !h) { end(); return; }
  const doc = h.tab.doc;
  clearPreview(h);
  const unchanged = s.warp ? s.warp.isIdentity() : s.box.isIdentity();
  if (unchanged) { cancelFreeTransform(); return; }
  h.internal = true;
  const m = s.box.matrix();
  try {
    h.group?.undo(doc);
    if (s.warp) {
      const c = cmds.warpNode(doc, s.ids[0], s.warp.grid(), s.interp);
      if (h.cut) {
        c.do(doc);
        const merge = cmds.mergeDown(doc, s.ids[0]);
        merge.do(doc);
        doc.history.record(cmds.batch('Warp', [h.cut, c, merge]));
      } else doc.history.push(c);
    } else if (h.cut) {
      const c = cmds.transformNodes(doc, s.ids, m, s.interp);
      c.do(doc);
      const merge = cmds.mergeDown(doc, s.ids[0]);
      merge.do(doc);
      const steps: Command[] = [h.cut, c, merge];
      const sel = doc.selection;
      if (sel) {
        const next = selectionFromMask(transformMask(sel.mask, m, 'bilinear'));
        const sc = cmds.setSelection(doc, next);
        sc.do(doc);
        steps.push(sc);
      }
      doc.history.record(cmds.batch('Free transform', steps));
      last = { m, interp: s.interp };
    } else {
      doc.history.push(cmds.transformNodes(doc, s.ids, m, s.interp));
      last = { m, interp: s.interp };
    }
  } catch (e) {
    toast(errorText(e), 'error');
    try { h.cut?.undo(doc); } catch { /* already back */ }
  }
  end();
}

/** Pixels of the active layer moved by the selection: Layer via cut, done outside the history until Apply. */
export function startCut(tab: DocTab, id: NodeId): { cut: Command; id: NodeId } | null {
  try {
    const cut = cmds.layerViaCut(tab.doc, id);
    cut.do(tab.doc);
    return { cut, id: tab.doc.activeId! };
  } catch (e) {
    toast(errorText(e) === 'Nothing selected on this layer' ? 'Nothing selected on this layer to transform' : errorText(e));
    return null;
  }
}

export function startFreeTransform(mode: TxMode = 'free', opts: { quiet?: boolean } = {}): boolean {
  const tab = activeTab.peek();
  if (!tab) return false;
  if (freeTx.peek()) { if (mode !== freeTx.peek()!.mode) void setTransformMode(mode); return true; }
  end();
  const doc = tab.doc;
  let ids = transformTargets(doc);
  if (!ids.length) { toast('Select a layer to transform'); return false; }
  if (ids.some((id) => doc.getNode(id)?.locked)) { toast('A locked layer cannot be transformed; unlock it in the Layers panel'); return false; }
  const h: Hidden = { tab, cut: null, group: null, cleanup: [], internal: false, snap: null };
  let previewId: NodeId | null = ids[0];
  const first = doc.getNode(ids[0]);
  if (doc.selection && ids.length === 1 && first?.type === 'raster') {
    const r = startCut(tab, ids[0]);
    if (!r) return false;
    h.cut = r.cut;
    ids = [r.id];
    previewId = r.id;
  } else if (ids.length > 1) {
    const parent = doc.parentOf(ids[0]);
    if (ids.every((id) => doc.parentOf(id) === parent)) {
      try {
        const g = cmds.groupNodes(doc, ids, 'Transform');
        g.do(doc);
        h.group = g;
        previewId = doc.activeId;
      } catch { previewId = null; }
    } else previewId = null;
  }
  const bounds = unionBounds(doc, ids);
  if (!bounds || bounds.w <= 0 || bounds.h <= 0) {
    h.group?.undo(doc); h.cut?.undo(doc);
    toast('This layer has nothing to transform');
    return false;
  }
  hidden = h;
  const box = boxFor(doc, ids, bounds);
  const s: FtSession = { tabKey: tab.key, ids, previewId, box, warp: null, mode: 'free', interp: 'bicubic', link: true, tick: 0 };
  freeTx.value = s;
  canvasMode.value = makeMode(tab);
  installListeners(tab);
  sessionStarted('freeTransform', cancelFreeTransform);
  if (!opts.quiet && !previewId) toast('Layers in different groups show their outline only until you apply');
  if (mode !== 'free') void setTransformMode(mode);
  return true;
}

function installListeners(tab: DocTab): void {
  const h = hidden!;
  const key = (e: KeyboardEvent) => {
    if (modals.peek().length || isTypingTarget(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); applyFreeTransform(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelFreeTransform(); }
    else if (mod && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); e.stopPropagation(); cancelFreeTransform(); }
  };
  window.addEventListener('keydown', key, true);
  h.cleanup.push(() => window.removeEventListener('keydown', key, true));
  h.cleanup.push(onToolChange(() => applyFreeTransform()));
  h.cleanup.push(tab.doc.history.subscribe(() => { if (hidden && !hidden.internal) cancelFreeTransform(); }));
  h.cleanup.push(activeTab.subscribe((t) => { if (t !== tab) cancelFreeTransform(); }));
}

/** Asks before turning text or shape layers into pixels (Distort, Perspective and Warp need pixels). */
async function rasteriseVectors(): Promise<boolean> {
  const s = freeTx.peek();
  const h = hidden;
  if (!s || !h) return false;
  const doc = h.tab.doc;
  const vec = s.ids.filter((id) => isVector(doc.getNode(id)));
  if (!vec.length) return true;
  const ok = await confirmModal({
    title: 'Rasterise and continue?',
    body: `Distort, Perspective and Warp work on pixels, so ${vec.length === 1 ? 'this text or shape layer' : 'these text and shape layers'} will become pixel layers and stop being editable as text or shapes. Undo brings ${vec.length === 1 ? 'it' : 'them'} back.`,
    confirmLabel: 'Rasterise',
  });
  if (!ok || hidden !== h) return false;
  const swaps: Array<{ parent: string; index: number }> = vec.map((id) => ({ parent: doc.parentOf(id)!.id, index: doc.indexOf(id) }));
  h.internal = true;
  try {
    doc.history.push(cmds.batch('Rasterise', vec.map((id) => cmds.rasterizeNode(doc, id))));
  } catch (e) { h.internal = false; toast(errorText(e), 'error'); return false; }
  h.internal = false;
  // Rasterised layers get new ids in the same places.
  const fresh = swaps.map((w) => {
    const p = w.parent === doc.root.id ? doc.root : doc.getNode(w.parent);
    return p && p.type === 'group' ? p.children[w.index]?.id : undefined;
  });
  const ids = s.ids.map((id) => { const i = vec.indexOf(id); return i >= 0 ? fresh[i] ?? id : id; });
  const previewId = s.previewId && vec.includes(s.previewId) ? ids[s.ids.indexOf(s.previewId)] : s.previewId;
  if (ids.length === 1) setActiveNode(h.tab, ids[0]);
  freeTx.value = { ...s, ids, previewId };
  return true;
}

export async function setTransformMode(mode: TxMode): Promise<void> {
  const s = freeTx.peek();
  const h = hidden;
  if (!s || !h || s.mode === mode) return;
  if (s.warp && !s.warp.isIdentity()) { toast('Apply or cancel the warp first'); return; }
  const doc = h.tab.doc;
  if (mode === 'warp') {
    const n = s.ids.length === 1 ? doc.getNode(s.ids[0]) : undefined;
    if (!n || n.type === 'group') { toast('Warp works on one pixel layer at a time'); return; }
  }
  if (mode === 'distort' || mode === 'perspective' || mode === 'warp') {
    if (!(await rasteriseVectors())) return;
  }
  const cur = freeTx.peek();
  if (!cur || hidden !== h) return;
  let warp: WarpBox | null = null;
  if (mode === 'warp') {
    const b = doc.contentBounds(cur.ids[0]);
    if (!b) { toast('This layer has nothing to warp'); return; }
    warp = new WarpBox(b, cur.box.isIdentity() ? null : cur.box.matrix());
  }
  freeTx.value = { ...cur, mode, warp };
  refreshTransform();
}

export function setTransformFields(v: Parameters<FreeBox['setFields']>[0]): void {
  const s = freeTx.peek();
  if (!s) return;
  if (s.link && (v.w !== undefined || v.h !== undefined)) {
    const b = s.box;
    if (v.w !== undefined && v.h === undefined) v = { ...v, h: (b.sy / b.sx) * v.w };
    else if (v.h !== undefined && v.w === undefined) v = { ...v, w: (b.sx / b.sy) * v.h };
  }
  s.box.setFields(v);
  refreshTransform();
}

export function setTransformRef(fx: number, fy: number): void { freeTx.peek()?.box.setRef(fx, fy); refreshTransform(); }
export function setTransformInterp(i: Interpolation): void { const s = freeTx.peek(); if (s) { freeTx.value = { ...s, interp: i }; refreshTransform(); } }
export function setTransformLink(on: boolean): void { const s = freeTx.peek(); if (s) freeTx.value = { ...s, link: on }; }
export function setWarpPreset(preset: Parameters<WarpBox['setPreset']>[0], bend: number): void {
  const s = freeTx.peek();
  if (!s?.warp) return;
  s.warp.setPreset(preset, bend);
  refreshTransform();
}

function makeMode(tab: DocTab): CanvasMode {
  let pending: Promise<void> | null = null;
  return {
    id: 'freeTransform',
    cursor: 'default',
    onDown(ctx, p) {
      const s = freeTx.peek();
      const h = hidden;
      if (!s || !h || p.button !== 0 || pending) return;
      const coarse = p.pointerType !== 'mouse';
      if (s.warp) {
        const hit = s.warp.hit(p.doc, ctx, coarse);
        if (hit !== null) s.warp.begin(hit, p.doc);
        return;
      }
      const hit = s.box.hit(p.doc, ctx, coarse, s.mode);
      if (!hit) return;
      if (hit.length <= 2 && hit !== 'ref') {
        const op = FreeBox.opFor(hit as never, s.mode, { shift: p.shift, alt: p.alt, ctrl: p.ctrl }, s.box.distorted);
        if ((op === 'distort' || op === 'perspective') && s.ids.some((id) => isVector(tab.doc.getNode(id)))) {
          pending = rasteriseVectors().then(() => { pending = null; });
          return;
        }
      }
      h.snap = hit === 'rotate' || hit === 'ref' ? null : beginSnap(tab, s.ids);
      s.box.begin(hit, p.doc);
      ctx.setCursor(s.box.cursorFor(hit));
    },
    onMove(ctx, p) {
      const s = freeTx.peek();
      if (!s) return;
      if (s.warp) { if (s.warp.dragging) { s.warp.update(p.doc); refreshTransform(); } return; }
      if (!s.box.dragging) return;
      const mods = { shift: p.shift, alt: p.alt, ctrl: p.ctrl };
      const handle = s.box.dragHandle;
      const sn = hidden?.snap;
      if (sn && handle === 'move') {
        s.box.update(p.doc, mods, s.mode);
        const { dx, dy } = sn.rect(boundsOf(s.box.corners()), p.alt);
        if (dx || dy) s.box.update({ x: p.doc.x + dx, y: p.doc.y + dy }, mods, s.mode);
      } else if (sn && handle) {
        const side = handle === 'n' || handle === 's' ? { x: false, y: true } : handle === 'e' || handle === 'w' ? { x: true, y: false } : { x: true, y: true };
        const axisAligned = !s.box.distorted && s.box.angle === 0 && s.box.f.ex.y === 0;
        const at = axisAligned ? sn.point(p.doc, p.alt, side) : p.doc;
        s.box.update(at, mods, s.mode);
        sn.updateSmart(boundsOf(s.box.corners()));
      } else {
        s.box.update(p.doc, mods, s.mode);
      }
      refreshTransform();
      ctx.redrawOverlay();
    },
    onUp(ctx) {
      const s = freeTx.peek();
      if (!s) return;
      s.warp?.end();
      s.box.end();
      hidden?.snap?.end();
      if (hidden) hidden.snap = null;
      ctx.setCursor(null);
      refreshTransform();
    },
    onCancel(ctx) {
      const s = freeTx.peek();
      s?.box.end(); s?.warp?.end();
      hidden?.snap?.end();
      ctx.setCursor(null);
    },
    onHover(ctx, p) {
      const s = freeTx.peek();
      if (!s || !p) return;
      const coarse = p.pointerType !== 'mouse';
      if (s.warp) { const hit = s.warp.hit(p.doc, ctx, coarse); ctx.setCursor(hit === null ? null : hit === 'move' ? 'move' : 'pointer'); return; }
      ctx.setCursor(s.box.cursorFor(s.box.hit(p.doc, ctx, coarse, s.mode)));
    },
    onKey(_ctx, e) {
      const s = freeTx.peek();
      if (!s) return false;
      const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const v = d[e.key];
      if (v && !s.warp && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const k = e.shiftKey ? 10 : 1;
        const r = s.box.refDoc();
        s.box.setFields({ x: r.x + v[0] * k, y: r.y + v[1] * k });
        refreshTransform();
        return true;
      }
      return false;
    },
    renderOverlay(ctx, g) {
      const s = freeTx.peek();
      if (!s || activeTab.peek()?.key !== tab.key) return;
      if (s.warp) drawWarp(g, ctx, s.warp);
      else drawFreeBox(g, ctx, s.box, s.mode);
    },
  };
}
