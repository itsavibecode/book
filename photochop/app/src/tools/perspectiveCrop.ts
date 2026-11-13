// Perspective crop: four corners over something that should be a rectangle (a sign, a document,
// a painting shot at an angle). The grid shows the plane; W and H start from the quad's edge
// lengths. Enter maps the quad onto a flat W x H canvas (text and shape layers become pixels,
// with a warning first). Escape resets.
import { signal } from '@preact/signals';
import { commands as cmds, mat3Apply, mat3FromQuad, type Point } from '@/engine';
import { endSessions } from '@/app/sessions';
import { activeTab, confirmModal, toast, type DocTab } from '@/app/state';
import { errorText } from '@/app/util';
import { pointInQuad, type Quad } from '@/app/transformModel';
import { drawPerspectiveCrop } from '@/ui/overlays/cropDraw';
import type { Tool } from './types';

export interface PerspSession { tabKey: number; corners: Quad; outW: number; outH: number; sizeEdited: boolean; tick: number }
export const perspSession = signal<PerspSession | null>(null);

let unsub: (() => void) | null = null;

/** Output size from the quad: the mean of opposite edge lengths. */
function autoSize(q: Quad): { w: number; h: number } {
  const d = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
  return { w: Math.max(1, Math.round((d(q[0], q[1]) + d(q[3], q[2])) / 2)), h: Math.max(1, Math.round((d(q[0], q[3]) + d(q[1], q[2])) / 2)) };
}

function sessionFor(tab: DocTab): PerspSession {
  const s = perspSession.peek();
  if (s && s.tabKey === tab.key) return s;
  const W = tab.doc.width, H = tab.doc.height, i = Math.round(Math.min(W, H) * 0.1);
  const corners: Quad = [{ x: i, y: i }, { x: W - i, y: i }, { x: W - i, y: H - i }, { x: i, y: H - i }];
  const a = autoSize(corners);
  const next = { tabKey: tab.key, corners, outW: a.w, outH: a.h, sizeEdited: false, tick: 0 };
  perspSession.value = next;
  unsub?.();
  unsub = tab.doc.subscribe((ev) => { if (ev.kind === 'document') resetPerspective(); });
  return next;
}

export function resetPerspective(): void {
  unsub?.();
  unsub = null;
  perspSession.value = null;
}

function touch(s: PerspSession, patch: Partial<PerspSession> = {}): void {
  const next = { ...s, ...patch, tick: s.tick + 1 };
  if (!next.sizeEdited) { const a = autoSize(next.corners); next.outW = a.w; next.outH = a.h; }
  perspSession.value = next;
}

export function setPerspectiveSize(w?: number, h?: number): void {
  const s = perspSession.peek();
  if (!s) return;
  touch(s, { outW: w ?? s.outW, outH: h ?? s.outH, sizeEdited: true });
}

export async function applyPerspectiveCrop(): Promise<void> {
  const tab = activeTab.peek();
  const s = perspSession.peek();
  if (!tab || !s || s.tabKey !== tab.key) return;
  const doc = tab.doc;
  const vectors = doc.flatten().filter((r) => r.node.type === 'text' || r.node.type === 'shape').length;
  if (vectors) {
    const ok = await confirmModal({
      title: 'Rasterise text and shapes?',
      body: `A perspective crop bends the whole picture, so ${vectors === 1 ? 'the text or shape layer becomes a pixel layer' : `the ${vectors} text and shape layers become pixel layers`}. Undo brings ${vectors === 1 ? 'it' : 'them'} back.`,
      confirmLabel: 'Crop',
    });
    if (!ok) return;
  }
  const cur = perspSession.peek();
  if (!cur) return;
  resetPerspective();
  endSessions();
  try { doc.history.push(cmds.perspectiveCrop(doc, cur.corners, cur.outW, cur.outH, 'bicubic')); }
  catch (e) { toast(errorText(e), 'error'); }
}

let drag: null | { i: number; from: Point; start: Quad } = null;

function hitCorner(ctx: { toScreen(p: Point): Point }, s: PerspSession, doc: Point, coarse: boolean): number | 'move' | null {
  const p = ctx.toScreen(doc);
  const r = coarse ? 22 : 8;
  for (let i = 0; i < 4; i++) {
    const c = ctx.toScreen(s.corners[i]);
    if (Math.abs(c.x - p.x) <= r && Math.abs(c.y - p.y) <= r) return i;
  }
  return pointInQuad(p, s.corners.map((c) => ctx.toScreen(c))) ? 'move' : null;
}

export const perspectiveCropTool: Tool = {
  id: 'perspectiveCrop',
  cursor: 'crosshair',
  onDown(ctx, p) {
    if (p.button !== 0) return;
    const s = sessionFor(ctx.tab);
    const hit = hitCorner(ctx, s, p.doc, p.pointerType !== 'mouse');
    if (hit === null) return;
    drag = { i: hit === 'move' ? -1 : hit, from: p.doc, start: s.corners.map((c) => ({ ...c })) as Quad };
  },
  onMove(ctx, p) {
    const s = perspSession.peek();
    if (!drag || !s) return;
    const dx = p.doc.x - drag.from.x, dy = p.doc.y - drag.from.y;
    const corners = drag.start.map((c, i) => (drag!.i < 0 || i === drag!.i ? { x: c.x + dx, y: c.y + dy } : { ...c })) as Quad;
    touch(s, { corners });
    ctx.redrawOverlay();
  },
  onUp(ctx) { drag = null; ctx.redrawOverlay(); },
  onCancel() { drag = null; },
  onHover(ctx, p) {
    const s = perspSession.peek();
    if (!p || !s) { ctx.setCursor(null); return; }
    const hit = hitCorner(ctx, s, p.doc, p.pointerType !== 'mouse');
    ctx.setCursor(hit === null ? null : hit === 'move' ? 'move' : 'pointer');
  },
  onKey(ctx, e) {
    if (e.key === 'Enter') { void applyPerspectiveCrop(); return true; }
    if (e.key === 'Escape') { resetPerspective(); ctx.redrawOverlay(); return true; }
    return false;
  },
  renderOverlay(ctx, g) {
    const s = sessionFor(ctx.tab);
    const m = mat3FromQuad({ x: 0, y: 0, w: 1, h: 1 }, s.corners);
    drawPerspectiveCrop(g, ctx, s.corners, (u, v) => mat3Apply(m, { x: u, y: v }), { w: s.outW, h: s.outH });
  },
};
