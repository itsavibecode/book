// Move tool: drag the active layer (or the topmost layer under the pointer with Auto-select),
// resize shapes and text with the handles, nudge with the arrow keys, drag guides. Moves snap to
// guides, the grid, the document and other layers, with smart guides (Alt suspends snapping).
// With "Transform controls" on, the free-transform box shows and dragging a handle starts it.
// Every drag is one undo step: setProps commands share a mergeKey so History folds them.
import { commands as cmds, samplePixel, type AnyNode, type DocumentLike, type Point, type Rect } from '@/engine';
import { setActiveNode } from '@/app/docs';
import { activeNode } from '@/app/layerOps';
import { activeTab, openModal, toast, toolOptions } from '@/app/state';
import { errorText } from '@/app/util';
import { beginSnap, type Snapper } from '@/app/snap';
import { guideAt, guideDrag, hoverGuide, moveGuide, removeGuide, viewAids } from '@/app/guides';
import { gestureHandoff } from '@/app/selectionState';
import { freeTx, startFreeTransform, transformTargets } from '@/app/freeTransform';
import { FreeBox, frameFromRect } from '@/app/transformModel';
import { drawFreeBox } from '@/ui/overlays/transformDraw';
import { editActiveText } from './text';
import type { Tool, ToolContext, ToolPointer } from './types';

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

let drag: null | {
  id: string; start: Point; orig: { x: number; y: number }; key: string; group: boolean; moved: boolean;
  handle: Handle | null; origRect: Rect; origSize: number; origWidth: number | null; bounds: Rect | null; snap: Snapper | null;
} = null;
let guideMove: null | { id: string; axis: 'h' | 'v'; snap: Snapper } = null;
let groupDelta: Point = { x: 0, y: 0 };
let dragCounter = 0;

function leafNodes(n: AnyNode): AnyNode[] {
  return n.type === 'group' ? n.children.flatMap(leafNodes) : [n];
}

/** Topmost visible leaf layer with a painted pixel (or shape/text box) under p. */
export function nodeAt(ctx: ToolContext, p: Point): AnyNode | null {
  const doc = ctx.doc;
  for (const r of doc.flatten()) {
    const n = r.node;
    if (n.type === 'group' || !n.visible) continue;
    let hidden = false;
    for (let g = doc.parentOf(n.id); g && g !== doc.root; g = doc.parentOf(g.id)) if (!g.visible) hidden = true;
    if (hidden) continue;
    // contentBounds is tight (painted pixels), so most misses never sample.
    const b = doc.contentBounds(n.id);
    if (!b || p.x < b.x || p.y < b.y || p.x >= b.x + b.w || p.y >= b.y + b.h) continue;
    if (n.type !== 'raster') return n;
    try {
      const c = samplePixel(ctx.compositor, doc, { x: Math.floor(p.x), y: Math.floor(p.y) }, n.id);
      if (c && c[3] > 8) return n;
    } catch { return n; }
  }
  return null;
}

function handlePoints(b: Rect): Record<Handle, Point> {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, r = b.x + b.w, btm = b.y + b.h;
  return { nw: { x: b.x, y: b.y }, n: { x: cx, y: b.y }, ne: { x: r, y: b.y }, e: { x: r, y: cy }, se: { x: r, y: btm }, s: { x: cx, y: btm }, sw: { x: b.x, y: btm }, w: { x: b.x, y: cy } };
}

function handlesFor(n: AnyNode): Handle[] {
  if (n.type === 'shape') return HANDLES;
  if (n.type === 'text') return ['nw', 'ne', 'se', 'sw', 'e', 'w'];
  return [];
}

/** Shape and text resize handles only apply while the layer has no rotation or skew. */
function plainVector(n: AnyNode): boolean {
  if (n.type !== 'shape' && n.type !== 'text') return false;
  const [a, b, c, d] = n.matrix;
  return a === 1 && b === 0 && c === 0 && d === 1;
}

function handleAt(ctx: ToolContext, n: AnyNode, screen: Point): Handle | null {
  if (!plainVector(n)) return null;
  const b = ctx.doc.nodeBounds(n.id);
  if (!b) return null;
  const pts = handlePoints(b);
  for (const h of handlesFor(n)) {
    const s = ctx.toScreen(pts[h]);
    if (Math.abs(s.x - screen.x) <= 7 && Math.abs(s.y - screen.y) <= 7) return h;
  }
  return null;
}

