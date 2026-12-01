// Interactive (drag) quality on the CPU: a filter or style stage runs on a half-size copy of its
// input, with pixel-length params halved (those marked scalesWithSize) and a half-size document,
// and its result is scaled back up bilinearly. Used only while CompositorLike.setInteractive(true).
import type { Rect } from '../types';
import { downAverage, upBilinear } from './blur-cpu';
import { newImg, premultiply, scaledRegion, unpremultiply } from './img';
import { scaleEffect } from './scale';
import { prepare, type Prepared } from './stack';
import type { EffectEnv, FilterImpl, Img, StyleImpl } from './types';

export function halfEnv(env: EffectEnv): EffectEnv {
  return { ...env, docW: Math.ceil(env.docW / 2), docH: Math.ceil(env.docH / 2) };
}

/** Half-size copy (2 x 2 average), placed in half-document pixels (scale 1 in that world). */
export function downHalf(img: Img, env: EffectEnv): Img {
  const r = scaledRegion(img, 2, env.docW, env.docH);
  const out = newImg(r.x, r.y, r.w, r.h, 1);
  if (r.w > 0 && r.h > 0) downAverage(out, { ...img, scale: 1 }, 2);
  return out;
}

/** Bilinear back to full size over region (document pixels). */
export function upFull(small: Img, region: Rect): Img {
  const out = newImg(region.x, region.y, region.w, region.h, 1);
  if (region.w > 0 && region.h > 0) upBilinear(out, small, 2);
  return out;
}

/** Straight picture up to full size, interpolated premultiplied so transparent colour never bleeds. */
export function upFullStraight(small: Img, region: Rect): Img {
  return unpremultiply(upFull(premultiply(small, newImg(small.x, small.y, small.w, small.h, 1)), region));
}

/** The effect prepared for the half-size world (lengths halved). */
export function prepareHalf<I extends FilterImpl | StyleImpl>(p: Prepared<I>, henv: EffectEnv, envKey: string): Prepared<I> {
  return prepare(scaleEffect(p.effect, 0.5), p.impl, henv, `${envKey}|half`);
}

/** Region of a full-size rect in half-document pixels. */
export function halfRegion(r: Rect, env: EffectEnv): Rect {
  return scaledRegion(r, 2, env.docW, env.docH);
}
