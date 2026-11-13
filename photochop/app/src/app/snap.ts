// Snapping and smart guides. A Snapper collects its targets once when a gesture starts (guides,
// document edges and centre, other layers' content edges and centres), then each pointer move
// only compares numbers: no scans and nothing bigger than a few small objects per move.
// Tolerance is 6 screen pixels. Alt held during the drag suspends snapping (the smart guides
// still show what lines up).
import { signal } from '@preact/signals';
import type { NodeId, Point, Rect } from '@/engine';
import { viewAids } from './guides';
import type { DocTab } from './state';

export const SNAP_PX = 6;

type Kind = 'guide' | 'doc' | 'layer';
interface Target { pos: number; kind: Kind; lo: number; hi: number }

/** A magenta line on the overlay: axis 'v' is a vertical line at x = pos from y = from to y = to. */
export interface SmartLine { axis: 'h' | 'v'; pos: number; from: number; to: number; label: string | null; at: Point | null }

/** What the overlay draws; replaced on every move of a gesture and cleared when it ends. */
export const smart = { lines: [] as SmartLine[] };
/** Bumped when `smart.lines` changes so the overlay redraws. */
export const smartVersion = signal(0);

export function clearSmart(): void {
  if (!smart.lines.length) return;
  smart.lines = [];
  smartVersion.value++;
}

function descendantsOf(tab: DocTab, ids: readonly NodeId[]): Set<NodeId> {
  const out = new Set<NodeId>();
  const add = (id: NodeId) => {
    out.add(id);
    const n = tab.doc.getNode(id);
    if (n?.type === 'group') n.children.forEach((c) => add(c.id));
  };
  ids.forEach(add);
  // Ancestors of a moving layer contain it, so their bounds move with it too.
  for (const id of ids) for (let p = tab.doc.parentOf(id); p && p !== tab.doc.root; p = tab.doc.parentOf(p.id)) out.add(p.id);
  return out;
}

export class Snapper {
  private xs: Target[] = [];
  private ys: Target[] = [];
  private tol: number;
  private gridStep = 0;

  /** `snapLayers: false` (drawing marquees and new shapes) still shows layer smart guides but only snaps to guides, grid and the document. */
  constructor(private tab: DocTab, exclude: readonly NodeId[] = [], private readonly opts: { snapLayers?: boolean } = {}) {
    const a = viewAids.peek();
    const doc = tab.doc;
    this.tol = SNAP_PX / Math.max(0.0001, tab.view.zoom);
    if (a.grid && a.snapGrid) this.gridStep = Math.max(1, a.gridSpacing / Math.max(1, a.gridSubdiv));
    if (a.guides && a.snapGuides) {
      for (const g of doc.guides) (g.axis === 'v' ? this.xs : this.ys).push({ pos: g.pos, kind: 'guide', lo: -Infinity, hi: Infinity });
    }
    // Document edges and centre are always collected (smart guides show them); snapping to them is a setting.
    for (const x of [0, doc.width / 2, doc.width]) this.xs.push({ pos: x, kind: 'doc', lo: 0, hi: doc.height });
    for (const y of [0, doc.height / 2, doc.height]) this.ys.push({ pos: y, kind: 'doc', lo: 0, hi: doc.width });
    const skip = descendantsOf(tab, exclude);
    for (const r of doc.flatten()) {
      const n = r.node;
      if (n.type === 'group' || !n.visible || skip.has(n.id)) continue;
      let hidden = false;
      for (let p = doc.parentOf(n.id); p && p !== doc.root; p = doc.parentOf(p.id)) if (!p.visible) hidden = true;
      if (hidden) continue;
      const b = doc.contentBounds(n.id);
      if (!b) continue;
      for (const x of [b.x, b.x + b.w / 2, b.x + b.w]) this.xs.push({ pos: x, kind: 'layer', lo: b.y, hi: b.y + b.h });
      for (const y of [b.y, b.y + b.h / 2, b.y + b.h]) this.ys.push({ pos: y, kind: 'layer', lo: b.x, hi: b.x + b.w });
    }
  }

