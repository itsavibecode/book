// Overlay drawing for selections and masks: marching ants (crisp at every zoom, traced off the
// pointer path by ants.ts), dialog previews, mattes (overlay, on black, on white, black and
// white, on layers) and the mask views (Alt-click a mask thumbnail: mask alone; Backslash: red
// overlay). Everything is drawn in document space through the view transform.
import type { Mask } from '@/engine';
import type { DocTab } from '@/app/state';
import { antsTransform, maskView, previewSel, type Matte } from '@/app/selectionState';
import { antsFor, type Ants } from './ants';

interface MatteCache { mask: Mask; version: unknown; kind: Matte | 'alone'; canvas: HTMLCanvasElement }
const matteCache = new Map<string, MatteCache>();

function buildMatte(mask: Mask, kind: Matte | 'alone'): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = mask.w;
  c.height = mask.h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(mask.w, mask.h);
  const d = img.data, m = mask.data;
  for (let i = 0, j = 0; i < m.length; i++, j += 4) {
    const v = m[i];
    if (kind === 'alone' || kind === 'bw') { d[j] = d[j + 1] = d[j + 2] = v; d[j + 3] = 255; }
    else if (kind === 'overlay') { d[j] = 255; d[j + 1] = 0; d[j + 2] = 0; d[j + 3] = (255 - v) >> 1; }
    else if (kind === 'black') { d[j + 3] = 255 - v; }
    else if (kind === 'white') { d[j] = d[j + 1] = d[j + 2] = 255; d[j + 3] = 255 - v; }
  }
  g.putImageData(img, 0, 0);
  return c;
}

function matteFor(slot: string, mask: Mask, version: unknown, kind: Matte | 'alone'): HTMLCanvasElement {
  const hit = matteCache.get(slot);
  if (hit && hit.mask === mask && hit.version === version && hit.kind === kind) return hit.canvas;
  const canvas = buildMatte(mask, kind);
  matteCache.set(slot, { mask, version, kind, canvas });
  return canvas;
}

function docTransform(g: CanvasRenderingContext2D, dpr: number, tab: DocTab): void {
  const v = tab.view;
  g.setTransform(dpr * v.zoom, 0, 0, dpr * v.zoom, dpr * v.panX, dpr * v.panY);
}

function strokeAnts(g: CanvasRenderingContext2D, dpr: number, tab: DocTab, ants: Ants, phase: number, extra: typeof antsTransform.m): void {
  const v = tab.view;
  g.save();
  docTransform(g, dpr, tab);
  if (extra) g.transform(extra[0], extra[1], extra[2], extra[3], extra[4], extra[5]);
  // Keep the line 1 screen pixel wide whatever the zoom and extra scale.
  const scale = extra ? Math.sqrt(Math.abs(extra[0] * extra[3] - extra[1] * extra[2])) || 1 : 1;
  const unit = 1 / (v.zoom * scale);
  g.lineWidth = unit;
  g.setLineDash([4 * unit, 4 * unit]);
  const draw = () => {
    if (ants.core) g.stroke(ants.path);
    else if (ants.bounds) {
      // Nothing above 50 percent: outline the soft area's bounds so the selection stays visible.
      const b = ants.bounds;
      g.strokeRect(b.x, b.y, b.w, b.h);
    }
  };
  g.lineDashOffset = -phase * unit;
  g.strokeStyle = '#ffffff';
  draw();
  g.lineDashOffset = -phase * unit + 4 * unit;
  g.strokeStyle = '#000000';
  draw();
  g.restore();
}

function drawMatte(g: CanvasRenderingContext2D, dpr: number, tab: DocTab, canvas: HTMLCanvasElement): void {
  g.save();
  docTransform(g, dpr, tab);
  g.imageSmoothingEnabled = tab.view.zoom < 1;
  g.drawImage(canvas, 0, 0);
  g.restore();
}

let checker: CanvasPattern | null = null;
function drawChecker(g: CanvasRenderingContext2D, dpr: number, tab: DocTab): void {
  if (!checker) {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const cg = c.getContext('2d')!;
    cg.fillStyle = '#ffffff'; cg.fillRect(0, 0, 16, 16);
    cg.fillStyle = '#d0d0d5'; cg.fillRect(0, 0, 8, 8); cg.fillRect(8, 8, 8, 8);
    checker = g.createPattern(c, 'repeat');
  }
  if (!checker) return;
  const v = tab.view;
  g.save();
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  checker.setTransform(new DOMMatrix().translateSelf(v.panX, v.panY));
  g.fillStyle = checker;
  g.fillRect(v.panX, v.panY, tab.doc.width * v.zoom, tab.doc.height * v.zoom);
  g.restore();
}

/** Returns true while something on the overlay animates (ants), so the caller keeps redrawing. */
export function drawSelectionLayers(g: CanvasRenderingContext2D, dpr: number, tab: DocTab, phase: number, kick: () => void): boolean {
  let animate = false;
  const mv = maskView.peek();
  if (mv && mv.tabKey === tab.key) {
    const n = tab.doc.getNode(mv.nodeId);
    if (n?.mask) drawMatte(g, dpr, tab, matteFor('maskview', n.mask, tab.doc.version, mv.mode));
  }
  const pv = previewSel.peek();
  const preview = pv && pv.tabKey === tab.key ? pv : null;
  if (preview && preview.matte === 'layers') {
    // The picture of the result over the layers below, on the transparency checkerboard.
    if (preview.image) { drawChecker(g, dpr, tab); drawMatte(g, dpr, tab, preview.image); }
  } else if (preview && preview.mask && preview.matte !== 'ants') {
    drawMatte(g, dpr, tab, matteFor('preview', preview.mask, preview.version, preview.matte));
  }
  const sel = tab.doc.selection;
  if (sel && (!preview || preview.additive)) {
    const ants = antsFor('doc', sel.mask, sel, kick);
    if (ants) { strokeAnts(g, dpr, tab, ants, phase, antsTransform.m); animate = true; }
  }
  if (preview && preview.mask && preview.matte === 'ants') {
    const ants = antsFor('preview', preview.mask, preview.version, kick);
    if (ants) { strokeAnts(g, dpr, tab, ants, phase, null); animate = true; }
  }
  return animate;
}
