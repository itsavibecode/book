// Edit menu pixel actions: Copy, Copy merged, Cut, Paste (in place for pixels copied inside
// PhotoChop), Paste into selection, Layer via copy, Layer via cut.
// Copy also writes a PNG to the system clipboard so other apps can paste it.
import { commands as cmds, copyPixels, rasterFromBitmap, type NodeId } from '@/engine';
import { copyImageToClipboard } from '@/io';
import { activeNode, addNodeHere, duplicateLayer } from './layerOps';
import { setActiveNode } from './docs';
import { openFiles } from './files';
import { activeTab, toast, type DocTab } from './state';
import { errorText } from './util';

interface Clip { image: ImageData; x: number; y: number; at: number }
let clip: Clip | null = null;
/** Set when the window lost focus after the last copy: another app may own the clipboard now. */
let clipStale = false;

export function initClipboardWatch(): void {
  window.addEventListener('blur', () => { if (clip) clipStale = true; });
}

function tab(): DocTab | null {
  const t = activeTab.peek();
  if (!t) toast('Open or create a document first');
  return t;
}

export function hasInternalClip(): boolean {
  return !!clip;
}

export function copy(merged: boolean): boolean {
  const t = tab();
  if (!t) return false;
  const n = activeNode(t);
  if (!merged && (!n || n.type === 'group')) { toast(n ? 'Copy works on one layer; use Copy merged for a group' : 'Pick a layer to copy from'); return false; }
  let got: ReturnType<typeof copyPixels>;
  try {
    if (merged) t.compositor.composite(t.doc);
    got = copyPixels(t.compositor, t.doc, merged ? null : n!.id);
  } catch (e) { toast(errorText(e), 'error'); return false; }
  if (!got) { toast(t.doc.selection ? 'Nothing to copy: the selected area is empty on this layer' : 'Nothing to copy: this layer is empty'); return false; }
  clip = { ...got, at: Date.now() };
  clipStale = false;
  const size = `${got.image.width} x ${got.image.height} px`;
  copyImageToClipboard(got.image).then(
    (ok) => toast(ok ? `Copied ${size}` : `Copied ${size} inside PhotoChop; the browser kept it from other apps`),
    () => toast(`Copied ${size} inside PhotoChop; the browser kept it from other apps`),
  );
  return true;
}

export function cut(): void {
  const t = tab();
  const n = activeNode(t);
  if (!t || !n) return;
  if (n.type !== 'raster') { toast('Cut works on pixel layers; use Copy for this one'); return; }
  if (n.locked) { toast('This layer is locked'); return; }
  if (!copy(false)) return;
  try { t.doc.history.push(cmds.clearPixels(t.doc, n.id)); } catch (e) { toast(errorText(e), 'error'); }
}

function addPasted(t: DocTab, image: ImageData, x: number, y: number, name: string, withSelectionMask: boolean): NodeId | null {
  try {
    const node = rasterFromBitmap(image, name, x, y);
    if (withSelectionMask && t.doc.selection) {
      node.mask = { w: t.doc.selection.mask.w, h: t.doc.selection.mask.h, data: t.doc.selection.mask.data.slice() };
      node.maskEnabled = true;
    }
    return addNodeHere(t, node) ? node.id : null;
  } catch (e) { toast(errorText(e), 'error'); return null; }
}

/** Pixels copied inside PhotoChop land exactly where they came from, as a new layer. */
export function pasteInternal(): boolean {
  const t = tab();
  if (!t || !clip) return false;
  return !!addPasted(t, clip.image, clip.x, clip.y, 'Pasted', false);
}

/**
 * The browser's paste event. Our own pixels paste in place, unless another app has probably
 * put something else on the clipboard since (then the system image wins, centred as before).
 * Returns true when it handled the paste.
 */
export async function pasteFromEvent(files: File[]): Promise<boolean> {
  if (!clip || !activeTab.peek()) return false;
  if (!files.length || !clipStale) return pasteInternal();
  try {
    const bmp = await createImageBitmap(files[0]);
    const same = bmp.width === clip.image.width && bmp.height === clip.image.height;
    bmp.close();
    if (same) return pasteInternal();
  } catch { /* fall through to the system image */ }
  return false;
}

/** Edit > Paste from the menu or palette (no paste event there). */
export async function pasteCommand(): Promise<void> {
  if (clip && !clipStale) { pasteInternal(); return; }
  try {
    const items = await navigator.clipboard.read();
    for (const it of items) {
      const type = it.types.find((ty) => ty.startsWith('image/'));
      if (!type) continue;
      const blob = await it.getType(type);
      await openFiles([new File([blob], 'Pasted', { type })], 'auto', 'Pasted');
      return;
    }
    if (clip) { pasteInternal(); return; }
    toast('The clipboard has no image to paste');
  } catch {
    if (clip) { pasteInternal(); return; }
    toast('The browser would not share the clipboard from the menu; press Ctrl V instead');
  }
}

/** New layer, centred on the selection, with a mask made from the selection. */
export function pasteInto(): void {
  const t = tab();
  if (!t) return;
  const sel = t.doc.selection;
  if (!sel) { toast('Make a selection first; the pasted pixels show only inside it'); return; }
  if (!clip) { toast('Copy some pixels in PhotoChop first'); return; }
  const b = sel.bounds;
  const x = Math.round(b.x + (b.w - clip.image.width) / 2);
  const y = Math.round(b.y + (b.h - clip.image.height) / 2);
  addPasted(t, clip.image, x, y, 'Pasted into selection', true);
}

export function layerVia(kind: 'copy' | 'cut'): void {
  const t = tab();
  const n = activeNode(t);
  if (!t || !n) return;
  if (!t.doc.selection) {
    if (kind === 'copy') { duplicateLayer(); return; }
    toast('Make a selection first; Layer via cut moves the selected pixels to a new layer');
    return;
  }
  if (n.type !== 'raster') { toast(`Layer via ${kind} works on pixel layers; rasterise this layer first`); return; }
  try {
    t.doc.history.push(kind === 'copy' ? cmds.layerViaCopy(t.doc, n.id) : cmds.layerViaCut(t.doc, n.id));
    setActiveNode(t, t.doc.activeId);
  } catch (e) { toast(errorText(e), 'error'); }
}
