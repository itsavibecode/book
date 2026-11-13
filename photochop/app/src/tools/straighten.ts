// Straighten: drag along something that should be level (a horizon) or plumb (a wall). On
// release the picture turns so the line is level or plumb, whichever is closer, and the canvas
// is cropped to the largest rectangle inside the turned picture, as one undo step.
import { commands as cmds, type Point } from '@/engine';
import { innerRect } from '@/app/cropModel';
import { endSessions } from '@/app/sessions';
import { toast, toolOptions } from '@/app/state';
import { errorText } from '@/app/util';
import { drawMeasure } from '@/ui/overlays/cropDraw';
import type { Tool, ToolContext } from './types';

/** Rotation (degrees, clockwise) that makes the line level or plumb. */
export function straightenAngle(a: Point, b: Point): number {
  let deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  if (deg > 90) deg -= 180;
  if (deg <= -90) deg += 180;
  return Math.abs(deg) <= 45 ? -deg : (deg > 0 ? 90 : -90) - deg;
}

export function straightenDocument(ctx: Pick<ToolContext, 'doc'>, rot: number): void {
  const doc = ctx.doc;
  if (Math.abs(rot) < 0.01) { toast('That line is already level'); return; }
  const W = doc.width, H = doc.height;
  const r = (Math.abs(rot) * Math.PI) / 180;
  const nw = Math.ceil(W * Math.cos(r) + H * Math.sin(r) - 1e-6), nh = Math.ceil(W * Math.sin(r) + H * Math.cos(r) - 1e-6);
  const inner = innerRect(W, H, rot);
  endSessions();
  try {
    doc.history.push(cmds.batch('Straighten', [
      cmds.rotateDocument(doc, rot, { expand: true, interpolation: 'bicubic' }),
      cmds.resizeCanvas(doc, inner.w, inner.h, -Math.round((nw - inner.w) / 2), -Math.round((nh - inner.h) / 2), { deletePixels: toolOptions.peek().crop.deletePixels }),
    ]));
    toast(`Straightened by ${Math.abs(rot).toFixed(1)}° ${rot > 0 ? 'clockwise' : 'anticlockwise'}`);
  } catch (e) { toast(errorText(e), 'error'); }
}

let line: { a: Point; b: Point } | null = null;

export const straightenTool: Tool = {
  id: 'straighten',
  cursor: 'crosshair',
  onDown(_ctx, p) { if (p.button === 0) line = { a: p.doc, b: p.doc }; },
  onMove(ctx, p) { if (line) { line.b = p.doc; ctx.redrawOverlay(); } },
  onUp(ctx, p) {
    if (!line) return;
    line.b = p.doc;
    const { a, b } = line;
    line = null;
    ctx.redrawOverlay();
    if (Math.hypot(b.x - a.x, b.y - a.y) * ctx.view.zoom < 8) return;
    straightenDocument(ctx, straightenAngle(a, b));
  },
  onCancel(ctx) { line = null; ctx.redrawOverlay(); },
  onKey(ctx, e) { if (e.key === 'Escape' && line) { line = null; ctx.redrawOverlay(); return true; } return false; },
  renderOverlay(ctx, g) {
    if (!line) return;
    const rot = straightenAngle(line.a, line.b);
    drawMeasure(g, ctx.toScreen(line.a), ctx.toScreen(line.b), `Turns ${Math.abs(rot).toFixed(1)}°`);
  },
};