  private enabled(kind: Kind): boolean {
    const a = viewAids.peek();
    if (!a.snap) return false;
    return kind === 'guide' ? a.snapGuides : kind === 'doc' ? a.snapDocument : a.snapLayers && this.opts.snapLayers !== false;
  }

  /** Best correction along one axis for any of the candidate values. */
  private best(list: Target[], values: readonly number[]): number {
    let best = 0, bestD = this.tol + 1e-9;
    for (const t of list) {
      if (!this.enabled(t.kind)) continue;
      for (const v of values) {
        const d = Math.abs(t.pos - v);
        if (d < bestD) { bestD = d; best = t.pos - v; }
      }
    }
    if (this.gridStep && viewAids.peek().snap) {
      for (const v of values) {
        const g = Math.round(v / this.gridStep) * this.gridStep;
        const d = Math.abs(g - v);
        if (d < bestD) { bestD = d; best = g - v; }
      }
    }
    return best;
  }

  /** Snaps a moving box (its edges and centre). Returns the corrected offset. */
  rect(r: Rect, alt: boolean): { dx: number; dy: number } {
    const xs = [r.x, r.x + r.w / 2, r.x + r.w], ys = [r.y, r.y + r.h / 2, r.y + r.h];
    const dx = alt ? 0 : this.best(this.xs, xs);
    const dy = alt ? 0 : this.best(this.ys, ys);
    this.updateSmart({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h });
    return { dx, dy };
  }

  /** Snaps one dragged point (a box corner or edge). `axes` limits which coordinates may move. */
  point(p: Point, alt: boolean, axes: { x: boolean; y: boolean } = { x: true, y: true }, box?: Rect): Point {
    const x = axes.x && !alt ? p.x + this.best(this.xs, [p.x]) : p.x;
    const y = axes.y && !alt ? p.y + this.best(this.ys, [p.y]) : p.y;
    if (box) this.updateSmart(box);
    else this.updateSmart({ x, y, w: 0, h: 0 });
    return { x, y };
  }

  /** Smart guides for a box after snapping: lines where its edges or centre meet another layer or the document. */
  updateSmart(r: Rect): void {
    const lines: SmartLine[] = [];
    if (viewAids.peek().smartGuides) {
      const eps = 0.5;
      const xs = [r.x, r.x + r.w / 2, r.x + r.w], ys = [r.y, r.y + r.h / 2, r.y + r.h];
      for (const t of this.xs) {
        if (t.kind === 'guide' || !xs.some((v) => Math.abs(v - t.pos) < eps)) continue;
        lines.push(this.line('v', t, r.y, r.y + r.h));
      }
      for (const t of this.ys) {
        if (t.kind === 'guide' || !ys.some((v) => Math.abs(v - t.pos) < eps)) continue;
        lines.push(this.line('h', t, r.x, r.x + r.w));
      }
    }
    if (lines.length || smart.lines.length) {
      smart.lines = lines;
      smartVersion.value++;
    }
  }

  private line(axis: 'h' | 'v', t: Target, lo: number, hi: number): SmartLine {
    const from = Math.min(lo, t.lo), to = Math.max(hi, t.hi);
    let label: string | null = null, at: Point | null = null;
    if (t.kind === 'layer') {
      // Gap between the moving box and the other layer along the line.
      const gap = t.lo >= hi ? t.lo - hi : lo >= t.hi ? lo - t.hi : 0;
      if (gap >= 1) {
        const mid = t.lo >= hi ? (hi + t.lo) / 2 : (t.hi + lo) / 2;
        label = `${Math.round(gap)} px`;
        at = axis === 'v' ? { x: t.pos, y: mid } : { x: mid, y: t.pos };
      }
    }
    return { axis, pos: t.pos, from, to, label, at };
  }

  end(): void { clearSmart(); }
}

/** A snapper for one gesture (targets collected now, once). */
export function beginSnap(tab: DocTab, exclude: readonly NodeId[] = [], opts: { snapLayers?: boolean } = {}): Snapper {
  return new Snapper(tab, exclude, opts);
}
