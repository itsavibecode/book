// Overlay drawing for the free-transform box and the warp grid, in viewport CSS pixels. Lines
// get a dark under-stroke so the accent stays visible on light and dark pictures alike.
import type { Point } from '@/engine';
import { compact } from '@/app/state';
import { SIDES, type FreeBox, type TxMode } from '@/app/transformModel';
import { patchPoint, type WarpBox } from '@/app/warpModel';

export const BOX_LINE = '#8cb4ff';
export const BOX_HALO = '#141a33';
const HANDLE_FILL = '#ffffff';
const HANDLE_EDGE = '#1f5fd6';

interface View { toScreen(p: Point): Point }

function poly(g: CanvasRenderingContext2D, pts: Point[], close: boolean): void {
  g.beginPath();
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
  if (close) g.closePath();
}

/** Stroke twice: a dark halo, then the accent line on top. */
export function haloStroke(g: CanvasRenderingContext2D, colour = BOX_LINE, width = 1): void {
  g.lineWidth = width + 2;
  g.strokeStyle = BOX_HALO;
  g.stroke();
  g.lineWidth = width;
  g.strokeStyle = colour;
  g.stroke();
}

export function drawHandle(g: CanvasRenderingContext2D, p: Point, round = false): void {
  const r = compact.peek() ? 6 : 4;
  g.beginPath();
  if (round) g.arc(p.x, p.y, r, 0, Math.PI * 2);
  else g.rect(Math.round(p.x) - r + 0.5, Math.round(p.y) - r + 0.5, r * 2, r * 2);
  g.fillStyle = HANDLE_FILL;
  g.fill();
  g.lineWidth = 1.5;
  g.strokeStyle = HANDLE_EDGE;
  g.stroke();
}

export function drawFreeBox(g: CanvasRenderingContext2D, view: View, box: FreeBox, mode: TxMode): void {
  const c = box.corners().map((p) => view.toScreen(p));
  g.save();
  poly(g, c, true);
  haloStroke(g);
  for (const h of SIDES) {
    // Perspective and distort act on corners; their side handles still slide or skew a side.
    drawHandle(g, view.toScreen(box.handlePoint(h)), mode === 'perspective' && h.length === 1);
  }
  // Reference point: a small target the rotation and typed scale work about.
  const r = view.toScreen(box.refDoc());
  g.beginPath();
  g.arc(r.x, r.y, 5, 0, Math.PI * 2);
  g.moveTo(r.x - 8, r.y); g.lineTo(r.x + 8, r.y);
  g.moveTo(r.x, r.y - 8); g.lineTo(r.x, r.y + 8);
  haloStroke(g, '#ffffff');
  g.restore();
}

export function drawWarp(g: CanvasRenderingContext2D, view: View, warp: WarpBox): void {
  const pts = warp.points;
  g.save();
  // Iso-curves of the patch: the outline plus thirds, like Photoshop's warp mesh.
  const steps = 24;
  for (const t of [0, 1 / 3, 2 / 3, 1]) {
    const row: Point[] = [], col: Point[] = [];
    for (let k = 0; k <= steps; k++) {
      row.push(view.toScreen(patchPoint(pts, k / steps, t)));
      col.push(view.toScreen(patchPoint(pts, t, k / steps)));
    }
    poly(g, row, false); haloStroke(g);
    poly(g, col, false); haloStroke(g);
  }
  // Handle arms from each corner to its neighbours.
  g.setLineDash([3, 3]);
  for (const [a, b] of [[0, 1], [0, 4], [3, 2], [3, 7], [12, 8], [12, 13], [15, 11], [15, 14]]) {
    poly(g, [view.toScreen(pts[a]), view.toScreen(pts[b])], false);
    g.lineWidth = 1; g.strokeStyle = BOX_LINE; g.stroke();
  }
  g.setLineDash([]);
  pts.forEach((p, i) => {
    const r = Math.floor(i / 4), c = i % 4;
    drawHandle(g, view.toScreen(p), !((r === 0 || r === 3) && (c === 0 || c === 3)));
  });
  g.restore();
}
