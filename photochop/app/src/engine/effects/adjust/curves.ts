// Curves: a monotone cubic (Fritsch-Carlson) spline through up to 16 points per channel, for the
// composite ('master') and for 'red', 'green', 'blue'. Each param is a Point[] in 0..255 units,
// sorted by x on read. Outside the first and last point the curve is flat. The master curve runs
// first, then the channel's.
import type { Point } from '../../types';
import type { EffectModule, Params } from '../types';
import { buildLut, lutAdjust } from './colour';

export const CURVE_MAX_POINTS = 16;
export const CURVE_CHANNELS = ['master', 'red', 'green', 'blue'] as const;

const LINE: Point[] = [{ x: 0, y: 0 }, { x: 255, y: 255 }];

/** Preset shapes (the reference's five), applied to whichever channel the editor shows. */
export const CURVE_PRESETS: Array<{ name: string; points: Point[] }> = [
  { name: 'Linear', points: LINE },
  { name: 'Brighten', points: [{ x: 0, y: 0 }, { x: 64, y: 96 }, { x: 192, y: 230 }, { x: 255, y: 255 }] },
  { name: 'Darken', points: [{ x: 0, y: 0 }, { x: 64, y: 32 }, { x: 192, y: 160 }, { x: 255, y: 255 }] },
  { name: 'Increase contrast', points: [{ x: 0, y: 0 }, { x: 64, y: 32 }, { x: 192, y: 224 }, { x: 255, y: 255 }] },
  { name: 'Invert', points: [{ x: 0, y: 255 }, { x: 255, y: 0 }] },
];

/**
 * Cleans untrusted points: finite, clamped to 0..255, sorted by x, one point per x (the last
 * wins), at most 16 (extra points are dropped from the middle outwards: the first 15 and the last
 * are kept). Empty input gives the straight line.
 */
export function cleanPoints(raw: unknown): Point[] {
  if (!Array.isArray(raw)) return LINE.map((q) => ({ ...q }));
  const pts: Point[] = [];
  for (const q of raw) {
    if (!q || typeof q !== 'object') continue;
    const { x, y } = q as Point;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    pts.push({ x: Math.max(0, Math.min(255, x)), y: Math.max(0, Math.min(255, y)) });
  }
  pts.sort((a, b) => a.x - b.x);
  const out: Point[] = [];
  for (const q of pts) {
    if (out.length && out[out.length - 1].x === q.x) out[out.length - 1] = q;
    else out.push(q);
  }
  if (out.length === 0) return LINE.map((q) => ({ ...q }));
  if (out.length > CURVE_MAX_POINTS) return [...out.slice(0, CURVE_MAX_POINTS - 1), out[out.length - 1]];
  return out;
}

/**
 * Monotone cubic interpolation through clean points: returns f(x) for x in 0..255 (y in 0..255).
 * Between points that rise (or fall) the curve never overshoots; flat outside the end points.
 */
export function monotoneSpline(pts: Point[]): (x: number) => number {
  const n = pts.length;
  if (n === 1) return () => pts[0].y;
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  const d: number[] = [], m: number[] = new Array<number>(n);
  for (let k = 0; k < n - 1; k++) d.push((ys[k + 1] - ys[k]) / (xs[k + 1] - xs[k]));
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let k = 1; k < n - 1; k++) m[k] = d[k - 1] * d[k] <= 0 ? 0 : (d[k - 1] + d[k]) / 2;
  for (let k = 0; k < n - 1; k++) {
    if (d[k] === 0) { m[k] = 0; m[k + 1] = 0; continue; }
    const a = m[k] / d[k], b = m[k + 1] / d[k], s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[k] = t * a * d[k];
      m[k + 1] = t * b * d[k];
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let k = 0;
    while (k < n - 2 && x > xs[k + 1]) k++;
    const h = xs[k + 1] - xs[k], t = (x - xs[k]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[k] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * ys[k + 1] + (t3 - t2) * h * m[k + 1];
  };
}

function curveOf(p: Params, key: string): (v: number) => number {
  const f = monotoneSpline(cleanPoints(p[key]));
  return (v: number) => Math.max(0, Math.min(255, f(v * 255))) / 255;
}

function isLine(raw: unknown): boolean {
  const pts = cleanPoints(raw);
  return pts.length === 2 && pts[0].x === 0 && pts[0].y === 0 && pts[1].x === 255 && pts[1].y === 255;
}

const pointsWhy = (whose: string) => `Drag points up to brighten ${whose} at that tone, down to darken; an S shape adds contrast. Up to 16 points.`;

export const curves: EffectModule = {
  def: {
    type: 'curves',
    kind: 'adjust',
    name: 'Curves',
    category: 'Tone',
    summary: 'Precise control of every tone: lift shadows, tame highlights, add contrast or fix a colour cast.',
    editor: 'curves',
    params: [
      { key: 'master', label: 'RGB', kind: 'custom', default: LINE, why: pointsWhy('all channels') },
      { key: 'red', label: 'Red', kind: 'custom', default: LINE, why: pointsWhy('red (down adds cyan)') },
      { key: 'green', label: 'Green', kind: 'custom', default: LINE, why: pointsWhy('green (down adds magenta)') },
      { key: 'blue', label: 'Blue', kind: 'custom', default: LINE, why: pointsWhy('blue (down adds yellow)') },
    ],
    describe(p) {
      const edited = CURVE_CHANNELS.filter((c) => !isLine(p[c]));
      if (edited.length === 0) return 'Linear';
      const names: Record<string, string> = { master: 'RGB', red: 'red', green: 'green', blue: 'blue' };
      return edited.map((c) => names[c]).join(', ');
    },
  },
  impl: lutAdjust((p: Params) => {
    const m = curveOf(p, 'master');
    const ch = [curveOf(p, 'red'), curveOf(p, 'green'), curveOf(p, 'blue')];
    return buildLut((c, v) => ch[c](m(v)));
  }),
};
