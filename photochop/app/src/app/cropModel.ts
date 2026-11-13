// The crop box: a centre, a size and an angle in document space. It may extend past the canvas
// (applying then grows it). Pure geometry; the Crop tool owns one per document.
import type { Point, Rect } from '@/engine';
import { rotateAbout, pointInQuad, type BoxView, type Quad, type Side, SIDES } from './transformModel';

export type CropHit = Side | 'move' | 'rotate' | 'new';

const SIGN: Record<Side, [number, number]> = {
  nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0],
};

export interface CropMods { shift: boolean; alt: boolean }

export class CropBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** Degrees, clockwise on screen. */
  angle = 0;
  private drag: null | { hit: CropHit; from: Point; st: { cx: number; cy: number; w: number; h: number; angle: number } } = null;

  constructor(r: Rect) {
    this.cx = r.x + r.w / 2;
    this.cy = r.y + r.h / 2;
    this.w = r.w;
    this.h = r.h;
  }

  /** Axis-aligned rect when the box is not rotated. */
  rect(): Rect { return { x: this.cx - this.w / 2, y: this.cy - this.h / 2, w: this.w, h: this.h }; }

  private toDoc(lx: number, ly: number): Point { return rotateAbout({ x: this.cx + lx, y: this.cy + ly }, { x: this.cx, y: this.cy }, this.angle); }
  private toLocal(p: Point, st: { cx: number; cy: number; angle: number } = this): Point {
    const q = rotateAbout(p, { x: st.cx, y: st.cy }, -st.angle);
    return { x: q.x - st.cx, y: q.y - st.cy };
  }

  corners(): Quad {
    const w = this.w / 2, h = this.h / 2;
    return [this.toDoc(-w, -h), this.toDoc(w, -h), this.toDoc(w, h), this.toDoc(-w, h)];
  }
  handlePoint(s: Side): Point { const [ux, uy] = SIGN[s]; return this.toDoc((ux * this.w) / 2, (uy * this.h) / 2); }

  hit(doc: Point, view: BoxView, coarse: boolean): CropHit {
    const s = view.toScreen(doc);
    const r = coarse ? 22 : 7;
    for (const h of SIDES) {
      const p = view.toScreen(this.handlePoint(h));
      if (Math.abs(p.x - s.x) <= r && Math.abs(p.y - s.y) <= r) return h;
    }
    const c = this.corners().map((p) => view.toScreen(p));
    if (pointInQuad(s, c)) return 'move';
    for (const p of c) if (Math.hypot(p.x - s.x, p.y - s.y) <= (coarse ? 56 : 36)) return 'rotate';
    return 'new';
  }

  cursorFor(h: CropHit | null): string {
    if (!h || h === 'new') return 'crosshair';
    if (h === 'move') return 'move';
    if (h === 'rotate') return 'alias';
    const base = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'].indexOf(h);
    const step = Math.round(((((this.angle % 360) + 360) % 360) / 45));
    return ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'][(base + step) % 4] ?? 'move';
  }

  begin(hit: CropHit, at: Point): void {
    this.drag = { hit, from: { ...at }, st: { cx: this.cx, cy: this.cy, w: this.w, h: this.h, angle: this.angle } };
    if (hit === 'new') { this.angle = 0; this.cx = at.x; this.cy = at.y; this.w = 0; this.h = 0; }
  }
  end(): void { this.drag = null; }
  get dragging(): boolean { return !!this.drag; }
  get dragHit(): CropHit | null { return this.drag?.hit ?? null; }

  /** `ratio` is width / height, or null for free. */
  update(at: Point, mods: CropMods, ratio: number | null): void {
    const d = this.drag;
    if (!d) return;
    const st = d.st;
    if (d.hit === 'move') { this.cx = st.cx + at.x - d.from.x; this.cy = st.cy + at.y - d.from.y; return; }
    if (d.hit === 'rotate') {
      const a0 = Math.atan2(d.from.y - st.cy, d.from.x - st.cx), a1 = Math.atan2(at.y - st.cy, at.x - st.cx);
      let a = st.angle + ((a1 - a0) * 180) / Math.PI;
      if (mods.shift) a = Math.round(a / 15) * 15;
      a = ((a % 360) + 540) % 360 - 180;
      this.angle = Math.round(a * 100) / 100;
      return;
    }
    if (d.hit === 'new') {
      let w = at.x - d.from.x, h = at.y - d.from.y;
      const r = ratio ?? (mods.shift ? 1 : null);
      if (r) { if (Math.abs(w) / r > Math.abs(h)) h = Math.sign(h || 1) * (Math.abs(w) / r); else w = Math.sign(w || 1) * Math.abs(h) * r; }
      if (mods.alt) { this.cx = d.from.x; this.cy = d.from.y; this.w = Math.abs(w) * 2; this.h = Math.abs(h) * 2; }
      else { this.cx = d.from.x + w / 2; this.cy = d.from.y + h / 2; this.w = Math.abs(w); this.h = Math.abs(h); }
      return;
    }
    const [ux, uy] = SIGN[d.hit];
    const p = this.toLocal(at, st);
    // Anchor: the opposite handle, or the centre with Alt (local coordinates about the old centre).
    const ax = mods.alt ? 0 : (-ux * st.w) / 2, ay = mods.alt ? 0 : (-uy * st.h) / 2;
    const k = mods.alt ? 2 : 1;
    let w = ux ? Math.max(1, ux * (p.x - ax) * k) : st.w;
    let h = uy ? Math.max(1, uy * (p.y - ay) * k) : st.h;
    const r = ratio ?? (ux && uy && mods.shift ? st.w / st.h : null);
    if (r) {
      if (ux && uy) { if (w / h > r) h = w / r; else w = h * r; }
      else if (ux) h = w / r;
      else w = h * r;
    }
    // New centre in local coordinates, then back to the document.
    const lcx = mods.alt ? 0 : ux ? ax + (ux * w) / 2 : 0;
    const lcy = mods.alt ? 0 : uy ? ay + (uy * h) / 2 : 0;
    const c = rotateAbout({ x: st.cx + lcx, y: st.cy + lcy }, { x: st.cx, y: st.cy }, st.angle);
    this.cx = c.x; this.cy = c.y; this.w = w; this.h = h;
  }

  /** Typed size, about the centre. */
  setSize(w: number | undefined, h: number | undefined, ratio: number | null): void {
    if (w !== undefined) { this.w = Math.max(1, w); if (ratio) this.h = this.w / ratio; }
    if (h !== undefined) { this.h = Math.max(1, h); if (ratio) this.w = this.h * ratio; }
  }

  /** Fits the current box to a ratio, keeping its centre and staying inside its old size. */
  conform(ratio: number): void {
    if (this.w / this.h > ratio) this.w = this.h * ratio; else this.h = this.w / ratio;
  }
}

/** Largest axis-aligned rectangle inside a w x h rectangle rotated by `degrees` (for Straighten). */
export function innerRect(w: number, h: number, degrees: number): { w: number; h: number } {
  const a = (Math.abs(degrees) * Math.PI) / 180;
  const sin = Math.abs(Math.sin(a)), cos = Math.abs(Math.cos(a));
  if (sin < 1e-9) return { w, h };
  const wide = w >= h;
  const long = wide ? w : h, short = wide ? h : w;
  let wr: number, hr: number;
  if (short <= 2 * sin * cos * long || Math.abs(sin - cos) < 1e-10) {
    const x = 0.5 * short;
    [wr, hr] = wide ? [x / sin, x / cos] : [x / cos, x / sin];
  } else {
    const cos2 = cos * cos - sin * sin;
    wr = (w * cos - h * sin) / cos2;
    hr = (h * cos - w * sin) / cos2;
  }
  return { w: Math.max(1, Math.floor(wr)), h: Math.max(1, Math.floor(hr)) };
}
