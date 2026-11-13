// View aids that are not part of the picture: rulers, guides (stored in the document through
// the guide commands), the grid, snapping and smart guides. The switches are UI settings
// (persisted by settings.ts); guides themselves live in doc.guides so they save and undo.
import { signal } from '@preact/signals';
import { commands as cmds, type DocumentLike, type Guide, type Point } from '@/engine';
import { activeTab, toast, type DocTab } from './state';
import { errorText } from './util';

export type RulerUnit = 'px' | 'percent' | 'in' | 'cm';

export interface ViewAids {
  rulers: boolean;
  guides: boolean;
  lockGuides: boolean;
  grid: boolean;
  /** Document pixels between major grid lines. */
  gridSpacing: number;
  /** Minor divisions inside each major cell (1 = none). */
  gridSubdiv: number;
  snap: boolean;
  snapGuides: boolean;
  snapGrid: boolean;
  snapDocument: boolean;
  snapLayers: boolean;
  smartGuides: boolean;
  unit: RulerUnit;
}

export const DEFAULT_AIDS: ViewAids = {
  rulers: false, guides: true, lockGuides: false, grid: false, gridSpacing: 50, gridSubdiv: 4,
  snap: true, snapGuides: true, snapGrid: true, snapDocument: true, snapLayers: true, smartGuides: true, unit: 'px',
};

export const viewAids = signal<ViewAids>({ ...DEFAULT_AIDS });

export function setAids(patch: Partial<ViewAids>): void {
  viewAids.value = { ...viewAids.peek(), ...patch };
}

export function mergeAids(saved: unknown): ViewAids {
  const out = { ...DEFAULT_AIDS };
  if (saved && typeof saved === 'object') {
    for (const k of Object.keys(DEFAULT_AIDS) as Array<keyof ViewAids>) {
      const v = (saved as Record<string, unknown>)[k];
      if (typeof v === typeof DEFAULT_AIDS[k]) (out as Record<string, unknown>)[k] = v;
    }
  }
  return out;
}

/** Ruler origin per document tab (document pixels). Not saved: a working aid for measuring. */
export const rulerOrigin = signal<Record<number, Point>>({});

export function originOf(tab: DocTab | null): Point {
  return (tab && rulerOrigin.value[tab.key]) || { x: 0, y: 0 };
}

export function setOrigin(tab: DocTab, p: Point | null): void {
  const next = { ...rulerOrigin.peek() };
  if (p) next[tab.key] = { x: Math.round(p.x), y: Math.round(p.y) }; else delete next[tab.key];
  rulerOrigin.value = next;
}

/**
 * Bumped when the canvas must recomposite and redraw without a document change (a transform
 * preview was set or cleared). The viewport listens and composites once on the next frame.
 */
export const repaint = signal(0);
export function requestRepaint(): void { repaint.value++; }

/** Live guide while one is dragged out of a ruler or moved (drawn on the overlay). */
export const guideDrag = signal<null | { axis: 'h' | 'v'; pos: number; id: string | null; remove: boolean }>(null);

// ---- units -------------------------------------------------------------------------------------

const UNIT_LABEL: Record<RulerUnit, string> = { px: 'px', percent: '%', in: 'in', cm: 'cm' };
export function unitLabel(u: RulerUnit): string { return UNIT_LABEL[u]; }

/** Document pixels to the unit. `axis` matters for percent (of width or of height). */
export function toUnit(px: number, axis: 'h' | 'v', u: RulerUnit, doc: DocumentLike): number {
  if (u === 'px') return px;
  if (u === 'percent') return (px / (axis === 'v' ? doc.width : doc.height)) * 100;
  const inches = px / (doc.dpi || 72);
  return u === 'in' ? inches : inches * 2.54;
}

export function fromUnit(v: number, axis: 'h' | 'v', u: RulerUnit, doc: DocumentLike): number {
  if (u === 'px') return v;
  if (u === 'percent') return (v / 100) * (axis === 'v' ? doc.width : doc.height);
  const inches = u === 'in' ? v : v / 2.54;
  return inches * (doc.dpi || 72);
}

export function unitDecimals(u: RulerUnit): number { return u === 'px' ? 0 : u === 'percent' ? 1 : 2; }

// ---- guide commands ----------------------------------------------------------------------------

function push(tab: DocTab, make: () => ReturnType<typeof cmds.addGuide>): boolean {
  try { tab.doc.history.push(make()); return true; } catch (e) { toast(errorText(e), 'error'); return false; }
}

export function addGuide(tab: DocTab, axis: 'h' | 'v', pos: number): boolean {
  if (!viewAids.peek().guides) setAids({ guides: true });
  return push(tab, () => cmds.addGuide(tab.doc, axis, Math.round(pos * 100) / 100));
}

export function moveGuide(tab: DocTab, id: string, pos: number): boolean {
  return push(tab, () => cmds.moveGuide(tab.doc, id, Math.round(pos * 100) / 100));
}

export function removeGuide(tab: DocTab, id: string): boolean {
  return push(tab, () => cmds.removeGuide(tab.doc, id));
}

export function clearGuides(): void {
  const tab = activeTab.peek();
  if (!tab) return;
  if (!tab.doc.guides.length) { toast('There are no guides to clear'); return; }
  push(tab, () => cmds.clearGuides(tab.doc));
}

/** The guide within `tol` screen pixels of a screen point, nearest first. */
export function guideAt(tab: DocTab, screen: Point, tol: number): Guide | null {
  const a = viewAids.peek();
  if (!a.guides) return null;
  const v = tab.view;
  let best: Guide | null = null, bestD = tol + 1;
  for (const g of tab.doc.guides) {
    const s = g.axis === 'v' ? g.pos * v.zoom + v.panX : g.pos * v.zoom + v.panY;
    const d = Math.abs((g.axis === 'v' ? screen.x : screen.y) - s);
    if (d <= tol && d < bestD) { best = g; bestD = d; }
  }
  return best;
}

/** Guide id under the pointer in the Move tool (Delete removes it). */
export const hoverGuide = signal<string | null>(null);
