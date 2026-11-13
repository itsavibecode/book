// The free-transform box. Pure geometry, no UI: the session (freeTransform.ts) owns one and the
// overlay (ui/overlays/transformDraw.ts) draws it.
//
// The starting box is a "frame": an origin and two unit axes (a rotated rectangle when the layer
// already carries a rotation, otherwise the content bounds). While the shape stays a
// parallelogram the state is a set of parameters in frame coordinates:
//   G(q) = t + L (q - r0),   L = Rot(angle) * Skew(skx, sky) * Scale(sx, sy)
// r0 is the reference point in the untransformed box and t is where it is now, so typing a
// scale or an angle always works about the reference point, as in Photoshop. Distort and
// perspective switch to four free corners (`quad`), mapped with a projective matrix.
// matrix() returns the document-to-document Mat3 the engine takes.
import { mat3Apply, mat3FromQuad, mat3Invert, mat3Multiply, type Mat3, type Point, type Rect } from '@/engine';

export type Side = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export type TxHandle = Side | 'move' | 'rotate' | 'ref';
export type TxMode = 'free' | 'skew' | 'distort' | 'perspective' | 'warp';
export type Quad = [Point, Point, Point, Point];

export const SIDES: Side[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const SIGN: Record<Side, [number, number]> = {
  nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0],
};
const CORNER_INDEX: Partial<Record<Side, number>> = { nw: 0, ne: 1, se: 2, sw: 3 };
const SIDE_CORNERS: Partial<Record<Side, [number, number]>> = { n: [0, 1], e: [1, 2], s: [2, 3], w: [3, 0] };

export interface Frame { o: Point; ex: Point; ey: Point; w: number; h: number }
export interface TxMods { shift: boolean; alt: boolean; ctrl: boolean }
export interface BoxView { toScreen(p: Point): Point }

export function frameFromRect(r: Rect): Frame {
  return { o: { x: r.x, y: r.y }, ex: { x: 1, y: 0 }, ey: { x: 0, y: 1 }, w: Math.max(1e-6, r.w), h: Math.max(1e-6, r.h) };
}

