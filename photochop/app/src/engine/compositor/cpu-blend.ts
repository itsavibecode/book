// CPU blending primitives. blendSurface is the 0.1.0 hot path (straight source, optional mask);
// blendLayer adds what live effects need (premultiplied sources, a clipping alpha); blendAdjust
// mixes an adjustment layer's result into the backdrop. All work in document space, restricted to
// `region`, and match the GL shaders in gl-shaders.ts.
import type { Mask, Rect } from '../types';
import { BLEND_DISSOLVE, blendColor, blendPixel, DISSOLVE_SEED } from './blend';
import { hash01 } from '../effects/glsl';
import type { Surface } from './content';

/** Straight RGBA surface whose alpha limits what is drawn (a clipping base). */
export type ClipSurface = Surface;

/**
 * Blends src over dst inside region (all document space). opacity 0..1; mask is document-sized
 * and multiplies the source alpha (pixels outside the mask count as hidden).
 */
export function blendSurface(dst: Surface, src: Surface, region: Rect, opacity: number, mask: Mask | null, mode: number): void {
  const x0 = Math.max(region.x, src.x, dst.x);
  const x1 = Math.min(region.x + region.w, src.x + src.w, dst.x + dst.w);
  const y0 = Math.max(region.y, src.y, dst.y);
  const y1 = Math.min(region.y + region.h, src.y + src.h, dst.y + dst.h);
  if (x1 <= x0 || y1 <= y0 || opacity <= 0) return;
  const s = src.data, d = dst.data;
  const md = mask ? mask.data : null;
  const mw = mask ? mask.w : 0, mh = mask ? mask.h : 0;
  for (let y = y0; y < y1; y++) {
    let si = ((y - src.y) * src.w + (x0 - src.x)) * 4;
    let di = ((y - dst.y) * dst.w + (x0 - dst.x)) * 4;
    const rowOut = md !== null && (y < 0 || y >= mh);
    if (rowOut) continue;
    const mrow = y * mw;
    for (let x = x0; x < x1; x++, si += 4, di += 4) {
      const a8 = s[si + 3];
      if (a8 === 0) continue;
      let sa = (a8 / 255) * opacity;
      if (md !== null) {
        if (x < 0 || x >= mw) continue;
        const m = md[mrow + x];
        if (m === 0) continue;
        sa *= m / 255;
      }
      blendPixel(d, di, s[si] / 255, s[si + 1] / 255, s[si + 2] / 255, sa, mode, x, y);
    }
  }
}

function clipAlpha(c: ClipSurface, x: number, y: number): number {
  const lx = x - c.x, ly = y - c.y;
  if (lx < 0 || ly < 0 || lx >= c.w || ly >= c.h) return 0;
  return c.data[(ly * c.w + lx) * 4 + 3] / 255;
}

/** blendSurface for effect results: src may be premultiplied, and clip (when given) limits it. */
export function blendLayer(dst: Surface, src: Surface, region: Rect, opacity: number, mask: Mask | null, mode: number,
  premul: boolean, clip: ClipSurface | null): void {
  if (!premul && !clip) { blendSurface(dst, src, region, opacity, mask, mode); return; }
  const x0 = Math.max(region.x, src.x, dst.x);
  const x1 = Math.min(region.x + region.w, src.x + src.w, dst.x + dst.w);
  const y0 = Math.max(region.y, src.y, dst.y);
  const y1 = Math.min(region.y + region.h, src.y + src.h, dst.y + dst.h);
  if (x1 <= x0 || y1 <= y0 || opacity <= 0) return;
  const s = src.data, d = dst.data;
  for (let y = y0; y < y1; y++) {
    let si = ((y - src.y) * src.w + (x0 - src.x)) * 4;
    let di = ((y - dst.y) * dst.w + (x0 - dst.x)) * 4;
    for (let x = x0; x < x1; x++, si += 4, di += 4) {
      const a8 = s[si + 3];
      if (a8 === 0) continue;
      let sa = (a8 / 255) * opacity;
      if (mask) {
        if (x < 0 || y < 0 || x >= mask.w || y >= mask.h) continue;
        const m = mask.data[y * mask.w + x];
        if (m === 0) continue;
        sa *= m / 255;
      }
      if (clip) {
        const k = clipAlpha(clip, x, y);
        if (k === 0) continue;
        sa *= k;
      }
      if (premul) {
        const inv = 1 / a8;
        blendPixel(d, di, Math.min(1, s[si] * inv), Math.min(1, s[si + 1] * inv), Math.min(1, s[si + 2] * inv), sa, mode, x, y);
      } else {
        blendPixel(d, di, s[si] / 255, s[si + 1] / 255, s[si + 2] / 255, sa, mode, x, y);
      }
    }
  }
}

