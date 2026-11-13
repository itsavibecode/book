// Crop tool (C): a box over the whole document to start with. Drag a handle to resize (the
// ratio from the bar holds), inside to move, just outside a corner to rotate (straighten), or
// on the canvas outside it to draw a new box. The box may extend past the canvas, which grows
// it. Enter applies (rotate + canvas size as one step), Escape resets. O cycles the overlay.
import { signal } from '@preact/signals';
import { commands as cmds, type Point } from '@/engine';
import { CropBox, type CropHit } from '@/app/cropModel';
import { endSessions } from '@/app/sessions';
import { beginSnap, type Snapper } from '@/app/snap';
import { activeTab, toast, toolOptions, type DocTab } from '@/app/state';
import { errorText } from '@/app/util';
import { rotateAbout } from '@/app/transformModel';
import { drawCrop } from '@/ui/overlays/cropDraw';
import type { CropOverlay, CropRatio } from './options';
import type { Tool, ToolContext } from './types';

export interface CropSession { tabKey: number; box: CropBox; tick: number }
export const cropSession = signal<CropSession | null>(null);

const OVERLAYS: CropOverlay[] = ['thirds', 'grid', 'diagonal', 'golden', 'none'];

/** Width / height for the chosen ratio, or null for free. */
export function ratioValue(tab: DocTab | null, r: CropRatio = toolOptions.peek().crop.ratio): number | null {
  const o = toolOptions.peek().crop;
  switch (r) {
    case 'free': return null;
    case 'original': return tab ? tab.doc.width / tab.doc.height : null;
    case 'custom': return Math.max(0.001, o.customW) / Math.max(0.001, o.customH);
    default: { const [a, b] = r.split(':').map(Number); return a / b; }
  }
}

function sessionFor(tab: DocTab): CropSession {
  const s = cropSession.peek();
  if (s && s.tabKey === tab.key) return s;
  const next = { tabKey: tab.key, box: new CropBox({ x: 0, y: 0, w: tab.doc.width, h: tab.doc.height }), tick: 0 };
  cropSession.value = next;
  // Undo, redo or any canvas change makes the box stale: start again from the new canvas.
  unsub?.();
  unsub = tab.doc.subscribe((ev) => { if (ev.kind === 'document') resetCrop(); });
  return next;
}

let unsub: (() => void) | null = null;

export function touchCrop(): void {
  const s = cropSession.peek();
  if (s) cropSession.value = { ...s, tick: s.tick + 1 };
}

/** Back to the whole document (Escape, Cancel, after Apply, on a document change). */
export function resetCrop(): void {
  unsub?.();
  unsub = null;
  if (cropSession.peek()) cropSession.value = null;
}

export function isCropChanged(): boolean {
  const s = cropSession.peek();
  const tab = activeTab.peek();
  if (!s || !tab) return false;
  const b = s.box;
  return b.angle !== 0 || Math.round(b.cx - b.w / 2) !== 0 || Math.round(b.cy - b.h / 2) !== 0 || Math.round(b.w) !== tab.doc.width || Math.round(b.h) !== tab.doc.height;
}

export function applyCrop(): void {
  const tab = activeTab.peek();
  const s = cropSession.peek();
  if (!tab || !s || s.tabKey !== tab.key) return;
  if (!isCropChanged()) { toast('Drag the crop box first; it covers the whole picture'); return; }
  const b = s.box;
  const doc = tab.doc;
  const w = Math.max(1, Math.round(b.w)), h = Math.max(1, Math.round(b.h));
  const del = toolOptions.peek().crop.deletePixels;
  resetCrop();
  endSessions();
  try {
    if (b.angle === 0) {
      const x = Math.round(b.cx - b.w / 2), y = Math.round(b.cy - b.h / 2);
      doc.history.push({ ...cmds.resizeCanvas(doc, w, h, -x, -y, { deletePixels: del }), label: 'Crop' });
    } else {
      // Level the box by rotating the picture the other way about the canvas centre, then crop.
      const q = ((-b.angle % 360) + 360) % 360;
      const quarter = q % 90 === 0;
      const nw = quarter && (q === 90 || q === 270) ? doc.height : doc.width;
      const nh = quarter && (q === 90 || q === 270) ? doc.width : doc.height;
      const c = rotateAbout({ x: b.cx, y: b.cy }, { x: doc.width / 2, y: doc.height / 2 }, -b.angle);
      const cx = c.x - doc.width / 2 + nw / 2, cy = c.y - doc.height / 2 + nh / 2;
      doc.history.push(cmds.batch('Crop', [
        cmds.rotateDocument(doc, -b.angle, { interpolation: 'bicubic' }),
        cmds.resizeCanvas(doc, w, h, -Math.round(cx - w / 2), -Math.round(cy - h / 2), { deletePixels: del }),
      ]));
    }
  } catch (e) { toast(errorText(e), 'error'); }
}

export function setCropSize(w?: number, h?: number): void {
  const tab = activeTab.peek();
  if (!tab) return;
  sessionFor(tab).box.setSize(w, h, ratioValue(tab));
  touchCrop();
}

