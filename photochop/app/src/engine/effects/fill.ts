// Content of a fill layer: one document-sized straight RGBA8 image, rendered on the CPU and used
// by both compositors (the GL one uploads it), so fill layers match exactly. Solid colour is
// final; gradient and pattern call the styles agent's hooks in gradient.ts / pattern.ts.
import type { Asset, FillDef } from '../types';
import { renderGradientFill } from './gradient';
import { newImg } from './img';
import { renderPatternFill } from './pattern';
import type { Img } from './types';

export function renderFill(fill: FillDef, docW: number, docH: number, assets: ReadonlyMap<string, Asset>): Img {
  const out = newImg(0, 0, docW, docH);
  if (fill.kind === 'solid') {
    const [r, g, b, a] = fill.color;
    const d = out.data;
    for (let i = 0; i < d.length; i += 4) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a; }
  } else if (fill.kind === 'gradient') {
    renderGradientFill(fill.gradient, out);
  } else {
    const a = assets.get(fill.asset);
    renderPatternFill(a && a.kind === 'pattern' ? a : undefined, fill.scale, fill.angle, out);
  }
  return out;
}

/** Cache key of a fill's pixels (the definition plus the asset object when it has one). */
export function fillKey(fill: FillDef, docW: number, docH: number, assets: ReadonlyMap<string, Asset>): string {
  const assetPart = fill.kind === 'pattern' ? `|a${assetVersion(assets.get(fill.asset))}` : '';
  return `${docW}x${docH}|${JSON.stringify(fill)}${assetPart}`;
}

const assetIds = new WeakMap<object, number>();
let nextAsset = 1;

function assetVersion(a: Asset | undefined): number {
  if (!a) return 0;
  let v = assetIds.get(a);
  if (v === undefined) { v = nextAsset++; assetIds.set(a, v); }
  return v;
}
