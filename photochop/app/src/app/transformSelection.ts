// Select > Transform selection: a TransformBox around the selection outline. Drag inside to
// move, a handle to scale (corners keep proportions; Shift frees them; Alt scales about the
// centre), outside a corner to rotate (Shift snaps to 15 degrees). The context bar shows X, Y,
// W, H and the angle. Enter applies through transformMask, Escape cancels. Only the outline
// changes, never pixels.
import { signal } from '@preact/signals';
import { selectionFromMask, transformMask, commands as cmds } from '@/engine';
import { onToolChange } from '@/tools';
import { TransformBox } from '@/ui/TransformBox';
import { antsTransform, canvasMode, type CanvasMode } from './selectionState';
import { activeTab, modals, toast, type DocTab } from './state';
import { errorText, isTypingTarget } from './util';

export interface TransformSession { tabKey: number; box: TransformBox; tick: number }
/** Non-null while Transform selection is running (the context bar switches to its fields). */
export const transformSel = signal<TransformSession | null>(null);

let cleanup: Array<() => void> = [];

function refresh(): void {
  const s = transformSel.peek();
  if (!s) return;
  antsTransform.m = s.box.matrix();
  transformSel.value = { ...s, tick: s.tick + 1 };
}

function end(): void {
  cleanup.forEach((f) => f());
  cleanup = [];
  antsTransform.m = null;
  transformSel.value = null;
  if (canvasMode.peek()?.id === 'transformSelection') canvasMode.value = null;
}

export function cancelTransformSelection(): void {
  end();
}

export function applyTransformSelection(): void {
  const s = transformSel.peek();
  const tab = activeTab.peek();
  if (!s || !tab || tab.key !== s.tabKey) { end(); return; }
  const sel = tab.doc.selection;
  const box = s.box;
  end();
  if (!sel || box.isIdentity()) return;
  try {
    const m = transformMask(sel.mask, box.toMat3(), 'bilinear');
    const next = selectionFromMask(m);
    if (!next) { toast('That would move the selection off the document, so it was kept'); return; }
    tab.doc.history.push(cmds.setSelection(tab.doc, next));
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

export function setTransformFields(f: Parameters<TransformBox['setFields']>[0]): void {
  const s = transformSel.peek();
  if (!s) return;
  s.box.setFields(f);
  refresh();
}

function makeMode(tab: DocTab, box: TransformBox): CanvasMode {
  let grabbed: ReturnType<TransformBox['hit']> = null;
  return {
    id: 'transformSelection',
    cursor: 'default',
    onDown(ctx, p) {
      if (p.button !== 0) return;
      grabbed = box.hit(p.doc, ctx, p.pointerType !== 'mouse');
      if (!grabbed) return;
      box.begin(grabbed, p.doc);
      ctx.setCursor(box.cursorFor(grabbed));
    },
    onMove(ctx, p) {
      if (!box.dragging) return;
      box.update(p.doc, { shift: p.shift, alt: p.alt });
      refresh();
      ctx.redrawOverlay();
    },
    onUp(ctx) {
      box.end();
      grabbed = null;
      ctx.setCursor(null);
      ctx.redrawOverlay();
    },
    onCancel(ctx) { box.end(); ctx.setCursor(null); },
    onHover(ctx, p) {
      if (!p) return;
      ctx.setCursor(box.cursorFor(box.hit(p.doc, ctx, p.pointerType !== 'mouse')));
    },
    onKey(_ctx, e) {
      if (e.key === 'Enter') { applyTransformSelection(); return true; }
      if (e.key === 'Escape') { cancelTransformSelection(); return true; }
      return false;
    },
    renderOverlay(ctx, g) {
      if (activeTab.peek()?.key !== tab.key) return;
      box.draw(g, ctx);
    },
  };
}

export function startTransformSelection(): void {
  const tab = activeTab.peek();
  const sel = tab?.doc.selection;
  if (!tab || !sel) { toast('Make a selection first'); return; }
  end();
  const box = new TransformBox(sel.bounds);
  transformSel.value = { tabKey: tab.key, box, tick: 0 };
  antsTransform.m = box.matrix();
  canvasMode.value = makeMode(tab, box);
  const key = (e: KeyboardEvent) => {
    if (modals.peek().length || isTypingTarget(e.target)) return;
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); applyTransformSelection(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelTransformSelection(); }
  };
  window.addEventListener('keydown', key, true);
  cleanup.push(() => window.removeEventListener('keydown', key, true));
  cleanup.push(onToolChange(() => cancelTransformSelection()));
  // Undo, a new selection or switching documents ends the session without applying.
  cleanup.push(tab.doc.subscribe((ev) => { if (ev.kind === 'selection' || ev.kind === 'document') cancelTransformSelection(); }));
  const offTab = activeTab.subscribe((t) => { if (t !== tab) cancelTransformSelection(); });
  cleanup.push(offTab);
}
