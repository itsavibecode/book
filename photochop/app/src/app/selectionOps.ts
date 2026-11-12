// Select menu actions: reselect, modify (feather, expand, contract, smooth, border), grow,
// similar, saved selections, import / export, selection and mask conversions, stroke and fill.
// Every action that would leave an empty selection is refused with a toast and the original kept.
import {
  borderMask, combineMasks, commands as cmds, contractMask, expandMask, featherMask, growSelection,
  maskBounds, maskFromAlpha, selectionFromMask, similarSelection, smoothMask,
  type Command, type DocumentLike, type Mask, type NodeId,
} from '@/engine';
import { exportSelection, importSelection, saveAs } from '@/io';
import { activeNode, newLayer } from './layerOps';
import { lastSelection, maskTarget, maskView } from './selectionState';
import { activeTab, foreground, toast, toolOptions, type DocTab } from './state';
import { errorText } from './util';
import type { SelectMode } from '@/tools/options';

function tab(): DocTab | null {
  const t = activeTab.peek();
  if (!t) toast('Open or create a document first');
  return t;
}

function copyMask(m: Mask): Mask {
  return { w: m.w, h: m.h, data: m.data.slice() };
}

/** Pushes a new selection unless it is empty, in which case the original is kept. */
export function setSelectionOrRefuse(t: DocTab, m: Mask, what: string): boolean {
  const next = selectionFromMask(m);
  if (!next) {
    toast(`${what} would leave nothing selected, so the selection was kept`);
    return false;
  }
  try { t.doc.history.push(cmds.setSelection(t.doc, next)); return true; } catch (e) { toast(errorText(e), 'error'); return false; }
}

// ---- reselect ----------------------------------------------------------------------------------

export function rememberSelection(doc: DocumentLike): void {
  if (doc.selection) lastSelection.set(doc, doc.selection.mask);
}

export function reselect(): void {
  const t = tab();
  if (!t) return;
  const m = lastSelection.get(t.doc);
  if (!m || m.w !== t.doc.width || m.h !== t.doc.height) { toast('There is no earlier selection to bring back'); return; }
  setSelectionOrRefuse(t, copyMask(m), 'Reselect');
}

export function canReselect(): boolean {
  const t = activeTab.value;
  return !!t && !t.doc.selection && lastSelection.has(t.doc);
}

// ---- modify ------------------------------------------------------------------------------------

export type ModifyKind = 'feather' | 'expand' | 'contract' | 'smooth' | 'border';

export const MODIFY_INFO: Record<ModifyKind, { title: string; label: string; min: number; max: number; def: number; decimals: number; why: string }> = {
  feather: { title: 'Feather selection', label: 'Feather radius', min: 0.1, max: 250, def: 4, decimals: 1, why: 'Softens the edge so edits fade out instead of stopping at a hard line' },
  expand: { title: 'Expand selection', label: 'Expand by', min: 1, max: 500, def: 4, decimals: 0, why: 'Grows the selection outwards with rounded corners, for example to include a halo' },
  contract: { title: 'Contract selection', label: 'Contract by', min: 1, max: 500, def: 4, decimals: 0, why: 'Shrinks the selection inwards, for example to drop a fringe at the edge' },
  smooth: { title: 'Smooth selection', label: 'Sample radius', min: 1, max: 500, def: 4, decimals: 0, why: 'Rounds off jagged corners and removes stray specks left by the magic wand' },
  border: { title: 'Border selection', label: 'Border width', min: 1, max: 200, def: 8, decimals: 0, why: 'Selects a band that straddles the edge, for stroking or cleaning up an outline' },
};

export function modifyMask(kind: ModifyKind, m: Mask, v: number): Mask {
  switch (kind) {
    case 'feather': return featherMask(m, v);
    case 'expand': return expandMask(m, v);
    case 'contract': return contractMask(m, v);
    case 'smooth': return smoothMask(m, v);
    case 'border': return borderMask(m, v);
  }
}

function wandTolerance(): number {
  return toolOptions.peek().wand.tolerance;
}

