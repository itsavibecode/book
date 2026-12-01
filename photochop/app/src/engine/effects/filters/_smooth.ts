// A Gaussian approximated by three box blurs per axis (box widths chosen to match the variance),
// used by the filters that subtract a blur from the picture (unsharp mask, smart sharpen, high
// pass) or divide by its alpha (halftone). Box sums of integers divided by an odd count can never
// land on a rounding tie, and the down / up passes carry tie-breaking nudges (see _shared.ts), so
// CPU and GL agree almost to the byte; that matters because these filters amplify any difference
// by 1 / alpha near soft edges. Large sigmas run at reduced resolution, as the Gaussian blur does.
import { blurPlan } from '../blur';
import type { Pass } from '../types';
import { boxAxisPass } from './box-blur';
import { downPass, upPass } from './_shared';

/** Radii of three boxes whose combined variance is close to sigma^2 (Kovesi's "boxes for Gauss"). */
export function boxRadii(sigma: number): [number, number, number] {
  const n = 3;
  let wl = Math.floor(Math.sqrt((12 * sigma * sigma) / n + 1));
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  const r = (w: number) => (w - 1) / 2;
  return [0, 1, 2].map((i) => r(i < m ? wl : wu)) as [number, number, number];
}

/** Passes blurring `input` (premultiplied) by about sigma into `output`. */
export function smoothPasses(input: string, output: string, sigma: number): Pass[] {
  const plan = blurPlan(Math.max(0, sigma));
  const f = plan.factor, radii = boxRadii(sigma / f);
  const out: Pass[] = [];
  let cur = input;
  if (f > 1) { out.push(downPass(input, `${output}_d`, f)); cur = `${output}_d`; }
  const steps: Array<[number, boolean]> = [];
  for (const r of radii) if (r > 0) steps.push([r, true]);
  for (const r of radii) if (r > 0) steps.push([r, false]);
  steps.forEach(([r, h], k) => {
    const last = f === 1 && k === steps.length - 1;
    const name = last ? output : `${output}_${k}`;
    out.push(boxAxisPass(cur, name, r, h, f));
    cur = name;
  });
  if (f > 1) out.push(upPass(cur, output, f));
  else if (steps.length === 0) out.push(boxAxisPass(input, output, 0, true));
  return out;
}

/** How far smoothPasses spreads content (document px). */
export function smoothReach(sigma: number): number {
  const f = blurPlan(Math.max(0, sigma)).factor, radii = boxRadii(sigma / f);
  return (radii[0] + radii[1] + radii[2]) * f + 3 * f;
}