const MIX = new Float64Array(3);

/**
 * Adjustment layer: the backdrop's own pixels replaced by the adjusted ones, mixed by
 * t = opacity x mask x clip. With a blend mode, the adjusted colour is first blended onto the
 * backdrop colour (so Luminosity applies only the tonal change); alpha follows the adjusted
 * image, which equals the backdrop's for adjust effects. In premultiplied terms:
 *   out = lerp(backdrop, blend(backdrop, adjusted), t)
 */
export function blendAdjust(dst: Surface, res: Surface, region: Rect, opacity: number, mask: Mask | null, mode: number,
  premul: boolean, clip: ClipSurface | null): void {
  const x0 = Math.max(region.x, dst.x), x1 = Math.min(region.x + region.w, dst.x + dst.w);
  const y0 = Math.max(region.y, dst.y), y1 = Math.min(region.y + region.h, dst.y + dst.h);
  if (x1 <= x0 || y1 <= y0 || opacity <= 0) return;
  const s = res.data, d = dst.data;
  for (let y = y0; y < y1; y++) {
    let di = ((y - dst.y) * dst.w + (x0 - dst.x)) * 4;
    for (let x = x0; x < x1; x++, di += 4) {
      let t = opacity;
      if (mask) {
        if (x < 0 || y < 0 || x >= mask.w || y >= mask.h) continue;
        t *= mask.data[y * mask.w + x] / 255;
      }
      if (clip) t *= clipAlpha(clip, x, y);
      if (t <= 0) continue;
      if (mode === BLEND_DISSOLVE) t = hash01(x, y, DISSOLVE_SEED) < t ? 1 : 0;
      if (t <= 0) continue;
      const lx = x - res.x, ly = y - res.y;
      const inside = lx >= 0 && ly >= 0 && lx < res.w && ly < res.h;
      const si = inside ? (ly * res.w + lx) * 4 : -1;
      const a8 = si < 0 ? 0 : s[si + 3];
      const as = a8 / 255;
      let sr = 0, sg = 0, sb = 0;
      if (a8 > 0) {
        if (premul) { const inv = 1 / a8; sr = Math.min(1, s[si] * inv); sg = Math.min(1, s[si + 1] * inv); sb = Math.min(1, s[si + 2] * inv); }
        else { sr = s[si] / 255; sg = s[si + 1] / 255; sb = s[si + 2] / 255; }
      }
      const ab = d[di + 3] / 255, br = d[di] / 255, bg = d[di + 1] / 255, bb = d[di + 2] / 255;
      if (ab > 0 && as > 0) { blendColor(mode, br, bg, bb, sr, sg, sb, MIX); sr = MIX[0]; sg = MIX[1]; sb = MIX[2]; }
      const ao = ab + (as - ab) * t;
      if (ao <= 0) { d[di] = 0; d[di + 1] = 0; d[di + 2] = 0; d[di + 3] = 0; continue; }
      const k0 = ab * (1 - t), k1 = as * t;
      d[di] = ((br * k0 + sr * k1) / ao) * 255;
      d[di + 1] = ((bg * k0 + sg * k1) / ao) * 255;
      d[di + 2] = ((bb * k0 + sb * k1) / ao) * 255;
      d[di + 3] = ao * 255;
    }
  }
}
