// Ruler tool (View group): drag to measure in document pixels. Distance, angle, dx and dy show
// in the context bar and next to the line, which follows zoom and pan. Shift snaps the angle to
// 45 degree steps. "Straighten layer" turns the active layer so the line is level (or plumb).
import { signal } from '@preact/signals';
import { commands as cmds, mat3Rotate, type Point } from '@/engine';
import { endSessions } from '@/app/sessions';
import { activeTab, toast } from '@/app/state';
import { errorText } from '@/app/util';
import { transformTargets } from '@/app/freeTransform';
import { drawMeasure } from '@/ui/overlays/cropDraw';
import { straightenAngle } from './straighten';
import type { Tool } from './types';

export interface Measure { tabKey: number; a: Point; b: Point }
export const measure = signal<Measure | null>(null);

export function measureFacts(m: { a: Point; b: Point }): { dist: number; angle: number; dx: number; dy: number } {
  const dx = m.b.x - m.a.x, dy = m.b.y - m.a.y;
  // Angles count anticlockwise from the right, as on a protractor (y points down on screen).
  return { dist: Math.hypot(dx, dy), angle: (Math.atan2(-dy, dx) * 180) / Math.PI, dx, dy };
}

export function clearMeasure(): void { measure.value = null; }

/** Turns the active layer(s) about their centre so the measured line ends up level or plumb. */
export function straightenLayer(): void {
  const tab = activeTab.peek();
  const m = measure.peek();
  if (!tab || !m) { toast('Measure along an edge first'); return; }
  const rot = straightenAngle(m.a, m.b);
  if (Math.abs(rot) < 0.01) { toast('That line is already level'); return; }
  const ids = transformTargets(tab.doc);
  if (!ids.length) { toast('Select a layer to straighten'); return; }
  let u: { x: number; y: number; w: number; h: number } | null = null;
  for (const id of ids) { const b = tab.doc.contentBounds(id); if (b) u = u ? { x: Math.min(u.x, b.x), y: Math.min(u.y, b.y), w: Math.max(u.x + u.w, b.x + b.w) - Math.min(u.x, b.x), h: Math.max(u.y + u.h, b.y + b.h) - Math.min(u.y, b.y) } : { ...b }; }
  if (!u) { toast('This layer has nothing to straighten'); return; }
  endSessions();
  try {
    tab.doc.history.push(cmds.transformNodes(tab.doc, ids, mat3Rotate(rot, u.x + u.w / 2, u.y + u.h / 2), 'bicubic'));
    measure.value = null;
  } catch (e) { toast(errorText(e), 'error'); }
}

let dragging = false;

export const rulerTool: Tool = {
  id: 'ruler',
  cursor: 'crosshair',
  onDown(ctx, p) {
    if (p.button !== 0) return;
    dragging = true;
    measure.value = { tabKey: ctx.tab.key, a: p.doc, b: p.doc };
  },
  onMove(ctx, p) {
    const m = measure.peek();
    if (!dragging || !m) return;
    let b = p.doc;
    if (p.shift) {
      const dx = b.x - m.a.x, dy = b.y - m.a.y, len = Math.hypot(dx, dy);
      const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      b = { x: m.a.x + Math.cos(a) * len, y: m.a.y + Math.sin(a) * len };
    }
    measure.value = { ...m, b };
    ctx.redrawOverlay();
  },
  onUp(ctx) {
    dragging = false;
    const m = measure.peek();
    if (m && Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y) * ctx.view.zoom < 3) measure.value = null;
    ctx.redrawOverlay();
  },
  onCancel(ctx) { dragging = false; ctx.redrawOverlay(); },
  onKey(ctx, e) {
    if ((e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace') && measure.peek()) { measure.value = null; ctx.redrawOverlay(); return true; }
    return false;
  },
  renderOverlay(ctx, g) {
    const m = measure.peek();
    if (!m || m.tabKey !== ctx.tab.key) return;
    const f = measureFacts(m);
    drawMeasure(g, ctx.toScreen(m.a), ctx.toScreen(m.b), `${f.dist.toFixed(1)} px, ${f.angle.toFixed(1)}°`);
  },
};