function resizedRect(o: Rect, h: Handle, dx: number, dy: number, keepAspect: boolean): Rect {
  let { x, y, w, h: hh } = o;
  if (h.includes('w')) { x += dx; w -= dx; }
  if (h.includes('e')) w += dx;
  if (h.includes('n')) { y += dy; hh -= dy; }
  if (h.includes('s')) hh += dy;
  if (keepAspect && h.length === 2 && o.w > 0 && o.h > 0) {
    const s = Math.max(w / o.w, hh / o.h);
    const nw = o.w * s, nh = o.h * s;
    if (h.includes('w')) x = o.x + o.w - nw;
    if (h.includes('n')) y = o.y + o.h - nh;
    w = nw; hh = nh;
  }
  if (w < 0) { x += w; w = -w; }
  if (hh < 0) { y += hh; hh = -hh; }
  return { x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(hh)) };
}

function push(doc: DocumentLike, id: string, patch: Partial<AnyNode>, key: string): void {
  try { doc.history.push(cmds.setProps(doc, id, patch, key)); } catch (e) { toast(errorText(e), 'error'); }
}

function nudge(ctx: ToolContext, dx: number, dy: number): void {
  const ids = transformTargets(ctx.doc);
  if (!ids.length) return;
  const nodes = ids.map((id) => ctx.doc.getNode(id)!).filter(Boolean);
  if (nodes.some((n) => n.locked)) { toast('This layer is locked'); return; }
  const leaves = nodes.flatMap(leafNodes).filter((l) => !l.locked);
  if (leaves.length === 1) { push(ctx.doc, leaves[0].id, { x: leaves[0].x + dx, y: leaves[0].y + dy }, `nudge:${leaves[0].id}`); return; }
  try { ctx.doc.history.push(cmds.batch('Nudge', leaves.map((l) => cmds.setProps(ctx.doc, l.id, { x: l.x + dx, y: l.y + dy })))); } catch (e) { toast(errorText(e), 'error'); }
}

/** The transform-controls box for the active layers (Move tool option), or null. */
function controlsBox(ctx: ToolContext): FreeBox | null {
  if (!toolOptions.peek().move.showTransform || freeTx.peek()) return null;
  const ids = transformTargets(ctx.doc);
  let u: Rect | null = null;
  for (const id of ids) {
    const b = ctx.doc.contentBounds(id);
    if (b) u = u ? { x: Math.min(u.x, b.x), y: Math.min(u.y, b.y), w: Math.max(u.x + u.w, b.x + b.w) - Math.min(u.x, b.x), h: Math.max(u.y + u.h, b.y + b.h) - Math.min(u.y, b.y) } : { ...b };
  }
  return u && u.w > 0 && u.h > 0 ? new FreeBox(frameFromRect(u)) : null;
}

function startGuideDrag(ctx: ToolContext, p: ToolPointer): boolean {
  const a = viewAids.peek();
  if (!a.guides || a.lockGuides) return false;
  const g = guideAt(ctx.tab, p.screen, p.pointerType === 'mouse' ? 4 : 12);
  if (!g) return false;
  guideMove = { id: g.id, axis: g.axis, snap: beginSnap(ctx.tab, []) };
  guideDrag.value = { axis: g.axis, pos: g.pos, id: g.id, remove: false };
  ctx.setCursor(g.axis === 'v' ? 'ew-resize' : 'ns-resize');
  return true;
}

function offCanvas(ctx: ToolContext, screen: Point): boolean {
  const el = ctx.tab && (document.querySelector('[data-testid="canvas"]') as HTMLElement | null);
  const r = el?.getBoundingClientRect();
  return !!r && (screen.x < 0 || screen.y < 0 || screen.x > r.width || screen.y > r.height);
}