export function grow(): void {
  const t = tab();
  if (!t || !t.doc.selection) return;
  try {
    t.compositor.composite(t.doc);
    setSelectionOrRefuse(t, growSelection(t.compositor, t.doc, t.doc.selection.mask, wandTolerance()), 'Grow');
  } catch (e) { toast(errorText(e), 'error'); }
}

export function similar(): void {
  const t = tab();
  if (!t || !t.doc.selection) return;
  try {
    t.compositor.composite(t.doc);
    setSelectionOrRefuse(t, similarSelection(t.compositor, t.doc, t.doc.selection.mask, wandTolerance()), 'Similar');
  } catch (e) { toast(errorText(e), 'error'); }
}

// ---- saved selections --------------------------------------------------------------------------

export function nextSavedName(doc: DocumentLike): string {
  const names = new Set(doc.savedSelections.map((s) => s.name));
  for (let i = 1; ; i++) if (!names.has(`Selection ${i}`)) return `Selection ${i}`;
}

export function saveSelectionAs(name: string): boolean {
  const t = tab();
  if (!t || !t.doc.selection) return false;
  const n = name.trim() || nextSavedName(t.doc);
  try {
    t.doc.history.push(cmds.saveSelection(t.doc, n));
    toast(`Saved the selection as ${n}`);
    return true;
  } catch (e) { toast(errorText(e), 'error'); return false; }
}

/** Combines a mask with the selection in one of the four modes (refusing an empty result). */
export function applyMaskAsSelection(t: DocTab, m: Mask, mode: SelectMode, what: string): boolean {
  if (m.w !== t.doc.width || m.h !== t.doc.height) { toast('That mask does not match the document size', 'error'); return false; }
  try {
    return setSelectionOrRefuse(t, combineMasks(t.doc.selection?.mask ?? null, copyMask(m), mode), what);
  } catch (e) { toast(errorText(e), 'error'); return false; }
}

export function loadSaved(id: string, mode: SelectMode): boolean {
  const t = tab();
  const s = t?.doc.savedSelections.find((x) => x.id === id);
  if (!t || !s) return false;
  return applyMaskAsSelection(t, s.mask, mode, 'Load selection');
}

export function deleteSaved(id: string): void {
  const t = tab();
  const s = t?.doc.savedSelections.find((x) => x.id === id);
  if (!t || !s) return;
  try {
    t.doc.history.push(cmds.deleteSavedSelection(t.doc, id));
    toast(`Deleted ${s.name}; Undo brings it back`);
  } catch (e) { toast(errorText(e), 'error'); }
}

export async function importSelectionFile(file: File, mode: SelectMode): Promise<boolean> {
  const t = tab();
  if (!t) return false;
  const m = await importSelection(file, t.doc);
  return applyMaskAsSelection(t, m, mode, 'The imported image');
}

export async function exportSelectionPng(): Promise<void> {
  const t = tab();
  if (!t || !t.doc.selection) return;
  try {
    const blob = await exportSelection(t.doc);
    await saveAs(blob, `${t.doc.name} selection.png`, 'PNG image', { 'image/png': ['.png'] });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return;
    toast(`Could not export the selection: ${errorText(e)}`, 'error');
  }
}

// ---- selection and masks -----------------------------------------------------------------------

export function selectionToMask(): void {
  const t = tab();
  const n = activeNode(t);
  if (!t || !t.doc.selection) return;
  if (!n) { toast('Pick a layer first; the mask goes on the active layer'); return; }
  const replacing = !!n.mask;
  try {
    t.doc.history.push(cmds.setMask(t.doc, n.id, copyMask(t.doc.selection.mask)));
    toast(replacing ? `Replaced the mask of ${n.name}` : `Added a mask to ${n.name}`);
  } catch (e) { toast(errorText(e), 'error'); }
}

export function maskToSelection(): void {
  const t = tab();
  const n = activeNode(t);
  if (!t || !n) return;
  if (!n.mask) { toast('This layer has no mask'); return; }
  setSelectionOrRefuse(t, copyMask(n.mask), 'This mask');
}

