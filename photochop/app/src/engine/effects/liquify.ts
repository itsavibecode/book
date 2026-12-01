// Liquify displacement field (OWNED BY THE FILTERS AGENT). The field is an Asset of kind 'field':
// w x h nodes, 2 floats each = the SOURCE offset in document px (output pixel q shows the layer at
// q + offset). Nodes span the whole document: node (i, j) sits at (i W / (w - 1), j H / (h - 1)),
// about one node per 4 px (coarser for very large documents, at most about a million nodes), so
// the placement follows from the document and the asset alone. The 'liquify' filter reads it as
// an aux asset and interpolates bilinearly between nodes.
//
// Every tool composes with what is already there: a dab maps each node P inside the brush to a
// source point Q (P moved by the tool), and the new offset is (Q - P) + old offset at Q, sampled
// bilinearly from a snapshot of the old field. So strokes stack exactly as warps do, without
// resampling the picture again and again.
import type { DocumentLike, LiquifyLike } from '../contract';
import { newId } from '../id';
import type { Asset, NodeId, Point } from '../types';

export type LiquifyTool = Parameters<LiquifyLike['dab']>[0];

const TARGET_CELL = 4;
const MAX_NODES = 1_000_000;
/** Per dab at full pressure: bloat / pucker scale step, twirl angle (rad), reconstruct and smooth mix. */
const BLOAT_RATE = 0.06;
const TWIRL_RATE = 0.08;
const RECON_RATE = 0.3;
const SMOOTH_RATE = 0.5;

/** Node grid for a document: w x h nodes. */
export function liquifyGridSize(W: number, H: number): { w: number; h: number } {
  const cell = Math.max(TARGET_CELL, Math.ceil(Math.sqrt((W * H) / MAX_NODES)));
  return { w: Math.max(2, Math.ceil(W / cell) + 1), h: Math.max(2, Math.ceil(H / cell) + 1) };
}

/** Pressure and density are 0..1; values above 1 are read as percentages (the reference UI's 10..100). */
function unit(v: number): number {
  const x = Number.isFinite(v) ? (v > 1 ? v / 100 : v) : 0;
  return Math.min(1, Math.max(0, x));
}

/** Falloff exponent for density 0..1: 4 (soft, centre-weighted) at 0, 1 at 0.5, 0.25 (flat, hard-edged) at 1. */
export function densityExponent(density: number): number {
  return 4 ** (1 - 2 * unit(density));
}

const MODE = { push: 0, bloat: 1, pucker: 2, twirlCw: 3, twirlCcw: 4, reconstruct: 5, smooth: 6 } as const;

export class LiquifyField implements LiquifyLike {
  readonly w: number;
  readonly h: number;
  /** Node spacing in document px. */
  readonly sx: number;
  readonly sy: number;
  readonly data: Float32Array;
  private snap = new Float32Array(0);
  private s0x = 0; private s0y = 0; private s1x = -1; private s1y = -1; private sw = 0;

  constructor(readonly W: number, readonly H: number, existing?: { w: number; h: number; data: Float32Array }) {
    const g = existing ?? liquifyGridSize(W, H);
    this.w = g.w; this.h = g.h;
    this.sx = W / (this.w - 1); this.sy = H / (this.h - 1);
    this.data = existing ? existing.data.slice() : new Float32Array(this.w * this.h * 2);
  }

  /** Bilinear offset at document position (x, y) into out[0], out[1] (0 outside the grid). */
  sample(x: number, y: number, out: Float64Array | Float32Array): void {
    this.bil(x / this.sx, y / this.sy, out, false);
  }

  private node(i: number, j: number, c: number, old: boolean): number {
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return 0;
    if (old && i >= this.s0x && i <= this.s1x && j >= this.s0y && j <= this.s1y) return this.snap[((j - this.s0y) * this.sw + i - this.s0x) * 2 + c];
    return this.data[(j * this.w + i) * 2 + c];
  }

  private bil(gx: number, gy: number, out: Float64Array | Float32Array, old: boolean): void {
    const i = Math.floor(gx), j = Math.floor(gy), tx = gx - i, ty = gy - j;
    for (let c = 0; c < 2; c++) {
      const a = this.node(i, j, c, old), b = this.node(i + 1, j, c, old), d = this.node(i, j + 1, c, old), e = this.node(i + 1, j + 1, c, old);
      const top = a + (b - a) * tx, bot = d + (e - d) * tx;
      out[c] = top + (bot - top) * ty;
    }
  }

  dab(tool: LiquifyTool, at: Point, from: Point, size: number, pressure: number, density: number): void {
    const mode = MODE[tool];
    if (mode === undefined) return;
    const R = Math.max(1, size / 2), pr = unit(pressure), e = densityExponent(density);
    if (pr <= 0) return;
    if (mode !== MODE.push) { this.stamp(mode, at.x, at.y, R, e, pr, 0, 0); return; }
    // Push: walk from `from` to `at` in steps of at most a quarter of the radius; each step moves
    // what sits under the brush by the step, weighted by the falloff (fully at the centre).
    const vx = at.x - from.x, vy = at.y - from.y, len = Math.hypot(vx, vy);
    if (len === 0) return;
    const n = Math.ceil(len / (R / 4)), stx = vx / n, sty = vy / n;
    for (let k = 1; k <= n; k++) this.stamp(mode, from.x + stx * k, from.y + sty * k, R, e, pr, stx, sty);
  }

