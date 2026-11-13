// How a group's children are drawn, decided once for both compositors so their order and
// clipping rules cannot drift apart.
//
// A clipping run is a base layer plus the clipped layers directly above it (clip = true). It is
// composited as a unit, as Photoshop does: the base is drawn into an empty buffer, every clipped
// layer is drawn onto it limited to the base's alpha (after its effects, times its mask), and the
// buffer is blended into the backdrop with the base's own opacity and blend mode. The base's
// under-styles (drop shadow) go straight into the backdrop first.
//
// Rules: a clipped layer with nothing below it acts as an ordinary layer; a hidden (or 0 percent)
// base hides its whole run; hidden members are skipped; in compare mode adjustment layers are
// skipped, and a run whose base is an adjustment layer is skipped whole.
import type { AnyNode } from '../types';

export interface DrawItem {
  base: AnyNode;
  /** Visible clipped layers above the base, bottom to top (empty for an ordinary layer). */
  members: AnyNode[];
}

const shows = (n: AnyNode, compare: boolean) => n.visible && n.opacity > 0 && !(compare && n.type === 'adjustment');

export function planChildren(children: readonly AnyNode[], compare: boolean): DrawItem[] {
  const out: DrawItem[] = [];
  let current: { item: DrawItem; drawn: boolean } | null = null;
  for (const n of children) {
    if (n.clip && current) {
      if (current.drawn && shows(n, compare)) current.item.members.push(n);
      continue;
    }
    const item: DrawItem = { base: n, members: [] };
    current = { item, drawn: shows(n, compare) };
    if (current.drawn) out.push(item);
  }
  return out;
}

/** True when any node in the tree (groups included) has a live effect or is an adjustment or fill layer. */
export function treeHasEffects(children: readonly AnyNode[]): boolean {
  for (const n of children) {
    if (n.effects.length || n.clip || n.fillOpacity !== 1 || n.type === 'adjustment' || n.type === 'fill') return true;
    if (n.type === 'group' && treeHasEffects(n.children)) return true;
  }
  return false;
}