/** Ctrl-click on a thumbnail: layer pixels (alpha) or the mask become the selection. */
export function loadFromThumb(t: DocTab, id: NodeId, kind: 'layer' | 'mask', e: { shiftKey: boolean; altKey: boolean }): void {
  const n = t.doc.getNode(id);
  if (!n) return;
  const mode: SelectMode = e.shiftKey && e.altKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace';
  try {
    const m = kind === 'mask' && n.mask ? copyMask(n.mask) : maskFromAlpha(t.doc, id);
    applyMaskAsSelection(t, m, t.doc.selection ? mode : mode === 'add' ? 'replace' : mode, kind === 'mask' ? 'This mask' : 'This layer');
  } catch (err) { toast(errorText(err), 'error'); }
}

export function isPaintingOnMask(t: DocTab | null, id: NodeId): boolean {
  const m = maskTarget.value;
  return !!t && !!m && m.tabKey === t.key && m.nodeId === id;
}

/** Thumbnail click: the layer or its mask becomes what Brush, Eraser and Fill change. */
export function setPaintTarget(t: DocTab, id: NodeId, kind: 'layer' | 'mask'): void {
  const n = t.doc.getNode(id);
  if (kind === 'mask' && n?.mask) maskTarget.value = { tabKey: t.key, nodeId: id };
  else if (maskTarget.peek()?.nodeId === id || kind === 'layer') maskTarget.value = null;
}

export function toggleMaskView(t: DocTab, id: NodeId, mode: 'alone' | 'overlay'): void {
  const cur = maskView.peek();
  const n = t.doc.getNode(id);
  if (!n?.mask) { toast('This layer has no mask'); return; }
  maskView.value = cur && cur.tabKey === t.key && cur.nodeId === id && cur.mode === mode ? null : { tabKey: t.key, nodeId: id, mode };
}

// ---- stroke and fill ---------------------------------------------------------------------------

/** The raster layer a stroke or fill writes to (a new layer when a group or nothing is active). */
function rasterTarget(t: DocTab, verb: string): NodeId | null {
  const n = activeNode(t);
  if (n?.locked) { toast('This layer is locked; unlock it in the Layers panel to change it'); return null; }
  if (n && n.type === 'raster') return n.id;
  if (n && (n.type === 'text' || n.type === 'shape')) { toast(`${verb} works on pixel layers; rasterise this layer or pick a pixel layer`); return null; }
  const id = newLayer();
  if (id) toast(`${verb} on a new layer`);
  return id;
}

export function strokeSelectionNow(width: number, position: 'inside' | 'center' | 'outside'): boolean {
  const t = tab();
  if (!t || !t.doc.selection) return false;
  const id = rasterTarget(t, 'Stroke');
  if (!id) return false;
  try {
    t.doc.history.push(cmds.strokeSelection(t.doc, id, foreground.peek(), width, position));
    return true;
  } catch (e) { toast(errorText(e), 'error'); return false; }
}

/** One undo step: duplicate a layer and give the copy a mask (Refine edge "New layer with layer mask"). */
export function duplicateWithMask(doc: DocumentLike, id: NodeId, mask: Mask): Command {
  const dup = cmds.duplicateNode(doc, id);
  let setMask: Command | null = null;
  let newId: NodeId | null = null;
  return {
    label: 'New layer with layer mask',
    do(d) {
      const before = new Set(d.flatten().map((r) => r.node.id));
      dup.do(d);
      newId = d.flatten().map((r) => r.node.id).find((x) => !before.has(x)) ?? null;
      if (newId) {
        setMask = cmds.setMask(d, newId, mask);
        setMask.do(d);
        d.activeId = newId;
        d.selectedIds = [newId];
      }
    },
    undo(d) {
      setMask?.undo(d);
      dup.undo(d);
      d.activeId = id;
      d.selectedIds = [id];
    },
  };
}

export function hasBounds(m: Mask | null): boolean {
  return !!m && !!maskBounds(m);
}
