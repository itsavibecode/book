// Warp: a 4 x 4 bicubic Bezier patch (16 control points, row-major, document space), the same
// shape the engine's warpNode and the compositor preview take. The undistorted grid spans the
// layer's content bounds; a pending free transform is carried in by mapping the points.
import { mat3Apply, warpGridFor, type Mat3, type Point, type Rect, type WarpGrid, type WarpPreset } from '@/engine';
import type { BoxView } from './transformModel';

/** Bernstein basis of degree 3. */
function bern(t: number, out: Float64Array): void {
  const u = 1 - t;
  out[0] = u * u * u; out[1] = 3 * u * u * t; out[2] = 3 * u * t * t; out[3] = t * t * t;
}
const bu = new Float64Array(4), bv = new Float64Array(4);

/** Point of the patch at (u, v) in 0..1. Allocation-free apart from the returned point. */
export function patchPoint(pts: readonly Point[], u: number, v: number): Point {
  bern(u, bu); bern(v, bv);
  let x = 0, y = 0;
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { const w = bv[r] * bu[c]; const p = pts[r * 4 + c]; x += w * p.x; y += w * p.y; }
  return { x, y };
}

export class WarpBox {
  points: Point[];
  preset: WarpPreset = 'none';
  bend = 50;
  private drag: null | { i: number; from: Point; start: Point[] } = null;

  constructor(readonly bounds: Rect, private readonly pre: Mat3 | null) {
    this.points = this.build('none', 0);
  }

  private build(preset: WarpPreset, bend: number): Point[] {
    const g = warpGridFor(this.bounds, preset, bend);
    return g.points.map((p) => (this.pre ? mat3Apply(this.pre, p) : { ...p }));
  }

  setPreset(preset: WarpPreset, bend: number): void {
    this.preset = preset;
    this.bend = bend;
    this.points = this.build(preset, preset === 'none' ? 0 : bend);
  }

  grid(): WarpGrid { return { points: this.points.map((p) => ({ ...p })) }; }

  isIdentity(): boolean {
    const id = this.build('none', 0);
    return !this.pre && this.points.every((p, i) => Math.abs(p.x - id[i].x) < 1e-6 && Math.abs(p.y - id[i].y) < 1e-6);
  }

  /** Control point index under a document point, or 'move' inside the patch, or null. */
  hit(doc: Point, view: BoxView, coarse: boolean): number | 'move' | null {
    const s = view.toScreen(doc);
    const r = coarse ? 22 : 7;
    let best = -1, bestD = Infinity;
    for (let i = 0; i < 16; i++) {
      const p = view.toScreen(this.points[i]);
      const d = Math.max(Math.abs(p.x - s.x), Math.abs(p.y - s.y));
      if (d <= r && d < bestD) { best = i; bestD = d; }
    }
    if (best >= 0) return best;
    const outline: Point[] = [];
    for (let k = 0; k <= 12; k++) outline.push(view.toScreen(patchPoint(this.points, k / 12, 0)));
    for (let k = 0; k <= 12; k++) outline.push(view.toScreen(patchPoint(this.points, 1, k / 12)));
    for (let k = 12; k >= 0; k--) outline.push(view.toScreen(patchPoint(this.points, k / 12, 1)));
    for (let k = 12; k >= 0; k--) outline.push(view.toScreen(patchPoint(this.points, 0, k / 12)));
    let inside = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const a = outline[i], b = outline[j];
      if ((a.y > s.y) !== (b.y > s.y) && s.x < ((b.x - a.x) * (s.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside ? 'move' : null;
  }

  begin(i: number | 'move', at: Point): void {
    this.drag = { i: i === 'move' ? -1 : i, from: { ...at }, start: this.points.map((p) => ({ ...p })) };
    this.preset = this.preset === 'none' ? 'none' : this.preset;
  }

  update(at: Point): void {
    const d = this.drag;
    if (!d) return;
    const dx = at.x - d.from.x, dy = at.y - d.from.y;
    if (d.i < 0) { this.points = d.start.map((p) => ({ x: p.x + dx, y: p.y + dy })); return; }
    this.points = d.start.map((p) => ({ ...p }));
    const p = d.start[d.i];
    this.points[d.i] = { x: p.x + dx, y: p.y + dy };
    // A corner carries its two neighbouring handles with it, as in Photoshop.
    const r = Math.floor(d.i / 4), c = d.i % 4;
    if ((r === 0 || r === 3) && (c === 0 || c === 3)) {
      const nc = c === 0 ? 1 : 2, nr = r === 0 ? 1 : 2;
      for (const j of [r * 4 + nc, nr * 4 + c, nr * 4 + nc]) this.points[j] = { x: d.start[j].x + dx, y: d.start[j].y + dy };
    }
  }

  end(): void { this.drag = null; }
  get dragging(): boolean { return !!this.drag; }
}
