// Marquee tools: Rectangle, Ellipse, Single row, Single column.
// Photoshop rules: Shift / Alt / Shift+Alt held as the drag starts mean add / subtract /
// intersect; pressed AFTER the drag started they mean square-or-circle and from-the-centre.
// Space while dragging moves the marquee. In New mode, dragging inside an existing selection
// moves its outline (not the pixels). A click without a drag deselects.
import { createMask, ellipseMask, rectMask, selectionFromMask, commands as cmds, type Mask, type Point, type Rect } from '@/engine';
import { deselect } from '@/app/layerOps';
import { antsTransform } from '@/app/selectionState';
import { toast, toolOptions } from '@/app/state';
import { errorText } from '@/app/util';
import { dragRect, roundRect, strokeMarquee } from './dragRect';
import type { SelectMode } from './options';
import { commitSelectionMask, gestureMode } from './selectCommon';
import type { Tool, ToolContext, ToolPointer } from './types';
import { beginSnap, type Snapper } from '@/app/snap';

/** Integer shift of a mask (pixels moved off the document are dropped). */
export function shiftMask(m: Mask, dx: number, dy: number): Mask {
  const out = createMask(m.w, m.h);
  const { w, h } = m;
  const x0 = Math.max(0, dx), x1 = Math.min(w, w + dx);
  if (x1 <= x0) return out;
  for (let y = 0; y < h; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= h) continue;
    out.data.set(m.data.subarray(sy * w + x0 - dx, sy * w + x1 - dx), y * w + x0);
  }
  return out;
}

export function hardEdges(m: Mask): Mask {
  const d = m.data;
  for (let i = 0; i < d.length; i++) d[i] = d[i] >= 128 ? 255 : 0;
  return m;
}

/** Applies the Style option (fixed ratio / fixed size) to a drag. */
function styledRect(start: Point, now: Point, constrain: boolean, centre: boolean): Rect {
  const o = toolOptions.peek().select;
  if (o.style === 'size') {
    const w = Math.max(1, o.fixedW), h = Math.max(1, o.fixedH);
    return centre ? { x: now.x - w / 2, y: now.y - h / 2, w, h } : { x: now.x, y: now.y, w, h };
  }
  if (o.style === 'ratio') {
    const ratio = Math.max(0.001, o.fixedW) / Math.max(0.001, o.fixedH);
    let dx = now.x - start.x, dy = now.y - start.y;
    const ax = Math.abs(dx), ay = Math.abs(dy);
    if (ax / ratio > ay) dy = Math.sign(dy || 1) * (ax / ratio);
    else dx = Math.sign(dx || 1) * (ay * ratio);
    return dragRect(start, { x: start.x + dx, y: start.y + dy }, false, centre);
  }
  return dragRect(start, now, constrain, centre);
}