  private stamp(mode: number, cx: number, cy: number, R: number, e: number, pr: number, vx: number, vy: number): void {
    const { sx, sy, w, h } = this;
    const i0 = Math.max(0, Math.floor((cx - R) / sx)), i1 = Math.min(w - 1, Math.ceil((cx + R) / sx));
    const j0 = Math.max(0, Math.floor((cy - R) / sy)), j1 = Math.min(h - 1, Math.ceil((cy + R) / sy));
    if (i1 < i0 || j1 < j0) return;
    // Snapshot the nodes a source point can land on: the brush box grown by the largest move.
    const reach = Math.hypot(vx, vy) + R * Math.max(BLOAT_RATE, TWIRL_RATE) + 1;
    const gx = Math.ceil(reach / sx) + 1, gy = Math.ceil(reach / sy) + 1;
    this.s0x = Math.max(0, i0 - gx); this.s1x = Math.min(w - 1, i1 + gx);
    this.s0y = Math.max(0, j0 - gy); this.s1y = Math.min(h - 1, j1 + gy);
    this.sw = this.s1x - this.s0x + 1;
    const need = this.sw * (this.s1y - this.s0y + 1) * 2;
    if (this.snap.length < need) this.snap = new Float32Array(need * 2);
    for (let j = this.s0y; j <= this.s1y; j++) {
      const from = (j * w + this.s0x) * 2;
      this.snap.set(this.data.subarray(from, from + this.sw * 2), (j - this.s0y) * this.sw * 2);
    }
    const R2 = R * R, o = tmp, d = this.data;
    for (let j = j0; j <= j1; j++) {
      const py = j * sy, dy = py - cy;
      for (let i = i0; i <= i1; i++) {
        const px = i * sx, dx = px - cx, d2 = dx * dx + dy * dy;
        if (d2 >= R2) continue;
        const wgt = pr * (1 - d2 / R2) ** e, k = (j * w + i) * 2;
        let qx = px, qy = py;
        switch (mode) {
          case MODE.push: qx = px - wgt * vx; qy = py - wgt * vy; break;
          case MODE.bloat: qx = px - BLOAT_RATE * wgt * dx; qy = py - BLOAT_RATE * wgt * dy; break;
          case MODE.pucker: qx = px + BLOAT_RATE * wgt * dx; qy = py + BLOAT_RATE * wgt * dy; break;
          case MODE.twirlCw: case MODE.twirlCcw: {
            const a = (mode === MODE.twirlCw ? -TWIRL_RATE : TWIRL_RATE) * wgt, ca = Math.cos(a), sa = Math.sin(a);
            qx = cx + ca * dx - sa * dy; qy = cy + sa * dx + ca * dy;
            break;
          }
          case MODE.reconstruct: {
            const f = 1 - Math.min(1, RECON_RATE * wgt);
            d[k] = this.node(i, j, 0, true) * f; d[k + 1] = this.node(i, j, 1, true) * f;
            continue;
          }
          case MODE.smooth: {
            const m = Math.min(1, SMOOTH_RATE * wgt);
            for (let c = 0; c < 2; c++) {
              let sum = 0, n = 0;
              for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
                if (i + a < 0 || j + b < 0 || i + a >= w || j + b >= h) continue;
                sum += this.node(i + a, j + b, c, true); n++;
              }
              const cur = this.node(i, j, c, true);
              d[k + c] = cur + (sum / n - cur) * m;
            }
            continue;
          }
        }
        this.bil(qx / sx, qy / sy, o, true);
        d[k] = qx - px + o[0];
        d[k + 1] = qy - py + o[1];
      }
    }
    this.s1x = -1; this.s1y = -1;
  }

  reset(): void {
    this.data.fill(0);
  }

  /** Largest displacement in px (the filter's reach). */
  maxOffset(): number {
    return maxOffset(this.data);
  }

  toAsset(name: string): Asset {
    return { id: newId(), kind: 'field', name, w: this.w, h: this.h, data: this.data.slice() };
  }
}

const tmp = new Float64Array(2);

export function maxOffset(data: Float32Array): number {
  let m2 = 0;
  for (let i = 0; i < data.length; i += 2) {
    const v = data[i] * data[i] + data[i + 1] * data[i + 1];
    if (v > m2) m2 = v;
  }
  return Math.sqrt(m2);
}

/**
 * Starts (or, with `existing`, resumes) a liquify session on a layer. The field always covers the
 * document; `existing` must be a 'field' asset (from a liquify effect's `field` param).
 */
export function createLiquify(doc: DocumentLike, nodeId: NodeId, existing?: Asset): LiquifyLike {
  if (!doc.getNode(nodeId)) throw new Error('That layer no longer exists');
  if (existing && existing.kind !== 'field') throw new Error('This asset is not a liquify field');
  return new LiquifyField(doc.width, doc.height, existing && existing.kind === 'field' ? existing : undefined);
}
