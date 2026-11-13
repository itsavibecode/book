// Histogram and auto corrections. OWNED BY THE ADJUST AGENT, who replaces the stubs.
// Read pixels with compositor.readImageData() (the composite) or
// compositor.renderNodeWithEffects(doc, nodeId) (one layer after its effects); honour
// doc.selection when present (count only selected pixels, weighted or thresholded, your call).
import type { CompositorLike, DocumentLike } from '../contract';
import type { Effect, NodeId } from '../types';

export interface Histogram { r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array; count: number }

export function histogram(_compositor: CompositorLike, _doc: DocumentLike, _nodeId?: NodeId): Histogram {
  throw new Error('0.3.0 stub: histogram');
}

export function autoParams(_compositor: CompositorLike, _doc: DocumentLike, _kind: 'levels' | 'contrast' | 'colour' | 'enhance', _nodeId?: NodeId): Effect[] {
  throw new Error('0.3.0 stub: autoParams');
}