function makeMarquee(kind: 'rect' | 'ellipse'): Tool {
  let start: Point | null = null;
  let now: Point | null = null;
  let mode: SelectMode = 'replace';
  let shiftLatched = false, altLatched = false;
  let constrain = false, centre = false;
  let moving: { from: Point; dx: number; dy: number } | null = null;
  let space: { down: boolean; last: Point | null } = { down: false, last: null };
  let keyHandlers: (() => void) | null = null;
  let snap: Snapper | null = null;

  const rectNow = () => (start && now ? styledRect(start, now, constrain, centre) : null);

  const listenSpace = (ctx: ToolContext) => {
    const kd = (e: KeyboardEvent) => { if (e.code === 'Space') { space.down = true; space.last = null; e.preventDefault(); } };
    const ku = (e: KeyboardEvent) => { if (e.code === 'Space') { space.down = false; space.last = null; ctx.redrawOverlay(); } };
    window.addEventListener('keydown', kd, true);
    window.addEventListener('keyup', ku, true);
    keyHandlers = () => { window.removeEventListener('keydown', kd, true); window.removeEventListener('keyup', ku, true); };
  };
  const stopSpace = () => { keyHandlers?.(); keyHandlers = null; space = { down: false, last: null }; };

  const reset = () => { start = null; now = null; moving = null; antsTransform.m = null; stopSpace(); snap?.end(); snap = null; };

  return {
    id: kind === 'rect' ? 'selectRect' : 'selectEllipse',
    cursor: 'crosshair',
    onDown(ctx, p) {
      if (p.button !== 0) return;
      const g = gestureMode(ctx, p);
      mode = g.mode;
      // Modifiers that chose the combine mode do not also constrain; pressed again later they do.
      shiftLatched = g.fromModifiers && p.shift; altLatched = g.fromModifiers && p.alt;
      const sel = ctx.doc.selection;
      const ix = Math.floor(p.doc.x), iy = Math.floor(p.doc.y);
      if (sel && g.mode === 'replace' && !g.fromModifiers && toolOptions.peek().select.style !== 'size'
        && ix >= 0 && iy >= 0 && ix < sel.mask.w && iy < sel.mask.h && sel.mask.data[iy * sel.mask.w + ix] > 127) {
        moving = { from: p.doc, dx: 0, dy: 0 };
        ctx.setCursor('move');
        return;
      }
      snap = beginSnap(ctx.tab, [], { snapLayers: false });
      start = snap.point(p.doc, p.alt);
      now = start;
      constrain = false;
      centre = false;
      listenSpace(ctx);
    },
    onMove(ctx, p) {
      if (moving) {
        moving.dx = Math.round(p.doc.x - moving.from.x);
        moving.dy = Math.round(p.doc.y - moving.from.y);
        antsTransform.m = [1, 0, 0, 1, moving.dx, moving.dy];
        ctx.redrawOverlay();
        return;
      }
      if (!start || !now) return;
      if (space.down) {
        if (space.last) {
          const dx = p.doc.x - space.last.x, dy = p.doc.y - space.last.y;
          start = { x: start.x + dx, y: start.y + dy };
        }
        space.last = p.doc;
      }
      now = snap && !space.down ? snap.point(p.doc, p.alt) : p.doc;
      if (!p.shift) shiftLatched = false;
      if (!p.alt) altLatched = false;
      constrain = p.shift && !shiftLatched;
      centre = p.alt && !altLatched;
      const sr = rectNow();
      if (sr && snap) snap.updateSmart(sr);
      ctx.redrawOverlay();
    },
    onUp(ctx: ToolContext, p: ToolPointer) {
      if (moving) {
        const { dx, dy } = moving;
        reset();
        ctx.setCursor(null);
        ctx.redrawOverlay();
        const sel = ctx.doc.selection;
        if (!sel || (dx === 0 && dy === 0)) return;
        try {
          const next = selectionFromMask(shiftMask(sel.mask, dx, dy));
          ctx.doc.history.push(cmds.setSelection(ctx.doc, next));
          if (!next) toast('The selection moved off the document');
        } catch (e) { toast(errorText(e), 'error'); }
        return;
      }
      if (!start) return;
      void p;
      const r = rectNow();
      const fixed = toolOptions.peek().select.style === 'size';
      reset();
      ctx.redrawOverlay();
      if (!r) return;
      if (!fixed && r.w * ctx.view.zoom < 3 && r.h * ctx.view.zoom < 3) {
        if (mode === 'replace') deselect();
        return;
      }
      const rr = roundRect(r);
      if (rr.w < 1 || rr.h < 1) return;
      try {
        const W = ctx.doc.width, H = ctx.doc.height;
        let m = kind === 'rect' ? rectMask(W, H, rr) : ellipseMask(W, H, rr);
        if (kind === 'ellipse' && !toolOptions.peek().select.antialias) m = hardEdges(m);
        commitSelectionMask(ctx.tab, m, mode);
      } catch (e) {
        toast(errorText(e), 'error');
      }
    },
    onCancel(ctx) { reset(); ctx.setCursor(null); ctx.redrawOverlay(); },
    onKey(_ctx, e) {
      if (e.key === 'Escape') { deselect(); return true; }
      return false;
    },
    renderOverlay(ctx, g) {
      const r = rectNow();
      if (!r) return;
      const a = ctx.toScreen({ x: r.x, y: r.y });
      strokeMarquee(g, { x: a.x, y: a.y, w: r.w * ctx.view.zoom, h: r.h * ctx.view.zoom }, kind === 'ellipse');
    },
  };
}

function makeLine(axis: 'row' | 'column'): Tool {
  return {
    id: axis === 'row' ? 'selectRow' : 'selectColumn',
    cursor: 'crosshair',
    onDown(ctx, p) {
      if (p.button !== 0) return;
      const { mode } = gestureMode(ctx, p);
      const W = ctx.doc.width, H = ctx.doc.height;
      const x = Math.floor(p.doc.x), y = Math.floor(p.doc.y);
      if ((axis === 'row' && (y < 0 || y >= H)) || (axis === 'column' && (x < 0 || x >= W))) return;
      const r = axis === 'row' ? { x: 0, y, w: W, h: 1 } : { x, y: 0, w: 1, h: H };
      commitSelectionMask(ctx.tab, rectMask(W, H, r), mode, 0);
    },
    onMove() {},
    onUp() {},
    onKey(_ctx, e) {
      if (e.key === 'Escape') { deselect(); return true; }
      return false;
    },
  };
}

export const selectRectTool = makeMarquee('rect');
export const selectEllipseTool = makeMarquee('ellipse');
export const selectRowTool = makeLine('row');
export const selectColumnTool = makeLine('column');
