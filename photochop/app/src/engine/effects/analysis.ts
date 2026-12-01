// Histogram and auto corrections. OWNED BY THE ADJUST AGENT.
//
// histogram(): the composite (compositor.readImageData(), i.e. the LATEST composite the caller
// made) or one layer after its effects (renderNodeWithEffects). Each pixel counts with weight
// alpha x selection coverage (both 0..1), so a half-transparent or half-selected pixel counts
// half; bins are the rounded sums. Luminance is Rec. 709. Images above about 2 MP are sampled on
// a regular grid (every k-th pixel in x and y) to stay fast.
//
// autoParams(): returns ready-to-add Effects of this agent's own types, never baked pixels, and
// an empty array when the picture already spans the range (the UI can say "nothing to do").
import type { CompositorLike, DocumentLike } from '../contract';
import type { Effect, Mask, NodeId, Rect } from '../types';
import { createEffect } from './registry';
import { levelsKey } from './adjust/levels';

export interface Histogram { r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array; count: number }

/** Pixels above this are sampled with a stride. */
export const HISTOGRAM_MAX_PIXELS = 2_100_000;
/** Fraction clipped at each end by the auto corrections (0.1 percent). */
export const AUTO_CLIP = 0.001;

const acc = [new Float64Array(256), new Float64Array(256), new Float64Array(256), new Float64Array(256)];

/**
 * Histogram of straight RGBA8 pixels (w x h, document placement at 0, 0). sel: a document-sized
 * coverage mask or null. rect limits the scan (selection bounds).
 */
export function histogramFromPixels(data: Uint8ClampedArray, w: number, h: number, sel: Mask | null, rect?: Rect): Histogram {
  for (const a of acc) a.fill(0);
  const [ar, ag, ab, al] = acc;
  const x0 = Math.max(0, rect?.x ?? 0), y0 = Math.max(0, rect?.y ?? 0);
  const x1 = Math.min(w, rect ? rect.x + rect.w : w), y1 = Math.min(h, rect ? rect.y + rect.h : h);
  const area = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const step = area > HISTOGRAM_MAX_PIXELS ? Math.ceil(Math.sqrt(area / HISTOGRAM_MAX_PIXELS)) : 1;
  const sd = sel && sel.w === w && sel.h === h ? sel.data : null;
  let total = 0;
  for (let y = y0; y < y1; y += step) {
    let i = (y * w + x0) * 4, j = y * w + x0;
    for (let x = x0; x < x1; x += step, i += 4 * step, j += step) {
      const a = data[i + 3];
      if (a === 0) continue;
      let wt = a / 255;
      if (sd) {
        const s = sd[j];
        if (s === 0) continue;
        wt *= s / 255;
      }
      const r = data[i], g = data[i + 1], b = data[i + 2];
      ar[r] += wt; ag[g] += wt; ab[b] += wt;
      al[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)] += wt;
      total += wt;
    }
  }
  const out = (f: Float64Array) => Uint32Array.from(f, (v) => Math.round(v));
  return { r: out(ar), g: out(ag), b: out(ab), l: out(al), count: Math.round(total) };
}

export function histogram(compositor: CompositorLike, doc: DocumentLike, nodeId?: NodeId): Histogram {
  const img = nodeId ? compositor.renderNodeWithEffects(doc, nodeId) : compositor.readImageData();
  const sel = doc.selection;
  return histogramFromPixels(img.data, img.width, img.height, sel ? sel.mask : null, sel ? sel.bounds : undefined);
}

/** Mean, median, standard deviation and total of one channel's bins (the histogram panel). */
export function histogramStats(bins: Uint32Array): { mean: number; median: number; stdDev: number; count: number } {
  let n = 0, s = 0, s2 = 0;
  for (let i = 0; i < 256; i++) { n += bins[i]; s += bins[i] * i; s2 += bins[i] * i * i; }
  if (n === 0) return { mean: 0, median: 0, stdDev: 0, count: 0 };
  const mean = s / n;
  let c = 0, median = 0;
  for (let i = 0; i < 256; i++) { c += bins[i]; if (c >= n / 2) { median = i; break; } }
  return { mean, median, stdDev: Math.sqrt(Math.max(0, s2 / n - mean * mean)), count: n };
}

