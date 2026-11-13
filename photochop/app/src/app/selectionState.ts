// UI state for selections and masks that is not part of the document: the mask-painting
// target, the mask views (alone / red overlay), live previews shown by dialogs, the canvas mode
// that dialogs and Transform selection take over, and Reselect memory.
import { signal } from '@preact/signals';
import type { AnyNode, DocumentLike, Mask, NodeId } from '@/engine';
import type { Tool } from '@/tools/types';
import type { DocTab } from './state';

/** When set, Brush, Eraser and Fill paint into this layer's mask instead of its pixels. */
export const maskTarget = signal<{ tabKey: number; nodeId: NodeId } | null>(null);

/** 'alone' shows the mask as greyscale instead of the picture; 'overlay' tints hidden areas red. */
export const maskView = signal<{ tabKey: number; nodeId: NodeId; mode: 'alone' | 'overlay' } | null>(null);

export type Matte = 'ants' | 'overlay' | 'black' | 'white' | 'bw' | 'layers';

/**
 * A selection a dialog is previewing. The canvas shows it instead of doc.selection, drawn as
 * marching ants or as a matte. `mask: null` previews an empty result. `additive` draws it in
 * addition to the document's selection (Quick selection while dragging). `version` changes when
 * the same mask object was written to, so cached outlines are rebuilt.
 */
export interface SelPreview {
  tabKey: number; mask: Mask | null; matte: Matte; additive?: boolean; version?: number;
  /** Matte 'layers': a document-size picture of the result to draw instead of the canvas (Refine edge). */
  image?: HTMLCanvasElement | null;
}
export const previewSel = signal<SelPreview | null>(null);

/**
 * A canvas mode replaces the active tool while a dialog or an on-canvas session (Transform
 * selection, Colour range sampling) owns the canvas. Pan and zoom keep working.
 */
export type CanvasMode = Pick<Tool, 'onDown' | 'onMove' | 'onUp' | 'onKey' | 'onCancel' | 'renderOverlay' | 'onHover'> & {
  id: string;
  cursor: string;
};
export const canvasMode = signal<CanvasMode | null>(null);

/**
 * Set by a tool just before it starts a canvas mode from inside onDown (the Move tool's transform
 * handles): the viewport then hands the pointer that is already down to the new mode instead of
 * cancelling the gesture.
 */
export const gestureHandoff = { on: false };

/** A canvas mode that ignores pointer input (dialogs that only need the picture visible). */
export const LOCKED_MODE: CanvasMode = { id: 'locked', cursor: 'default', onDown() {}, onMove() {}, onUp() {} };

/**
 * Extra 2D transform (canvas order a b c d e f, document space) applied to the marching ants
 * while a tool drags or transforms the selection outline. null = ants drawn in place.
 */
export const antsTransform: { m: [number, number, number, number, number, number] | null } = { m: null };

/** The selection before the last Deselect, per document (Select > Reselect). */
export const lastSelection = new WeakMap<DocumentLike, Mask>();

/** The layer whose mask is being painted, when that is what the tools should do. */
export function maskPaintNode(tab: DocTab | null): AnyNode | null {
  const t = maskTarget.value;
  if (!tab || !t || t.tabKey !== tab.key) return null;
  const n = tab.doc.getNode(t.nodeId);
  return n && n.mask && n.id === tab.doc.activeId ? n : null;
}

/** Same as maskPaintNode without subscribing (for tools). */
export function peekMaskPaintNode(tab: DocTab | null): AnyNode | null {
  const t = maskTarget.peek();
  if (!tab || !t || t.tabKey !== tab.key) return null;
  const n = tab.doc.getNode(t.nodeId);
  return n && n.mask && n.id === tab.doc.activeId ? n : null;
}
