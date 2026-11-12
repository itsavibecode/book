// Shared by every selection tool: the combine mode a gesture uses (Photoshop rules: Shift adds,
// Alt subtracts, Shift+Alt intersects, when held as the gesture starts), the feather applied on
// commit, and the overlay helpers for drawing a path being built.
import { featherMask, type Mask, type Point } from '@/engine';
import { combineSelection } from '@/app/layerOps';
import { toast, toolOptions, type DocTab } from '@/app/state';
import { errorText } from '@/app/util';
import type { SelectMode } from './options';
import type { ToolContext, ToolPointer } from './types';

export interface GestureMode { mode: SelectMode; fromModifiers: boolean }

/** Combine mode for a gesture that starts now. Modifiers only count when a selection exists. */
export function gestureMode(ctx: ToolContext, p: { shift: boolean; alt: boolean }): GestureMode {
  const base = toolOptions.peek().select.mode;
  const hasSel = !!ctx.doc.selection;
  if (hasSel && p.shift && p.alt) return { mode: 'intersect', fromModifiers: true };
  if (hasSel && p.shift) return { mode: 'add', fromModifiers: true };
  if (hasSel && p.alt) return { mode: 'subtract', fromModifiers: true };
  return { mode: base, fromModifiers: false };
}

/** Applies the Feather option, then combines with the selection as one history step. */
export function commitSelectionMask(tab: DocTab, mask: Mask, mode: SelectMode, feather = toolOptions.peek().select.feather): void {
  try {
    const m = feather > 0 ? featherMask(mask, feather) : mask;
    combineSelection(tab, m, mode);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/** Two-colour dashed polyline in screen space (lasso paths being drawn). */
export function strokePath(g: CanvasRenderingContext2D, pts: Point[], close = false, extra?: Point): void {
  if (pts.length === 0) return;
  const path = () => {
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
    if (extra) g.lineTo(extra.x, extra.y);
    if (close) g.closePath();
  };
  g.save();
  g.lineWidth = 1;
  g.setLineDash([4, 4]);
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  path(); g.stroke();
  g.lineDashOffset = 4;
  g.strokeStyle = 'rgba(0,0,0,0.85)';
  path(); g.stroke();
  g.restore();
}

/** Small square marker at a screen point (polygon corners, magnetic anchors). */
export function drawAnchor(g: CanvasRenderingContext2D, s: Point, highlight = false): void {
  g.save();
  g.fillStyle = highlight ? '#4c8dff' : '#ffffff';
  g.strokeStyle = '#000000';
  g.lineWidth = 1;
  const r = highlight ? 4.5 : 3;
  g.fillRect(Math.round(s.x - r) + 0.5, Math.round(s.y - r) + 0.5, r * 2, r * 2);
  g.strokeRect(Math.round(s.x - r) + 0.5, Math.round(s.y - r) + 0.5, r * 2, r * 2);
  g.restore();
}

/** True for a touch or pen pointer (bigger hit radii). */
export function coarse(p: ToolPointer): boolean {
  return p.pointerType === 'touch' || p.pointerType === 'pen';
}
