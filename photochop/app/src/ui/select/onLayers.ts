// Refine edge, View = "On layers": the active layer cut out by the refined mask, over the layers
// below it (layers above are left out so the edge can be judged). Rendered by a throwaway CPU
// compositor from a stand-in document: a shallow copy of the layer tree in which the active node
// carries the refined mask. The real document, its compositor and its history are never touched.
import { createCompositor, type AnyNode, type DocumentLike, type GroupNode, type Mask, type NodeId } from '@/engine';

/** Copy of `group` with everything above the path to `id` dropped and `id` given `mask`. */
function cutTree(group: GroupNode, id: NodeId, mask: Mask): GroupNode | null {
  const children: AnyNode[] = [];
  for (const c of group.children) {
    if (c.id === id) {
      children.push({ ...c, mask, maskEnabled: true } as AnyNode);
      return { ...group, children };
    }
    if (c.type === 'group') {
      const inner = cutTree(c, id, mask);
      if (inner) { children.push(inner); return { ...group, children }; }
    }
    children.push(c);
  }
  return null;
}

/** A canvas (document size) of the "On layers" view, or null when there is no active layer. */
export function renderOnLayers(doc: DocumentLike, mask: Mask): HTMLCanvasElement | null {
  const id = doc.activeId;
  if (!id) return null;
  const root = cutTree(doc.root, id, mask);
  if (!root) return null;
  // Only what the CPU compositor reads: size, the tree, and a subscription it can drop.
  const standIn = { width: doc.width, height: doc.height, root, subscribe: () => () => {} } as unknown as DocumentLike;
  const comp = createCompositor('cpu');
  try {
    comp.resize(doc.width, doc.height);
    comp.composite(standIn);
    const out = document.createElement('canvas');
    out.width = doc.width;
    out.height = doc.height;
    out.getContext('2d')?.drawImage(comp.canvas as CanvasImageSource, 0, 0);
    return out;
  } finally {
    comp.dispose();
  }
}
