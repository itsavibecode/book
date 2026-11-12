// Lasso group: freehand Lasso (drag; letting go closes), Polygonal lasso (click corners; a click
// on the start point, a double-click or Enter closes; Backspace removes the last corner; Esc
// cancels; Alt-drag draws freehand for that stretch) and Magnetic lasso (click to start, move to
// trace an edge, click to force an anchor, Backspace undoes one, double-click or Enter closes).
// All of them use the four combine modes, Feather and Anti-alias from the shared select options.
import { signal } from '@preact/signals';
import { createMagneticLasso, polygonMask, type MagneticLassoLike, type Point } from '@/engine';
import { deselect } from '@/app/layerOps';
import { toast, toolOptions, type DocTab } from '@/app/state';
import { errorText } from '@/app/util';
import type { SelectMode } from './options';
import { coarse, commitSelectionMask, drawAnchor, gestureMode, strokePath } from './selectCommon';
import type { Tool, ToolContext, ToolPointer } from './types';

/** Corners placed so far by the polygonal or magnetic lasso (drives the Close / Undo point chips). */
export const lassoPoints = signal(0);

function closeAndCommit(tab: DocTab, pts: Point[], mode: SelectMode): void {
  if (pts.length < 3) { if (mode === 'replace') deselect(); return; }
  try {
    const m = polygonMask(tab.doc.width, tab.doc.height, pts, toolOptions.peek().select.antialias);
    commitSelectionMask(tab, m, mode);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

function screenDist(ctx: ToolContext, a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y) * ctx.view.zoom;
}

// ---- freehand ----------------------------------------------------------------------------------

function makeFreehand(): Tool {
  let pts: Point[] = [];
  let mode: SelectMode = 'replace';
  let tab: DocTab | null = null;
  return {
    id: 'lassoFree',
    cursor: 'crosshair',
    onDown(ctx, p) {
      if (p.button !== 0) return;
      mode = gestureMode(ctx, p).mode;
      pts = [p.doc];
      tab = ctx.tab;
    },
    onMove(ctx, p) {
      if (!pts.length) return;
      for (const c of p.coalesced) {
        if (screenDist(ctx, pts[pts.length - 1], c.doc) >= 1.5) pts.push(c.doc);
      }
      ctx.redrawOverlay();
    },
    onUp(ctx, p) {
      if (!pts.length || !tab) return;
      pts.push(p.doc);
      const list = pts;
      pts = [];
      ctx.redrawOverlay();
      let span = 0;
      for (const q of list) span = Math.max(span, screenDist(ctx, list[0], q));
      if (span < 3) { if (mode === 'replace') deselect(); return; }
      closeAndCommit(tab, list, mode);
    },
    onCancel(ctx) { pts = []; ctx.redrawOverlay(); },
    onKey(ctx, e) {
      if (e.key === 'Escape') { if (pts.length) { pts = []; ctx.redrawOverlay(); } else deselect(); return true; }
      return false;
    },
    renderOverlay(ctx, g) {
      if (pts.length < 2) return;
      strokePath(g, pts.map((q) => ctx.toScreen(q)));
    },
  };
}

// ---- polygonal ---------------------------------------------------------------------------------

interface PolyState { pts: Point[]; mode: SelectMode; tab: DocTab; freehand: boolean; downAt: Point | null }

function makePolygon(): Tool & { reset(): void; close(): void; undoPoint(): void } {
  let st: PolyState | null = null;
  let hover: Point | null = null;
  let redraw: (() => void) | null = null;
  const sync = () => { lassoPoints.value = st ? st.pts.length : 0; redraw?.(); };

  const close = () => {
    if (!st) return;
    const s = st;
    st = null;
    hover = null;
    sync();
    closeAndCommit(s.tab, dedupe(s.pts), s.mode);
  };
  const undoPoint = () => {
    if (!st) return;
    st.pts.pop();
    if (!st.pts.length) st = null;
    sync();
  };

  const tool = {
    id: 'lassoPoly',
    cursor: 'crosshair',
    reset() { st = null; hover = null; sync(); },
    close,
    undoPoint,
    onDown(ctx: ToolContext, p: ToolPointer) {
      if (p.button !== 0) return;
      redraw = ctx.redrawOverlay;
      if (st && st.tab !== ctx.tab) st = null;
      if (!st) {
        st = { pts: [p.doc], mode: gestureMode(ctx, p).mode, tab: ctx.tab, freehand: false, downAt: p.doc };
        sync();
        return;
      }
      const near = (coarse(p) ? 16 : 8);
      if (st.pts.length >= 3 && screenDist(ctx, st.pts[0], p.doc) <= near) { close(); return; }
      st.pts.push(p.doc);
      st.downAt = p.doc;
      st.freehand = p.alt;
      sync();
    },
    onMove(ctx: ToolContext, p: ToolPointer) {
      hover = p.doc;
      if (st && (p.alt || st.freehand) && st.downAt) {
        st.freehand = true;
        for (const c of p.coalesced) {
          if (screenDist(ctx, st.pts[st.pts.length - 1], c.doc) >= 1.5) st.pts.push(c.doc);
        }
      }
      ctx.redrawOverlay();
    },
    onUp(ctx: ToolContext) {
      if (st) { st.freehand = false; st.downAt = null; sync(); }
      ctx.redrawOverlay();
    },
    onHover(ctx: ToolContext, p: ToolPointer | null) {
      hover = p ? p.doc : null;
      if (st) ctx.redrawOverlay();
    },
    onDoubleClick() { if (st && st.pts.length >= 3) close(); },
    onCancel() { /* a pointer cancel keeps the corners already placed */ },
    onKey(ctx: ToolContext, e: KeyboardEvent) {
      if (e.key === 'Enter') { if (st) { close(); return true; } return false; }
      if (e.key === 'Backspace' || e.key === 'Delete') { if (st) { undoPoint(); return true; } return false; }
      if (e.key === 'Escape') { if (st) { st = null; sync(); } else deselect(); ctx.redrawOverlay(); return true; }
      return false;
    },
    renderOverlay(ctx: ToolContext, g: CanvasRenderingContext2D) {
      if (!st) return;
      const s = st.pts.map((q) => ctx.toScreen(q));
      strokePath(g, s, false, hover ? ctx.toScreen(hover) : undefined);
      const nearStart = hover && st.pts.length >= 3 && screenDist(ctx, st.pts[0], hover) <= 8;
      drawAnchor(g, s[0], !!nearStart);
    },
  };
  return tool;
}

/** Drops consecutive duplicates (a double-click adds the same corner twice). */
function dedupe(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q.x - p.x) > 0.5 || Math.abs(q.y - p.y) > 0.5) out.push(p);
  }
  return out;
}