/** A frame from a rotated rectangle (corners clockwise from top-left); null when it is not one. */
export function frameFromQuad(q: Quad): Frame | null {
  const ux = q[1].x - q[0].x, uy = q[1].y - q[0].y, vx = q[3].x - q[0].x, vy = q[3].y - q[0].y;
  const w = Math.hypot(ux, uy), h = Math.hypot(vx, vy);
  if (w < 1e-6 || h < 1e-6) return null;
  const ex = { x: ux / w, y: uy / w }, ey = { x: vx / h, y: vy / h };
  if (Math.abs(ex.x * ey.x + ex.y * ey.y) > 1e-6 || ex.x * ey.y - ex.y * ey.x <= 0) return null;
  return { o: { ...q[0] }, ex, ey, w, h };
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
export function normAngle(d: number): number {
  let a = d % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return Math.round(a * 1000) / 1000;
}
const clampSkew = (d: number) => Math.max(-80, Math.min(80, d));
const nonZero = (v: number) => (Math.abs(v) < 1e-3 ? (v < 0 ? -1e-3 : 1e-3) : v);

interface State { r0: Point; t: Point; sx: number; sy: number; angle: number; skx: number; sky: number; quad: Quad | null }

export class FreeBox {
  readonly f: Frame;
  r0: Point;
  t: Point;
  sx = 1;
  sy = 1;
  angle = 0;
  skx = 0;
  sky = 0;
  quad: Quad | null = null;
  private drag: null | { handle: TxHandle; from: Point; st: State; ref: Point } = null;

  constructor(f: Frame) {
    this.f = f;
    this.r0 = { x: f.w / 2, y: f.h / 2 };
    this.t = { ...this.r0 };
  }

  // ---- coordinate helpers ----------------------------------------------------------------------
  private F(q: Point): Point { const f = this.f; return { x: f.o.x + q.x * f.ex.x + q.y * f.ey.x, y: f.o.y + q.x * f.ex.y + q.y * f.ey.y }; }
  private Finv(p: Point): Point { const f = this.f, dx = p.x - f.o.x, dy = p.y - f.o.y; return { x: dx * f.ex.x + dy * f.ex.y, y: dx * f.ey.x + dy * f.ey.y }; }
  private vecToLocal(v: Point): Point { const f = this.f; return { x: v.x * f.ex.x + v.y * f.ex.y, y: v.x * f.ey.x + v.y * f.ey.y }; }

  /** Rot * Skew as [a, b, c, d] (row-major 2 x 2) for the given angles. */
  private rs(angle = this.angle, skx = this.skx, sky = this.sky): [number, number, number, number] {
    const c = Math.cos(rad(angle)), s = Math.sin(rad(angle)), tx = Math.tan(rad(skx)), ty = Math.tan(rad(sky));
    return [c - s * ty, c * tx - s, s + c * ty, s * tx + c];
  }
  private lin(): [number, number, number, number] {
    const [a, b, c, d] = this.rs();
    return [a * this.sx, b * this.sy, c * this.sx, d * this.sy];
  }
  private G(q: Point): Point {
    const [a, b, c, d] = this.lin();
    const dx = q.x - this.r0.x, dy = q.y - this.r0.y;
    return { x: this.t.x + a * dx + b * dy, y: this.t.y + c * dx + d * dy };
  }
  private localRect(): Rect { return { x: 0, y: 0, w: this.f.w, h: this.f.h }; }
  private qMat(): Mat3 { return mat3FromQuad(this.localRect(), this.quad!); }

  /** Untransformed-box point (frame coordinates) to where it is now, in document space. */
  localToDoc(q: Point): Point { return this.quad ? mat3Apply(this.qMat(), q) : this.F(this.G(q)); }

  private snapshot(): State {
    return { r0: { ...this.r0 }, t: { ...this.t }, sx: this.sx, sy: this.sy, angle: this.angle, skx: this.skx, sky: this.sky, quad: this.quad ? (this.quad.map((p) => ({ ...p })) as Quad) : null };
  }
  private restore(s: State): void {
    this.r0 = { ...s.r0 }; this.t = { ...s.t }; this.sx = s.sx; this.sy = s.sy; this.angle = s.angle; this.skx = s.skx; this.sky = s.sky;
    this.quad = s.quad ? (s.quad.map((p) => ({ ...p })) as Quad) : null;
  }

  // ---- reading ------------------------------------------------------------------------------------
  corners(): Quad {
    const { w, h } = this.f;
    return [this.localToDoc({ x: 0, y: 0 }), this.localToDoc({ x: w, y: 0 }), this.localToDoc({ x: w, y: h }), this.localToDoc({ x: 0, y: h })];
  }
  handlePoint(s: Side): Point {
    const [ux, uy] = SIGN[s];
    return this.localToDoc({ x: ((ux + 1) / 2) * this.f.w, y: ((uy + 1) / 2) * this.f.h });
  }
  refDoc(): Point { return this.localToDoc(this.r0); }
  get distorted(): boolean { return !!this.quad; }
  get dragging(): boolean { return !!this.drag; }
  get dragHandle(): TxHandle | null { return this.drag?.handle ?? null; }

  isIdentity(): boolean {
    return !this.quad && this.sx === 1 && this.sy === 1 && this.angle === 0 && this.skx === 0 && this.sky === 0
      && Math.abs(this.t.x - this.r0.x) < 1e-9 && Math.abs(this.t.y - this.r0.y) < 1e-9;
  }

  /** Document-to-document matrix for setPreview / transformNodes. */
  matrix(): Mat3 {
    const f = this.f;
    const Fm: Mat3 = [f.ex.x, f.ey.x, f.o.x, f.ex.y, f.ey.y, f.o.y, 0, 0, 1];
    const Finv = mat3Invert(Fm) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
    if (this.quad) return clean(mat3Multiply(this.qMat(), Finv));
    const [a, b, c, d] = this.lin();
    const Gm: Mat3 = [a, b, this.t.x - (a * this.r0.x + b * this.r0.y), c, d, this.t.y - (c * this.r0.x + d * this.r0.y), 0, 0, 1];
    return clean(mat3Multiply(Fm, mat3Multiply(Gm, Finv)));
  }

  // ---- direct edits ---------------------------------------------------------------------------------
  /** Numeric fields: x / y place the reference point (document px); w / h are percent; angles in degrees. */
  setFields(v: Partial<{ x: number; y: number; w: number; h: number; angle: number; skx: number; sky: number }>): void {
    if (v.x !== undefined || v.y !== undefined) {
      const ref = this.refDoc();
      const p = { x: v.x ?? ref.x, y: v.y ?? ref.y };
      if (this.quad) this.quad = this.quad.map((q) => ({ x: q.x + p.x - ref.x, y: q.y + p.y - ref.y })) as Quad;
      else this.t = this.Finv(p);
    }
    if (this.quad) return;
    if (v.w !== undefined) this.sx = nonZero(v.w / 100);
    if (v.h !== undefined) this.sy = nonZero(v.h / 100);
    if (v.angle !== undefined) this.angle = normAngle(v.angle);
    if (v.skx !== undefined) this.skx = clampSkew(normAngle(v.skx));
    if (v.sky !== undefined) this.sky = clampSkew(normAngle(v.sky));
  }

  /** Reference point at a fraction of the untransformed box (0, 0.5 or 1 per axis); the box stays put. */
  setRef(fx: number, fy: number): void {
    const r = { x: fx * this.f.w, y: fy * this.f.h };
    if (!this.quad) this.t = this.G(r);
    this.r0 = r;
  }
  refFraction(): { fx: number; fy: number } { return { fx: this.r0.x / this.f.w, fy: this.r0.y / this.f.h }; }

  /** Rotates (degrees, clockwise) or flips about the reference point. */
  turn(degrees: number): void {
    if (this.quad) { const c = this.refDoc(); this.quad = this.quad.map((p) => rotateAbout(p, c, degrees)) as Quad; return; }
    this.angle = normAngle(this.angle + degrees);
  }
  flip(axis: 'h' | 'v'): void {
    if (this.quad) {
      const c = this.refDoc(), f = this.f;
      // Mirror across the box axis through the reference point.
      const n = axis === 'h' ? f.ex : f.ey;
      this.quad = this.quad.map((p) => { const d = (p.x - c.x) * n.x + (p.y - c.y) * n.y; return { x: p.x - 2 * d * n.x, y: p.y - 2 * d * n.y }; }) as Quad;
      return;
    }
    if (axis === 'h') { this.sx = -this.sx; this.skx = -this.skx; } else { this.sy = -this.sy; this.sky = -this.sky; }
  }

  /** Switches to four free corners (Distort / Perspective). */
  toQuad(): void { if (!this.quad) this.quad = this.corners(); }

  // ---- hit testing ----------------------------------------------------------------------------------
  hit(doc: Point, view: BoxView, coarse: boolean, mode: TxMode): TxHandle | null {
    const s = view.toScreen(doc);
    const r = coarse ? 22 : 7;
    const ref = view.toScreen(this.refDoc());
    if (Math.hypot(ref.x - s.x, ref.y - s.y) <= (coarse ? 18 : 6)) return 'ref';
    for (const h of SIDES) {
      const p = view.toScreen(this.handlePoint(h));
      if (Math.abs(p.x - s.x) <= r && Math.abs(p.y - s.y) <= r) return h;
    }
    const c = this.corners().map((p) => view.toScreen(p));
    if (pointInQuad(s, c)) return 'move';
    if (mode === 'free') for (const p of c) if (Math.hypot(p.x - s.x, p.y - s.y) <= (coarse ? 48 : 28)) return 'rotate';
    return null;
  }

  cursorFor(h: TxHandle | null): string {
    if (!h) return 'default';
    if (h === 'move') return 'move';
    if (h === 'ref') return 'crosshair';
    if (h === 'rotate') return 'alias';
    const p = this.handlePoint(h), c = this.localToDoc({ x: this.f.w / 2, y: this.f.h / 2 });
    const a = ((deg(Math.atan2(p.y - c.y, p.x - c.x)) % 180) + 180) % 180;
    return a < 22.5 || a >= 157.5 ? 'ew-resize' : a < 67.5 ? 'nwse-resize' : a < 112.5 ? 'ns-resize' : 'nesw-resize';
  }

  // ---- dragging -------------------------------------------------------------------------------------
  begin(handle: TxHandle, at: Point): void {
    this.drag = { handle, from: { ...at }, st: this.snapshot(), ref: this.refDoc() };
  }

  end(): void { this.drag = null; }

  /** What a side handle does with these modifiers in this mode. */
  static opFor(h: Side, mode: TxMode, mods: TxMods, distorted: boolean): 'scale' | 'skew' | 'distort' | 'perspective' | 'side' {
    const corner = h.length === 2;
    if (mode === 'perspective' || (mode === 'free' && mods.ctrl && mods.alt && mods.shift)) return corner ? 'perspective' : 'skew';
    if (mode === 'distort' || (mode === 'free' && mods.ctrl)) return corner ? 'distort' : mode === 'distort' ? 'side' : 'skew';
    if (mode === 'skew') return corner ? 'scale' : 'skew';
    if (distorted) return corner ? 'distort' : 'side';
    return 'scale';
  }

  update(at: Point, mods: TxMods, mode: TxMode): void {
    const dr = this.drag;
    if (!dr) return;
    const st = dr.st;
    this.restore(st);
    const delta = { x: at.x - dr.from.x, y: at.y - dr.from.y };
    const h = dr.handle;
    if (h === 'move') {
      if (this.quad) this.quad = this.quad.map((p) => ({ x: p.x + delta.x, y: p.y + delta.y })) as Quad;
      else { const v = this.vecToLocal(delta); this.t = { x: st.t.x + v.x, y: st.t.y + v.y }; }
      return;
    }
    if (h === 'ref') {
      if (this.quad) {
        const inv = mat3Invert(this.qMat());
        if (inv) this.r0 = mat3Apply(inv, at);
      } else {
        const tNew = this.Finv(at);
        const [a, b, c, d] = this.lin();
        const det = a * d - b * c;
        if (Math.abs(det) < 1e-12) return;
        const vx = tNew.x - st.t.x, vy = tNew.y - st.t.y;
        this.r0 = { x: st.r0.x + (d * vx - b * vy) / det, y: st.r0.y + (-c * vx + a * vy) / det };
        this.t = tNew;
      }
      return;
    }
    if (h === 'rotate') {
      const c = dr.ref;
      let dd = deg(Math.atan2(at.y - c.y, at.x - c.x) - Math.atan2(dr.from.y - c.y, dr.from.x - c.x));
      if (this.quad) {
        if (mods.shift) dd = Math.round(dd / 15) * 15;
        this.quad = st.quad!.map((p) => rotateAbout(p, c, dd)) as Quad;
      } else {
        let a = st.angle + dd;
        if (mods.shift) a = Math.round(a / 15) * 15;
        this.angle = normAngle(a);
      }
      return;
    }
    const op = FreeBox.opFor(h, mode, mods, !!st.quad);
    if (op === 'distort' || op === 'perspective' || op === 'side') {
      const q: Quad = (st.quad ? st.quad.map((p) => ({ ...p })) : this.corners()) as Quad;
      if (op === 'distort') {
        const i = CORNER_INDEX[h]!;
        q[i] = { x: q[i].x + delta.x, y: q[i].y + delta.y };
      } else if (op === 'side') {
        for (const i of SIDE_CORNERS[h]!) q[i] = { x: q[i].x + delta.x, y: q[i].y + delta.y };
      } else {
        // Perspective: the dragged corner and its partner along the edge most parallel to the drag move in opposite directions.
        const i = CORNER_INDEX[h]!;
        const nbrs = [(i + 1) % 4, (i + 3) % 4];
        let best = nbrs[0], bestDot = -1, dir = { x: 1, y: 0 };
        for (const j of nbrs) {
          const ex = q[j].x - q[i].x, ey = q[j].y - q[i].y, len = Math.hypot(ex, ey) || 1;
          const u = { x: ex / len, y: ey / len };
          const dot = Math.abs(u.x * delta.x + u.y * delta.y);
          if (dot > bestDot) { bestDot = dot; best = j; dir = u; }
        }
        const k = dir.x * delta.x + dir.y * delta.y;
        q[i] = { x: q[i].x + dir.x * k, y: q[i].y + dir.y * k };
        q[best] = { x: q[best].x - dir.x * k, y: q[best].y - dir.y * k };
      }
      this.quad = q;
      return;
    }
    const [ux, uy] = SIGN[h];
    const hl = { x: ((ux + 1) / 2) * this.f.w, y: ((uy + 1) / 2) * this.f.h };
    const P = this.Finv(at);
    if (op === 'skew') {
      // Slide the dragged side along itself; the opposite side stays where it is.
      const a = { x: ((1 - ux) / 2) * this.f.w, y: ((1 - uy) / 2) * this.f.h };
      if (ux === 0) a.x = hl.x; else a.y = hl.y;
      const A = this.G(a);
      const cr = Math.cos(rad(st.angle)), sr = Math.sin(rad(st.angle));
      const vx = P.x - A.x, vy = P.y - A.y;
      const d = { x: cr * vx + sr * vy, y: -sr * vx + cr * vy };
      if (ux === 0) this.skx = clampSkew(deg(Math.atan(d.x / (st.sy * (hl.y - a.y) || 1e-9))));
      else this.sky = clampSkew(deg(Math.atan(d.y / (st.sx * (hl.x - a.x) || 1e-9))));
      const [la, lb, lc, ld] = this.lin();
      const ax = a.x - this.r0.x, ay = a.y - this.r0.y;
      this.t = { x: A.x - (la * ax + lb * ay), y: A.y - (lc * ax + ld * ay) };
      return;
    }
    // Scale: about the opposite handle, or about the reference point with Alt.
    const a = mods.alt ? { ...st.r0 } : { x: ((1 - ux) / 2) * this.f.w, y: ((1 - uy) / 2) * this.f.h };
    if (!mods.alt) { if (ux === 0) a.x = hl.x; if (uy === 0) a.y = hl.y; }
    const A = this.G(a);
    const [ra, rb, rc, rd] = this.rs();
    const det = ra * rd - rb * rc;
    if (Math.abs(det) < 1e-12) return;
    const vx = P.x - A.x, vy = P.y - A.y;
    const d = { x: (rd * vx - rb * vy) / det, y: (-rc * vx + ra * vy) / det };
    const hv = { x: hl.x - a.x, y: hl.y - a.y };
    let sx = st.sx, sy = st.sy;
    if (ux && uy && !mods.shift) {
      const dir = { x: st.sx * hv.x, y: st.sy * hv.y };
      const dd = dir.x * dir.x + dir.y * dir.y;
      if (dd > 1e-12) { const f = (d.x * dir.x + d.y * dir.y) / dd; sx = st.sx * f; sy = st.sy * f; }
    } else {
      if (ux && Math.abs(hv.x) > 1e-9) sx = d.x / hv.x;
      if (uy && Math.abs(hv.y) > 1e-9) sy = d.y / hv.y;
    }
    this.sx = nonZero(sx);
    this.sy = nonZero(sy);
    const [la, lb, lc, ld] = this.lin();
    const ax = a.x - this.r0.x, ay = a.y - this.r0.y;
    this.t = { x: A.x - (la * ax + lb * ay), y: A.y - (lc * ax + ld * ay) };
  }

  /** Moves one corner to a document point (Distort with a snapped point, or typed in). */
  setCorner(i: number, p: Point): void {
    this.toQuad();
    this.quad![i] = { ...p };
  }
}

export function rotateAbout(p: Point, c: Point, degrees: number): Point {
  const r = rad(degrees), cs = Math.cos(r), sn = Math.sin(r), dx = p.x - c.x, dy = p.y - c.y;
  return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
}

export function pointInQuad(p: Point, q: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const a = q[i], b = q[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function clean(m: Mat3): Mat3 {
  return m.map((v) => { const r = Math.round(v); return Math.abs(v - r) < 1e-9 ? r : v; }) as Mat3;
}

/** Axis-aligned bounds of points. */
export function boundsOf(pts: Point[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