export function setCropRatio(r: CropRatio): void {
  const o = toolOptions.peek();
  toolOptions.value = { ...o, crop: { ...o.crop, ratio: r } };
  const tab = activeTab.peek();
  const v = ratioValue(tab, r);
  if (tab && v) { sessionFor(tab).box.conform(v); touchCrop(); }
}

/** Swaps the ratio (4:3 becomes 3:4) and the box. */
export function swapCrop(): void {
  const o = toolOptions.peek();
  const r = o.crop.ratio;
  const flipped: Partial<Record<CropRatio, CropRatio>> = { '4:3': 'custom', '3:2': '2:3', '2:3': '3:2', '16:9': '9:16', '9:16': '16:9', '5:4': 'custom' };
  let next = flipped[r] ?? r;
  let cw = o.crop.customW, ch = o.crop.customH;
  if (r === 'custom') { [cw, ch] = [ch, cw]; }
  else if (next === 'custom') { const [a, b] = r.split(':').map(Number); cw = b; ch = a; }
  if (r === '1:1' || r === 'free' || r === 'original') next = r;
  toolOptions.value = { ...o, crop: { ...o.crop, ratio: next, customW: cw, customH: ch } };
  const tab = activeTab.peek();
  if (tab) { const b = sessionFor(tab).box; [b.w, b.h] = [b.h, b.w]; touchCrop(); }
}

export function cycleCropOverlay(): void {
  const o = toolOptions.peek();
  const next = OVERLAYS[(OVERLAYS.indexOf(o.crop.overlay) + 1) % OVERLAYS.length];
  toolOptions.value = { ...o, crop: { ...o.crop, overlay: next } };
}

let snap: Snapper | null = null;

export const cropTool: Tool = {
  id: 'crop',
  cursor: 'crosshair',
  onDown(ctx, p) {
    if (p.button !== 0) return;
    const s = sessionFor(ctx.tab);
    const hit: CropHit = s.box.hit(p.doc, ctx, p.pointerType !== 'mouse');
    s.box.begin(hit, p.doc);
    snap = hit === 'rotate' ? null : beginSnap(ctx.tab, []);
    ctx.setCursor(s.box.cursorFor(hit));
  },
  onMove(ctx, p) {
    const s = cropSession.peek();
    if (!s || !s.box.dragging) return;
    const ratio = ratioValue(ctx.tab);
    const hit = s.box.dragHit;
    const mods = { shift: p.shift, alt: p.alt };
    if (snap && hit === 'move' && s.box.angle === 0) {
      s.box.update(p.doc, mods, ratio);
      const { dx, dy } = snap.rect(s.box.rect(), p.alt);
      s.box.cx += dx; s.box.cy += dy;
    } else if (snap && s.box.angle === 0 && hit !== 'rotate') {
      const axes = hit === 'n' || hit === 's' ? { x: false, y: true } : hit === 'e' || hit === 'w' ? { x: true, y: false } : { x: true, y: true };
      s.box.update(snap.point(p.doc, p.alt, axes), mods, ratio);
      snap.updateSmart(s.box.rect());
    } else {
      s.box.update(p.doc, mods, ratio);
    }
    touchCrop();
    ctx.redrawOverlay();
  },
  onUp(ctx) {
    const s = cropSession.peek();
    snap?.end();
    snap = null;
    if (!s) return;
    const wasNew = s.box.dragHit === 'new';
    s.box.end();
    // A click without a drag (a tiny new box) puts the whole-document box back.
    if (wasNew && (s.box.w * ctx.view.zoom < 4 || s.box.h * ctx.view.zoom < 4)) { cropSession.value = null; sessionFor(ctx.tab); }
    ctx.setCursor(null);
    touchCrop();
    ctx.redrawOverlay();
  },
  onCancel(ctx) { cropSession.peek()?.box.end(); snap?.end(); snap = null; ctx.redrawOverlay(); },
  onHover(ctx, p) {
    if (!p) return;
    const s = cropSession.peek();
    const hit = s && s.tabKey === ctx.tab.key ? s.box.hit(p.doc, ctx, p.pointerType !== 'mouse') : 'new';
    ctx.setCursor(s ? s.box.cursorFor(hit) : 'crosshair');
  },
  onKey(ctx, e) {
    if (e.key === 'Enter') { applyCrop(); return true; }
    if (e.key === 'Escape') { resetCrop(); ctx.redrawOverlay(); return true; }
    if ((e.key === 'o' || e.key === 'O') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { cycleCropOverlay(); ctx.redrawOverlay(); return true; }
    return false;
  },
  renderOverlay(ctx: ToolContext, g) {
    const s = sessionFor(ctx.tab);
    drawCrop(g, ctx, s.box, toolOptions.peek().crop.overlay);
  },
};

/** Content point helper for tests and the bar: the box's top-left when not rotated. */
export function cropOrigin(): Point | null {
  const s = cropSession.peek();
  return s ? { x: s.box.cx - s.box.w / 2, y: s.box.cy - s.box.h / 2 } : null;
}