export const moveTool: Tool = {
  id: 'move',
  cursor: 'default',
  onDown(ctx, p) {
    if (p.button !== 0) return;
    // Transform controls: a handle drag hands this pointer to Free transform.
    const box = controlsBox(ctx);
    const hit = box?.hit(p.doc, ctx, p.pointerType !== 'mouse', 'free');
    if (box && hit && hit !== 'move' && hit !== 'ref') {
      gestureHandoff.on = true;
      if (startFreeTransform('free', { quiet: true })) {
        const mode = freeTx.peek();
        // The session builds the same box from the same bounds, so the handle is in the same place.
        if (mode) { const h2 = mode.box.hit(p.doc, ctx, p.pointerType !== 'mouse', 'free'); if (h2) mode.box.begin(h2, p.doc); }
      }
      gestureHandoff.on = false;
      return;
    }
    if (startGuideDrag(ctx, p)) return;
    let n = activeNode(ctx.tab);
    const handle = n ? handleAt(ctx, n, p.screen) : null;
    if (!handle && (toolOptions.peek().move.autoSelect || p.ctrl || !n)) {
      const found = nodeAt(ctx, p.doc);
      if (found) { setActiveNode(ctx.tab, found.id); n = found; }
    }
    if (!n) return;
    if (n.locked) { toast('This layer is locked; unlock it in the Layers panel to move it'); return; }
    const b = ctx.doc.nodeBounds(n.id) ?? { x: n.x, y: n.y, w: 0, h: 0 };
    dragCounter++;
    drag = {
      id: n.id, start: p.doc, orig: { x: n.x, y: n.y }, key: `move:${dragCounter}`, group: n.type === 'group', moved: false,
      handle, origRect: n.type === 'shape' ? { x: n.x, y: n.y, w: n.w, h: n.h } : b,
      origSize: n.type === 'text' ? n.size : 0, origWidth: n.type === 'text' ? n.width : null,
      bounds: ctx.doc.contentBounds(n.id), snap: beginSnap(ctx.tab, [n.id]),
    };
    groupDelta = { x: 0, y: 0 };
  },
  onMove(ctx, p) {
    if (guideMove) {
      const pos = guideMove.axis === 'v' ? guideMove.snap.point(p.doc, p.alt, { x: true, y: false }).x : guideMove.snap.point(p.doc, p.alt, { x: false, y: true }).y;
      guideDrag.value = { axis: guideMove.axis, pos: Math.round(pos), id: guideMove.id, remove: offCanvas(ctx, p.screen) };
      return;
    }
    if (!drag) return;
    const n = ctx.doc.getNode(drag.id);
    if (!n) { drag = null; return; }
    let dx = Math.round(p.doc.x - drag.start.x), dy = Math.round(p.doc.y - drag.start.y);
    if (!drag.moved && Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    drag.moved = true;
    if (drag.handle && n.type === 'shape') {
      const r = resizedRect(drag.origRect, drag.handle, dx, dy, p.shift);
      push(ctx.doc, n.id, { x: r.x, y: r.y, w: r.w, h: r.h }, drag.key);
      drag.snap?.updateSmart(r);
    } else if (drag.handle && n.type === 'text') {
      const r = resizedRect(drag.origRect, drag.handle, dx, dy, true);
      if (drag.handle === 'e' || drag.handle === 'w') {
        const w = Math.max(8, Math.round((drag.origWidth ?? drag.origRect.w) + (drag.handle === 'e' ? dx : -dx)));
        push(ctx.doc, n.id, { width: w, x: drag.handle === 'w' ? drag.orig.x + dx : drag.orig.x }, drag.key);
      } else if (drag.origRect.w > 0) {
        const scale = r.w / drag.origRect.w;
        const size = Math.max(1, Math.round(drag.origSize * scale));
        push(ctx.doc, n.id, { size, x: drag.orig.x + (r.x - drag.origRect.x), y: drag.orig.y + (r.y - drag.origRect.y) }, drag.key);
      }
    } else {
      if (drag.snap && drag.bounds) {
        const s = drag.snap.rect({ ...drag.bounds, x: drag.bounds.x + dx, y: drag.bounds.y + dy }, p.alt);
        dx += Math.round(s.dx); dy += Math.round(s.dy);
      }
      if (drag.group) { groupDelta = { x: dx, y: dy }; ctx.redrawOverlay(); }
      else push(ctx.doc, n.id, { x: drag.orig.x + dx, y: drag.orig.y + dy }, drag.key);
    }
  },
  onUp(ctx, p) {
    if (guideMove) {
      const gm = guideMove;
      guideMove = null;
      gm.snap.end();
      const d = guideDrag.peek();
      guideDrag.value = null;
      ctx.setCursor(null);
      if (d && (d.remove || offCanvas(ctx, p.screen))) removeGuide(ctx.tab, gm.id);
      else if (d) moveGuide(ctx.tab, gm.id, d.pos);
      return;
    }
    if (!drag) return;
    const d = drag;
    drag = null;
    d.snap?.end();
    if (d.group && (groupDelta.x || groupDelta.y)) {
      const g = ctx.doc.getNode(d.id);
      if (g) {
        const leaves = leafNodes(g).filter((l) => !l.locked);
        try {
          ctx.doc.history.push(cmds.batch('Move', leaves.map((l) => cmds.setProps(ctx.doc, l.id, { x: l.x + groupDelta.x, y: l.y + groupDelta.y }))));
        } catch (e) { toast(errorText(e), 'error'); }
      }
    }
    groupDelta = { x: 0, y: 0 };
    ctx.redrawOverlay();
  },
  onCancel(ctx) {
    drag?.snap?.end();
    drag = null;
    if (guideMove) { guideMove.snap.end(); guideMove = null; guideDrag.value = null; }
    groupDelta = { x: 0, y: 0 };
    ctx.redrawOverlay();
  },
  onDoubleClick(ctx, p) {
    const g = viewAids.peek().guides ? guideAt(ctx.tab, p.screen, 4) : null;
    if (g) { openModal({ kind: 'tx', which: 'editGuide', guideId: g.id }); return; }
    const hit = nodeAt(ctx, p.doc);
    if (hit && hit.type === 'text') { setActiveNode(ctx.tab, hit.id); editActiveText(); }
  },
  onHover(ctx, p) {
    const n = activeNode(ctx.tab);
    const g = p && viewAids.peek().guides ? guideAt(ctx.tab, p.screen, p.pointerType === 'mouse' ? 4 : 12) : null;
    if (hoverGuide.peek() !== (g?.id ?? null)) hoverGuide.value = g?.id ?? null;
    if (g && !viewAids.peek().lockGuides) { ctx.setCursor(g.axis === 'v' ? 'ew-resize' : 'ns-resize'); return; }
    const box = p ? controlsBox(ctx) : null;
    const bh = box && p ? box.hit(p.doc, ctx, p.pointerType !== 'mouse', 'free') : null;
    if (box && bh && bh !== 'move' && bh !== 'ref') { ctx.setCursor(box.cursorFor(bh)); return; }
    const h = p && n ? handleAt(ctx, n, p.screen) : null;
    const cursors: Record<Handle, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };
    ctx.setCursor(h ? cursors[h] : null);
  },
  onKey(ctx, e) {
    const hg = hoverGuide.peek();
    if (hg && (e.key === 'Delete' || e.key === 'Backspace') && !viewAids.peek().lockGuides) {
      removeGuide(ctx.tab, hg);
      hoverGuide.value = null;
      return true;
    }
    const step = e.shiftKey ? 10 : 1;
    const map: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = map[e.key];
    if (d && !e.ctrlKey && !e.metaKey && !e.altKey) { nudge(ctx, d[0], d[1]); return true; }
    if (e.key === 'Enter' && editActiveText()) return true;
    return false;
  },
  renderOverlay(ctx, g) {
    if (activeTab.peek()?.key !== ctx.tab.key) return;
    const box = controlsBox(ctx);
    if (box) { drawFreeBox(g, ctx, box, 'free'); return; }
    // Outline of every selected layer's painted content (tight bounds, not the tile grid).
    for (const id of transformTargets(ctx.doc)) {
      const n = ctx.doc.getNode(id);
      if (!n || !n.visible) continue;
      let b = ctx.doc.contentBounds(id);
      if (!b) continue;
      if (drag?.group && drag.id === id) b = { ...b, x: b.x + groupDelta.x, y: b.y + groupDelta.y };
      const a = ctx.toScreen({ x: b.x, y: b.y });
      const w = b.w * ctx.view.zoom, h = b.h * ctx.view.zoom;
      g.save();
      g.lineWidth = 1;
      g.strokeStyle = '#4c8dff';
      g.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(w), Math.round(h));
      if (id === ctx.doc.activeId && plainVector(n)) {
        const pts = handlePoints(ctx.doc.nodeBounds(id) ?? b);
        for (const hd of handlesFor(n)) {
          const s = ctx.toScreen(pts[hd]);
          g.fillStyle = '#ffffff';
          g.fillRect(Math.round(s.x) - 4, Math.round(s.y) - 4, 9, 9);
          g.strokeStyle = '#4c8dff';
          g.lineWidth = 1.5;
          g.strokeRect(Math.round(s.x) - 4, Math.round(s.y) - 4, 9, 9);
        }
      }
      g.restore();
    }
  },
};