/** [black, white]: the first and last bins after clipping `clip` of the total at each end. */
export function clipPoints(bins: ArrayLike<number>, clip = AUTO_CLIP): [number, number] {
  let total = 0;
  for (let i = 0; i < 256; i++) total += bins[i];
  if (total <= 0) return [0, 255];
  const limit = total * clip;
  let lo = 0, c = 0;
  for (; lo < 255; lo++) { c += bins[lo]; if (c > limit) break; }
  let hi = 255;
  c = 0;
  for (; hi > 0; hi--) { c += bins[hi]; if (c > limit) break; }
  return hi > lo ? [lo, hi] : [lo, lo];
}

/** Median bin of a channel after a levels stretch [black, white], as 0..1. */
function stretchedMedian(bins: ArrayLike<number>, black: number, white: number): number {
  let total = 0;
  for (let i = 0; i < 256; i++) total += bins[i];
  let c = 0, m = 128;
  for (let i = 0; i < 256; i++) { c += bins[i]; if (c >= total / 2) { m = i; break; } }
  return Math.min(1, Math.max(0, (m - black) / Math.max(1, white - black)));
}

/** A stretch is worth doing when either end moves by more than this many levels. */
const SPREAD_SLACK = 2;
/** Smallest input range a channel must span to be stretched (a flat picture is left alone). */
const MIN_RANGE = 2;

function stretchOf(bins: ArrayLike<number>): [number, number] | null {
  const [b, w] = clipPoints(bins);
  if (w - b < MIN_RANGE) return null;
  if (b <= SPREAD_SLACK && w >= 255 - SPREAD_SLACK) return null;
  return [b, w];
}

/** Pure part of autoParams (unit-testable without a compositor). */
export function autoFromHistogram(h: Histogram, kind: 'levels' | 'contrast' | 'colour' | 'enhance'): Effect[] {
  if (h.count === 0) return [];
  const chans = ['red', 'green', 'blue'] as const;
  const bins = [h.r, h.g, h.b];
  if (kind === 'contrast') {
    const s = stretchOf(h.l);
    if (!s) return [];
    const e = createEffect('levels');
    e.params[levelsKey('', 'inBlack')] = s[0];
    e.params[levelsKey('', 'inWhite')] = s[1];
    return [e];
  }
  const stretches = bins.map(stretchOf);
  if (kind === 'colour') {
    const pts = bins.map((b, c) => stretches[c] ?? clipPoints(b));
    const med = bins.map((b, c) => stretchedMedian(b, pts[c][0], pts[c][1]));
    const target = (med[0] + med[1] + med[2]) / 3;
    const gammas = med.map((m) => (m > 0.02 && m < 0.98 && target > 0.02 && target < 0.98 ? Math.min(2, Math.max(0.5, Math.log(m) / Math.log(target))) : 1));
    const needsGamma = gammas.some((g) => Math.abs(g - 1) >= 0.02);
    if (!needsGamma && stretches.every((s) => !s)) return [];
    const e = createEffect('levels');
    chans.forEach((ch, c) => {
      const s = stretches[c];
      if (s) { e.params[levelsKey(ch, 'inBlack')] = s[0]; e.params[levelsKey(ch, 'inWhite')] = s[1]; }
      if (Math.abs(gammas[c] - 1) >= 0.02) e.params[levelsKey(ch, 'gamma')] = Math.round(gammas[c] * 100) / 100;
    });
    return [e];
  }
  if (stretches.every((s) => !s)) return [];
  const lv = createEffect('levels');
  chans.forEach((ch, c) => {
    const s = stretches[c];
    if (s) { lv.params[levelsKey(ch, 'inBlack')] = s[0]; lv.params[levelsKey(ch, 'inWhite')] = s[1]; }
  });
  if (kind === 'levels') return [lv];
  const vib = createEffect('vibrance');
  vib.params.vibrance = 15;
  const cv = createEffect('curves');
  cv.params.master = [{ x: 0, y: 0 }, { x: 64, y: 58 }, { x: 192, y: 198 }, { x: 255, y: 255 }];
  return [lv, vib, cv];
}

export function autoParams(compositor: CompositorLike, doc: DocumentLike, kind: 'levels' | 'contrast' | 'colour' | 'enhance', nodeId?: NodeId): Effect[] {
  return autoFromHistogram(histogram(compositor, doc, nodeId), kind);
}
