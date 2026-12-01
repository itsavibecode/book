// A tiny, read-mostly hook for the Playwright smoke test and for debugging in the console:
//   window.__photochop.activeDoc()        -> the active DocumentLike (or null)
//   window.__photochop.activeTab()        -> the active DocTab (doc, compositor, autosave, view)
//   window.__photochop.samplePixel(x, y)  -> RGBA of the composite at a document point
//   window.__photochop.readPixels(x, y, w, h) -> { x, y, w, h, data } RGBA bytes after one composite
//   window.__photochop.docToScreen(x, y)  -> client coordinates of a document point
//   window.__photochop.flush()            -> resolves when every autosave has written
//   window.__photochop.run(id)            -> runs a registry command (menu / palette entry)
//   window.__photochop.preview()          -> what a selection dialog is previewing on the canvas
//   window.__photochop.selectionStats()   -> { count, soft, sum, bounds, hash } of doc.selection
// It is always installed (it exposes nothing that is not already reachable from the page).
import * as engine from '@/engine';
import * as io from '@/io';
import { flushAll, openDocument } from './docs';
const { samplePixel } = engine;
import { canvasRef } from './shortcuts';
import { runCommand } from './commands';
import { previewSel } from './selectionState';
import { activeTab, documents } from './state';

export function installTestHook(): void {
  const hook = {
    activeDoc: () => activeTab.peek()?.doc ?? null,
    activeTab: () => activeTab.peek(),
    tabs: () => documents.peek(),
    samplePixel: (x: number, y: number) => {
      const t = activeTab.peek();
      if (!t) return null;
      t.compositor.composite(t.doc);
      return samplePixel(t.compositor, t.doc, { x, y });
    },
    /** RGBA bytes of a document rect after ONE composite (row-major, 4 bytes per pixel), clipped to the document. */
    readPixels: (x: number, y: number, w: number, h: number) => {
      const t = activeTab.peek();
      if (!t) return null;
      const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(t.doc.width, Math.ceil(x + w)), y1 = Math.min(t.doc.height, Math.ceil(y + h));
      if (x1 <= x0 || y1 <= y0) return null;
      t.compositor.composite(t.doc);
      const img = t.compositor.readImageData({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      return { x: x0, y: y0, w: img.width, h: img.height, data: Array.from(img.data) };
    },
    docToScreen: (x: number, y: number) => {
      const t = activeTab.peek();
      const el = canvasRef.current;
      if (!t || !el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + x * t.view.zoom + t.view.panX, y: r.top + y * t.view.zoom + t.view.panY };
    },
    flush: () => flushAll(),
    run: (id: string) => runCommand(id),
    /** The engine and io modules, so tests can build fixtures (effects e2e). */
    engine,
    io,
    /** Opens a document built by a test as a new tab. */
    openDocument: (doc: Parameters<typeof openDocument>[0]) => { openDocument(doc, { isNew: true }); },
    preview: () => { const p = previewSel.peek(); return p ? { matte: p.matte, hasImage: !!p.image, hasMask: !!p.mask } : null; },
    selectionStats: () => {
      const sel = activeTab.peek()?.doc.selection;
      if (!sel) return null;
      const d = sel.mask.data;
      let count = 0, soft = 0, sum = 0, hash = 0;
      for (let i = 0; i < d.length; i++) {
        const v = d[i];
        if (v > 127) count++;
        if (v > 0 && v < 255) soft++;
        sum += v;
        hash = (hash * 31 + v * (i % 9973 + 1)) >>> 0;
      }
      return { count, soft, sum, bounds: sel.bounds, hash };
    },
  };
  (window as unknown as { __photochop: typeof hook }).__photochop = hook;
}
