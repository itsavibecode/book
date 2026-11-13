// The distance field shared by every style on one layer (stroke, glows, bevel, spread): one exact
// Euclidean distance transform (select/edt.ts) of the layer's alpha thresholded at 50 percent,
// computed once per alpha change, the same way on both paths. The GL path reads the alpha back
// and runs the same code, so CPU and GL styles see identical distances.
//
// Field layout: 2 floats per pixel, .x = inside distance (from an inside pixel's centre to the
// nearest outside pixel's centre, 0 for outside pixels), .y = outside distance (to the nearest
// inside pixel, 0 for inside pixels). It covers the alpha's bounding box padded by `pad` and
// clipped to the document; outside that box reads return (0, FAR).
import { distanceField } from '../select/edt';
import type { Rect } from '../types';
import type { FieldImg } from './types';

export const FAR = 1e6;
/** Value a field read returns outside its region (inside 0, outside FAR). */
export const DIST_FILL: [number, number, number, number] = [0, FAR, 0, 0];

export interface AlphaSource { data: Uint8ClampedArray; x: number; y: number; w: number; h: number }

/** Bounding box (document px) of pixels with alpha > 0, or null. */
export function alphaBounds(src: AlphaSource): Rect | null {
  let x0 = src.w, y0 = src.h, x1 = -1, y1 = -1;
  const d = src.data;
  for (let y = 0; y < src.h; y++) {
    let i = y * src.w * 4 + 3;
    for (let x = 0; x < src.w; x++, i += 4) {
      if (d[i] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0 + src.x, y: y0 + src.y, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** FieldImg with fill = DIST_FILL; empty (0 x 0) when there is no alpha. */
export function layerDistance(src: AlphaSource, docW: number, docH: number, pad: number): FieldImg & { fill: number[] } {
  const b = alphaBounds(src);
  const empty = { data: new Float32Array(0), x: 0, y: 0, w: 0, h: 0, channels: 2 as const, scale: 1, fill: DIST_FILL };
  if (!b) return empty;
  const p = Math.ceil(Math.max(1, pad));
  const x0 = Math.max(0, b.x - p), y0 = Math.max(0, b.y - p);
  const x1 = Math.min(docW, b.x + b.w + p), y1 = Math.min(docH, b.y + b.h + p);
  const w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return empty;
  const inside = new Uint8Array(w * h), outside = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = y + y0 - src.y;
    for (let x = 0; x < w; x++) {
      const sx = x + x0 - src.x;
      const a = sx < 0 || sy < 0 || sx >= src.w || sy >= src.h ? 0 : src.data[(sy * src.w + sx) * 4 + 3];
      const k = y * w + x;
      if (a >= 128) inside[k] = 1; else outside[k] = 1;
    }
  }
  const toOut = distanceField(outside, w, h), toIn = distanceField(inside, w, h);
  const data = new Float32Array(w * h * 2);
  for (let k = 0; k < w * h; k++) {
    data[k * 2] = inside[k] ? Math.sqrt(Math.min(toOut.d2[k], FAR * FAR)) : 0;
    data[k * 2 + 1] = inside[k] ? 0 : Math.sqrt(Math.min(toIn.d2[k], FAR * FAR));
  }
  return { data, x: x0, y: y0, w, h, channels: 2, scale: 1, fill: DIST_FILL };
}
