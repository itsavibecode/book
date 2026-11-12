// Paint bucket: one click = one flood fill on the active pixel layer, one history step. With the
// layer mask as the paint target it fills the mask with the foreground colour's lightness.
import { beginMaskEdit, beginRasterEdit, fillMask, fillSelection, floodFill, type DocumentLike, type RGBA } from '@/engine';
import { peekMaskPaintNode } from '@/app/selectionState';
import { maskValueOf } from './maskPaint';
import { activeTab, foreground, toast, toolOptions } from '@/app/state';
import { errorText } from '@/app/util';
import { paintTarget } from './paintTarget';
import type { Tool } from './types';

export const fillTool: Tool = {
  id: 'fill',
  cursor: 'crosshair',
  onDown(ctx, p) {
    if (p.button !== 0) return;
    const { x, y } = p.doc;
    if (x < 0 || y < 0 || x >= ctx.doc.width || y >= ctx.doc.height) return;
    const o = toolOptions.peek().fill;
    const maskNode = peekMaskPaintNode(ctx.tab);
    if (maskNode) {
      fillMaskNow(ctx.doc, maskNode.id, { x: Math.floor(x), y: Math.floor(y) }, o.tolerance, o.contiguous);
      return;
    }
    const node = paintTarget(ctx, 'Fill');
    if (!node) return;
    try {
      const session = beginRasterEdit(ctx.doc, node.id);
      const rect = floodFill(session, ctx.doc, { x: Math.floor(x), y: Math.floor(y) }, foreground.peek(), o.tolerance, o.contiguous);
      if (rect) {
        session.flush(rect);
        ctx.doc.history.record(session.commit('Fill'));
      } else {
        session.cancel();
      }
    } catch (e) {
      toast(errorText(e), 'error');
    }
  },
  onMove() {},
  onUp() {},
};

/** 'Fill selection' button in the context bar and Edit > Fill (whole layer when nothing is selected). */
export function fillSelectionNow(colour: RGBA = foreground.peek()): void {
  const tab = activeTab.peek();
  if (!tab) return;
  const ctx = {
    tab, doc: tab.doc, compositor: tab.compositor, view: tab.view,
    redrawOverlay() {}, setCursor() {}, toScreen: (p: { x: number; y: number }) => p, toDoc: (p: { x: number; y: number }) => p,
  };
  const maskNode = peekMaskPaintNode(tab);
  if (maskNode) { fillMaskNow(tab.doc, maskNode.id, null, 0, false, colour); return; }
  const node = paintTarget(ctx, 'Fill');
  if (!node) return;
  try {
    const session = beginRasterEdit(tab.doc, node.id);
    const rect = fillSelection(session, tab.doc, colour);
    if (rect) {
      session.flush(rect);
      tab.doc.history.record(session.commit('Fill selection'));
    } else {
      session.cancel();
    }
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

function fillMaskNow(doc: DocumentLike, id: string, at: { x: number; y: number } | null, tolerance: number, contiguous: boolean, colour: RGBA = foreground.peek()): void {
  const n = doc.getNode(id);
  if (n?.locked) { toast('This layer is locked; unlock it in the Layers panel to change it'); return; }
  try {
    const session = beginMaskEdit(doc, id);
    const rect = fillMask(session, doc, at, maskValueOf(colour), tolerance, contiguous);
    if (rect) {
      session.flush(rect);
      doc.history.record(session.commit('Fill mask'));
    } else {
      session.cancel();
    }
  } catch (e) {
    toast(errorText(e), 'error');
  }
}