// ---- magnetic ----------------------------------------------------------------------------------

function makeMagnetic(): Tool & { reset(): void; close(): void; undoPoint(): void } {
  let lasso: MagneticLassoLike | null = null;
  let tab: DocTab | null = null;
  let mode: SelectMode = 'replace';
  let live: Point[] = [];
  let start: Point | null = null;
  let downMoved = false;
  let redraw: (() => void) | null = null;
  const sync = () => { lassoPoints.value = lasso ? lasso.points.length : 0; redraw?.(); };

  // The engine fixes anchors itself while tracing (the Frequency option), so the committed
  // points can grow during trace(); the overlay always redraws from lasso.points.
  const trace = (p: Point) => {
    if (!lasso) return;
    const before = lasso.points.length;
    try { live = lasso.trace(p); } catch (e) { toast(errorText(e), 'error'); reset(); return; }
    if (lasso.points.length !== before) sync();
  };
  const reset = () => { lasso = null; tab = null; live = []; start = null; sync(); };
  const close = () => {
    if (!lasso || !tab) return;
    let poly: Point[];
    try { poly = lasso.close(); } catch (e) { toast(errorText(e), 'error'); reset(); return; }
    const t = tab, m = mode;
    reset();
    closeAndCommit(t, poly, m);
  };
  const undoPoint = () => {
    if (!lasso) return;
    if (lasso.points.length <= 1) { reset(); return; }
    try { lasso.undoAnchor(); } catch (e) { toast(errorText(e), 'error'); }
    live = [];
    sync();
  };

  return {
    id: 'lassoMagnetic',
    cursor: 'crosshair',
    reset,
    close,
    undoPoint,
    onDown(ctx, p) {
      if (p.button !== 0) return;
      redraw = ctx.redrawOverlay;
      downMoved = false;
      if (lasso && tab !== ctx.tab) reset();
      if (!lasso) {
        const o = toolOptions.peek().lasso;
        try {
          lasso = createMagneticLasso(ctx.compositor, ctx.doc, { width: o.width, contrast: o.contrast, frequency: o.frequency });
          lasso.start(p.doc);
        } catch (e) { toast(errorText(e), 'error'); lasso = null; return; }
        tab = ctx.tab;
        mode = gestureMode(ctx, p).mode;
        start = p.doc;
        sync();
        return;
      }
      const near = coarse(p) ? 16 : 8;
      if (start && lasso.points.length >= 3 && screenDist(ctx, start, p.doc) <= near) { close(); return; }
      try { lasso.anchor(p.doc); live = []; } catch (e) { toast(errorText(e), 'error'); }
      sync();
    },
    onMove(ctx, p) {
      downMoved = true;
      trace(p.doc);
      ctx.redrawOverlay();
    },
    onUp(ctx, p) {
      // On touch the finger drags the trace; lifting it fixes the path there.
      if (lasso && downMoved && p.pointerType === 'touch') {
        try { lasso.anchor(p.doc); live = []; } catch { /* ignore */ }
        sync();
      }
      ctx.redrawOverlay();
    },
    onHover(ctx, p) {
      if (!lasso || !p) return;
      trace(p.doc);
      ctx.redrawOverlay();
    },
    onDoubleClick() { if (lasso && lasso.points.length >= 3) close(); },
    onCancel() { /* keep the path; Esc clears it */ },
    onKey(ctx, e) {
      if (e.key === 'Enter') { if (lasso) { close(); return true; } return false; }
      if (e.key === 'Backspace' || e.key === 'Delete') { if (lasso) { undoPoint(); return true; } return false; }
      if (e.key === 'Escape') { if (lasso) reset(); else deselect(); ctx.redrawOverlay(); return true; }
      return false;
    },
    renderOverlay(ctx, g) {
      if (!lasso) return;
      const fixed = lasso.points.map((q) => ctx.toScreen(q));
      strokePath(g, [...fixed, ...live.map((q) => ctx.toScreen(q))]);
      if (fixed.length) drawAnchor(g, fixed[0], true);
    },
  };
}

export const lassoFreeTool = makeFreehand();
export const lassoPolyTool = makePolygon();
export const lassoMagneticTool = makeMagnetic();

/** Clears half-built polygons when the tool changes. */
export function resetLassos(): void {
  lassoPolyTool.reset();
  lassoMagneticTool.reset();
}

/** Close / Undo point chips in the context bar (the touch path for both lassos). */
export function closeLasso(id: 'lassoPoly' | 'lassoMagnetic'): void {
  (id === 'lassoPoly' ? lassoPolyTool : lassoMagneticTool).close();
}
export function undoLassoPoint(id: 'lassoPoly' | 'lassoMagnetic'): void {
  (id === 'lassoPoly' ? lassoPolyTool : lassoMagneticTool).undoPoint();
}

/** Drops the half-built path without changing the selection (the Cancel chip). */
export function cancelLasso(id: 'lassoPoly' | 'lassoMagnetic'): void {
  (id === 'lassoPoly' ? lassoPolyTool : lassoMagneticTool).reset();
}
