// A transform box in document space: 8 scale handles, a rotate zone just outside the corners,
// drag inside to move. Plain TypeScript so any on-canvas session can host it (Transform
// selection now; free transform can reuse it and add skew, distort and the reference point).
//
// Model: the original rect (document space) is scaled by (sx, sy) about its centre, rotated by
// `angle` degrees, and its centre placed at (cx, cy). matrix() gives that as a 2D affine in canvas
// order [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f. toMat3() gives the row-major
// 3 x 3 the engine takes.
import type { Mat3, Point, Rect } from '@/engine';

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move' | 'rotate';
export type Affine = [number, number, number, number, number, number];

const SIGNS: Record<Exclude<Handle, 'move' | 'rotate'>, [number, number]> = {
  nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0],
};

export interface BoxView { toScreen(p: Point): Point }

export interface DragMods { shift: boolean; alt: boolean }

export class TransformBox {
  readonly rect: Rect;
  cx: number;
  cy: number;
  sx = 1;
  sy = 1;
  /** Degrees, clockwise on screen. */
  angle = 0;
  private drag: null | { handle: Handle; from: Point; start: { cx: number; cy: number; sx: number; sy: number; angle: number } } = null;

  constructor(rect: Rect) {
    this.rect = { ...rect };
    this.cx = rect.x + rect.w / 2;
    this.cy = rect.y + rect.h / 2;
  }

  get width(): number { return Math.abs(this.sx * this.rect.w); }
  get height(): number { return Math.abs(this.sy * this.rect.h); }

  isIdentity(): boolean {
    return this.sx === 1 && this.sy === 1 && this.angle === 0
      && this.cx === this.rect.x + this.rect.w / 2 && this.cy === this.rect.y + this.rect.h / 2;
  }

  matrix(): Affine {
    const r = (this.angle * Math.PI) / 180;
    const cos = Math.cos(r), sin = Math.sin(r);
    const a = cos * this.sx, b = sin * this.sx, c = -sin * this.sy, d = cos * this.sy;
    const ox = this.rect.x + this.rect.w / 2, oy = this.rect.y + this.rect.h / 2;
    return [a, b, c, d, this.cx - (a * ox + c * oy), this.cy - (b * ox + d * oy)];
  }

  toMat3(): Mat3 {
    const [a, b, c, d, e, f] = this.matrix();
    return [a, c, e, b, d, f, 0, 0, 1];
  }

  apply(p: Point): Point {
    const [a, b, c, d, e, f] = this.matrix();
    return { x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f };
  }

  /** Corners clockwise from top-left, document space. */
  corners(): [Point, Point, Point, Point] {
    const { x, y, w, h } = this.rect;
    return [this.apply({ x, y }), this.apply({ x: x + w, y }), this.apply({ x: x + w, y: y + h }), this.apply({ x, y: y + h })];
  }

  private handlePoint(h: keyof typeof SIGNS): Point {
    const [ux, uy] = SIGNS[h];
    const { x, y, w, h: hh } = this.rect;
    return this.apply({ x: x + w / 2 + (ux * w) / 2, y: y + hh / 2 + (uy * hh) / 2 });
  }

  /** What a pointer at `doc` would grab. `coarse` widens the targets for touch. */
  hit(doc: Point, view: BoxView, coarse = false): Handle | null {
    const s = view.toScreen(doc);
    const r = coarse ? 16 : 7;
    for (const h of Object.keys(SIGNS) as Array<keyof typeof SIGNS>) {
      const p = view.toScreen(this.handlePoint(h));
      if (Math.abs(p.x - s.x) <= r && Math.abs(p.y - s.y) <= r) return h;
    }
    const c = this.corners().map((p) => view.toScreen(p));
    if (pointInQuad(s, c)) return 'move';
    for (const p of c) if (Math.hypot(p.x - s.x, p.y - s.y) <= (coarse ? 40 : 26)) return 'rotate';
    return null;
  }

  cursorFor(h: Handle | null): string {
    if (!h) return 'default';
    if (h === 'move') return 'move';
    if (h === 'rotate') return 'alias';
    const base = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'].indexOf(h);
    const step = Math.round(((((this.angle % 360) + 360) % 360) / 45));
    return ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'][(base + step) % 4] ?? 'move';
  }

