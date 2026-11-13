// Overlay for the crop tools: the dimmed surround, the box with its handles, the composition
// overlay (thirds, grid, diagonal, golden ratio) and a size label; the perspective crop quad with
// its grid; the straighten line. Viewport CSS pixels.
import type { Point } from '@/engine';
import type { CropBox } from '@/app/cropModel';
import { SIDES } from '@/app/transformModel';
import type { CropOverlay } from '@/tools/options';
import { drawHandle, haloStroke } from './transformDraw';

interface View { toScreen(p: Point): Point; view: { zoom: number } }

const DIM = 'rgba(0, 0, 0, 0.55)';
const OVERLAY_LINE = 'rgba(255, 255, 255, 0.75)';

function dimOutside(g: CanvasRenderingContext2D, quad: Point[]): void {
  const c = g.canvas;
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.beginPath();
  g.rect(0, 0, c.width, c.height);
  g.restore();
  g.moveTo(quad[0].x, quad[0].y);
  for (let i = 3; i >= 1; i--) g.lineTo(quad[i].x, quad[i].y);
  g.closePath();
  g.fillStyle = DIM;
  g.fill('evenodd');
}

function label(g: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  g.font = '600 12px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const w = g.measureText(text).width + 12;
  g.fillStyle = 'rgba(20, 20, 24, 0.9)';
  g.beginPath();
  g.roundRect(x - w / 2, y - 10, w, 20, 4);
  g.fill();
  g.fillStyle = '#ececf0';
  g.fillText(text, x, y + 0.5);
}

function labelY(g: CanvasRenderingContext2D, bottom: number): number {
  return Math.min(bottom - 18, g.canvas.height / (window.devicePixelRatio || 1) - 80);
}

export function drawCrop(g: CanvasRenderingContext2D, view: View, box: CropBox, overlay: CropOverlay): void {
  const q = box.corners().map((p) => view.toScreen(p));
  g.save();
  dimOutside(g, q);
  // Composition overlay in the box's own frame.
  if (overlay !== 'none') {
    const c = view.toScreen({ x: box.cx, y: box.cy });
    const z = view.view.zoom;
    const w = box.w * z, h = box.h * z;
    g.save();
    g.translate(c.x, c.y);
    g.rotate((box.angle * Math.PI) / 180);
    g.translate(-w / 2, -h / 2);
    g.beginPath();
    const vline = (f: number) => { g.moveTo(w * f, 0); g.lineTo(w * f, h); };
    const hline = (f: number) => { g.moveTo(0, h * f); g.lineTo(w, h * f); };
    if (overlay === 'thirds') { [1 / 3, 2 / 3].forEach((f) => { vline(f); hline(f); }); }
    if (overlay === 'golden') { [0.382, 0.618].forEach((f) => { vline(f); hline(f); }); }
    if (overlay === 'grid') { for (let i = 1; i < 8; i++) { vline(i / 8); hline(i / 8); } }
    if (overlay === 'diagonal') { g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h); }
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = OVERLAY_LINE;
    g.lineWidth = 0.75;
    g.stroke();
    g.restore();
  }
  g.beginPath();
  g.moveTo(q[0].x, q[0].y);
  for (let i = 1; i < 4; i++) g.lineTo(q[i].x, q[i].y);
  g.closePath();
  haloStroke(g, '#ffffff');
  for (const s of SIDES) drawHandle(g, view.toScreen(box.handlePoint(s)));
  const bottom = q.reduce((a, p) => (p.y > a.y ? p : a), q[0]);
  const cx = (q[0].x + q[2].x) / 2;
  // Just inside the bottom edge, so the label never sits under the zoom pill.
  label(g, `${Math.round(box.w)} x ${Math.round(box.h)} px${box.angle ? `, ${box.angle.toFixed(1)}°` : ''}`, cx, labelY(g, bottom.y));
  g.restore();
}

/** Point of the quad's bilinear grid at (u, v) through its projective map. */
export function drawPerspectiveCrop(g: CanvasRenderingContext2D, view: View, corners: Point[], toQuad: (u: number, v: number) => Point, out: { w: number; h: number }): void {
  const q = corners.map((p) => view.toScreen(p));
  g.save();
  dimOutside(g, q);
  g.beginPath();
  for (let i = 1; i < 4; i++) {
    const f = i / 4;
    const a = view.toScreen(toQuad(f, 0)), b = view.toScreen(toQuad(f, 1));
    const c = view.toScreen(toQuad(0, f)), d = view.toScreen(toQuad(1, f));
    g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
    g.moveTo(c.x, c.y); g.lineTo(d.x, d.y);
  }
  g.lineWidth = 1;
  g.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  g.stroke();
  g.lineWidth = 0.75;
  g.strokeStyle = OVERLAY_LINE;
  g.stroke();
  g.beginPath();
  g.moveTo(q[0].x, q[0].y);
  for (let i = 1; i < 4; i++) g.lineTo(q[i].x, q[i].y);
  g.closePath();
  haloStroke(g, '#ffffff');
  for (const p of q) drawHandle(g, p);
  const bottom = q.reduce((a, p) => (p.y > a.y ? p : a), q[0]);
  label(g, `${out.w} x ${out.h} px`, (q[0].x + q[2].x) / 2, labelY(g, bottom.y));
  g.restore();
}

/** The straighten / ruler line with end ticks and an optional label at its middle. */
export function drawMeasure(g: CanvasRenderingContext2D, a: Point, b: Point, text: string | null): void {
  g.save();
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.lineTo(b.x, b.y);
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / len * 6, ny = (b.x - a.x) / len * 6;
  for (const p of [a, b]) { g.moveTo(p.x - nx, p.y - ny); g.lineTo(p.x + nx, p.y + ny); }
  haloStroke(g, '#ffffff');
  if (text) label(g, text, (a.x + b.x) / 2, (a.y + b.y) / 2 - 18);
  g.restore();
}
