// Before / after. Holding the Before button (or Y) shows the picture without any effect, layer
// style or adjustment layer (compositor.setCompare). Double-clicking the button, or Shift Y,
// latches a split view: the "before" picture left of a draggable line, the live one right of it.
import { signal } from '@preact/signals';
import { repaint } from './guides';
import { activeTab, modals, paletteOpen, type DocTab } from './state';
import { isTypingTarget } from './util';

/** True while Before is held. */
export const compareHold = signal(false);
/** Split position as a share of the document width, or null when the split view is off. */
export const compareSplit = signal<number | null>(null);
/** The "before" picture for the split view, refreshed after edits settle. */
export const beforeImage = signal<{ canvas: HTMLCanvasElement; tabKey: number; stamp: number } | null>(null);

let holdTab: DocTab | null = null;

export function setHold(on: boolean): void {
  const tab = activeTab.peek();
  if (on === compareHold.peek() && (!on || tab === holdTab)) return;
  if (holdTab && holdTab !== tab) { try { holdTab.compositor.setCompare('off'); } catch { /* closed */ } }
  holdTab = on ? tab : null;
  compareHold.value = on && !!tab;
  if (tab) { try { tab.compositor.setCompare(on ? 'noEffects' : 'off'); } catch { /* ignore */ } }
  repaint.value++;
}

let stamp = 0;
/** Renders the before picture once (the compositor is put back to normal straight away). */
export function snapshotBefore(tab: DocTab | null = activeTab.peek()): void {
  if (!tab) return;
  const c = tab.compositor;
  try {
    c.setCompare('noEffects');
    c.composite(tab.doc);
    const out = document.createElement('canvas');
    out.width = tab.doc.width;
    out.height = tab.doc.height;
    out.getContext('2d')!.drawImage(c.canvas as CanvasImageSource, 0, 0);
    beforeImage.value = { canvas: out, tabKey: tab.key, stamp: ++stamp };
  } catch {
    beforeImage.value = null;
  } finally {
    try { c.setCompare(compareHold.peek() ? 'noEffects' : 'off'); c.composite(tab.doc); } catch { /* ignore */ }
    repaint.value++;
  }
}

export function toggleSplit(): void {
  if (compareSplit.peek() !== null) { compareSplit.value = null; beforeImage.value = null; return; }
  if (!activeTab.peek()) return;
  snapshotBefore();
  compareSplit.value = 0.5;
}

export function closeSplit(): void {
  compareSplit.value = null;
  beforeImage.value = null;
}

/** Y held anywhere outside a text field shows the before picture; Escape closes the split view. */
export function initCompareKeys(): void {
  const blocked = (e: KeyboardEvent) => isTypingTarget(e.target) || modals.peek().length > 0 || paletteOpen.peek();
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || blocked(e)) return;
    if ((e.key === 'y' || e.key === 'Y') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) setHold(true);
    } else if (e.key === 'Escape' && compareSplit.peek() !== null) {
      closeSplit();
    }
  });
  window.addEventListener('keyup', (e) => { if ((e.key === 'y' || e.key === 'Y') && compareHold.peek()) setHold(false); });
  window.addEventListener('blur', () => { if (compareHold.peek()) setHold(false); });
}