  begin(handle: Handle, at: Point): void {
    this.drag = { handle, from: at, start: { cx: this.cx, cy: this.cy, sx: this.sx, sy: this.sy, angle: this.angle } };
  }

  get dragging(): boolean { return !!this.drag; }

  /** Corners scale proportionally by default (Shift frees them); Alt scales about the centre. */
  update(at: Point, mods: DragMods): void {
    const dr = this.drag;
    if (!dr) return;
    const st = dr.start;
    if (dr.handle === 'move') {
      this.cx = st.cx + (at.x - dr.from.x);
      this.cy = st.cy + (at.y - dr.from.y);
      return;
    }
    if (dr.handle === 'rotate') {
      const a0 = Math.atan2(dr.from.y - st.cy, dr.from.x - st.cx);
      const a1 = Math.atan2(at.y - st.cy, at.x - st.cx);
      let deg = st.angle + ((a1 - a0) * 180) / Math.PI;
      if (mods.shift) deg = Math.round(deg / 15) * 15;
      this.angle = normAngle(deg);
      return;
    }
    const [ux, uy] = SIGNS[dr.handle];
    const rad = (st.angle * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const W0 = st.sx * this.rect.w, H0 = st.sy * this.rect.h;
    // Anchor: the opposite handle, or the centre with Alt. Local axes follow the box rotation.
    const ax = mods.alt ? 0 : (-ux * W0) / 2, ay = mods.alt ? 0 : (-uy * H0) / 2;
    const anchor = { x: st.cx + ax * cos - ay * sin, y: st.cy + ax * sin + ay * cos };
    const dx = at.x - anchor.x, dy = at.y - anchor.y;
    const lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos;
    const k = mods.alt ? 2 : 1;
    let w = ux ? Math.max(1, ux * lx * k) : W0;
    let h = uy ? Math.max(1, uy * ly * k) : H0;
    if (ux && uy && !mods.shift) {
      const f = Math.max(w / W0, h / H0);
      w = W0 * f;
      h = H0 * f;
    }
    this.sx = w / this.rect.w;
    this.sy = h / this.rect.h;
    if (mods.alt) { this.cx = st.cx; this.cy = st.cy; return; }
    const ox = (ux * w) / 2, oy = (uy * h) / 2;
    this.cx = anchor.x + ox * cos - oy * sin;
    this.cy = anchor.y + ox * sin + oy * cos;
  }

  end(): void { this.drag = null; }

  /** Numeric edits from the context bar: X, Y = centre; W, H in px; angle in degrees. */
  setFields(f: Partial<{ x: number; y: number; w: number; h: number; angle: number }>): void {
    if (f.x !== undefined) this.cx = f.x;
    if (f.y !== undefined) this.cy = f.y;
    if (f.w !== undefined && this.rect.w) this.sx = Math.max(1, f.w) / this.rect.w;
    if (f.h !== undefined && this.rect.h) this.sy = Math.max(1, f.h) / this.rect.h;
    if (f.angle !== undefined) this.angle = normAngle(f.angle);
  }

  draw(g: CanvasRenderingContext2D, view: BoxView): void {
    const c = this.corners().map((p) => view.toScreen(p));
    g.save();
    g.lineWidth = 1;
    g.strokeStyle = '#4c8dff';
    g.beginPath();
    g.moveTo(c[0].x, c[0].y);
    for (let i = 1; i < 4; i++) g.lineTo(c[i].x, c[i].y);
    g.closePath();
    g.stroke();
    for (const h of Object.keys(SIGNS) as Array<keyof typeof SIGNS>) {
      const p = view.toScreen(this.handlePoint(h));
      g.fillStyle = '#ffffff';
      g.strokeStyle = '#2f6fe4';
      g.fillRect(Math.round(p.x) - 3.5, Math.round(p.y) - 3.5, 7, 7);
      g.strokeRect(Math.round(p.x) - 3.5, Math.round(p.y) - 3.5, 7, 7);
    }
    g.restore();
  }
}

function normAngle(d: number): number {
  let a = d % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return Math.round(a * 100) / 100;
}

function pointInQuad(p: Point, q: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const a = q[i], b = q[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
