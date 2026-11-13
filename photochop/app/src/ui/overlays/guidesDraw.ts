// Grid (drawn on the base canvas, under nothing but the picture), guides and smart guides (drawn
// on the overlay). All positions are document pixels mapped through the view, so they follow
// zoom and pan. Guides use the accent; smart guides are the one magenta element, as designers
// expect, each with a dark under-stroke so they read on light and dark pictures.
import type { DocTab } from '@/app/state';
import { guideDrag, hoverGuide, viewAids } from '@/app/guides';
import { smart } from '@/app/snap';

// Two-tone lines: the light core reads on mid and dark surrounds (3:1 or more), the solid dark
// halo on light pictures and the light surround. Ratios are listed in the hand-over note.
export const GUIDE_COLOUR = '#8cb4ff';
const GUIDE_HALO = '#141a33';
export const SMART_COLOUR = '#ff8af6';
const SMART_HALO = '#2a0026';

/** Grid lines over the visible part of the document. Called by drawBase with the device-pixel transform. */
export function drawGrid(g: CanvasRenderingContext2D, tab: DocTab, dpr: number, W: number, H: number): void {
  const a = viewAids.peek();
  if (!a.grid) return;
  const { doc, view } = tab;
  const z = view.zoom * dpr, ox = view.panX * dpr, oy = view.panY * dpr;
  const major = Math.max(1, a.gridSpacing);
  const minor = major / Math.max(1, a.gridSubdiv);
  const x0 = Math.max(0, -ox / z), y0 = Math.max(0, -oy / z);
  const x1 = Math.min(doc.width, (W - ox) / z), y1 = Math.min(doc.height, (H - oy) / z);
  if (x1 <= x0 || y1 <= y0) return;
  const sy0 = oy + y0 * z, sy1 = oy + y1 * z, sx0 = ox + x0 * z, sx1 = ox + x1 * z;
  const pass = (step: number, style: string) => {
    if (step * z < 6) return; // too dense to read
    g.beginPath();
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { const px = Math.round(ox + x * z) + 0.5; g.moveTo(px, sy0); g.lineTo(px, sy1); }
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) { const py = Math.round(oy + y * z) + 0.5; g.moveTo(sx0, py); g.lineTo(sx1, py); }
    g.strokeStyle = style;
    g.stroke();
  };
  g.save();
  g.lineWidth = 1;
  if (a.gridSubdiv > 1) pass(minor, 'rgba(128, 128, 140, 0.28)');
  pass(major, 'rgba(110, 110, 125, 0.6)');
  g.restore();
}

function line(g: CanvasRenderingContext2D, axis: 'h' | 'v', at: number, from: number, to: number): void {
  g.beginPath();
  if (axis === 'v') { const x = Math.round(at) + 0.5; g.moveTo(x, from); g.lineTo(x, to); }
  else { const y = Math.round(at) + 0.5; g.moveTo(from, y); g.lineTo(to, y); }
}

function stroke(g: CanvasRenderingContext2D, colour: string, halo: string, width = 1): void {
  g.lineWidth = width + 2;
  g.strokeStyle = halo;
  g.stroke();
  g.lineWidth = width;
  g.strokeStyle = colour;
  g.stroke();
}

/** Guides across the whole viewport, the guide being dragged, and smart guides with distance labels. CSS-pixel transform. */
export function drawGuides(g: CanvasRenderingContext2D, tab: DocTab, cssW: number, cssH: number): void {
  const a = viewAids.peek();
  const v = tab.view;
  const drag = guideDrag.peek();
  g.save();
  if (a.guides) {
    const hov = hoverGuide.peek();
    for (const gd of tab.doc.guides) {
      if (drag && drag.id === gd.id) continue;
      const s = gd.axis === 'v' ? gd.pos * v.zoom + v.panX : gd.pos * v.zoom + v.panY;
      line(g, gd.axis, s, 0, gd.axis === 'v' ? cssH : cssW);
      stroke(g, GUIDE_COLOUR, GUIDE_HALO, hov === gd.id ? 2 : 1);
    }
  }
  if (drag) {
    const s = drag.axis === 'v' ? drag.pos * v.zoom + v.panX : drag.pos * v.zoom + v.panY;
    line(g, drag.axis, s, 0, drag.axis === 'v' ? cssH : cssW);
    g.setLineDash(drag.remove ? [4, 4] : []);
    stroke(g, GUIDE_COLOUR, GUIDE_HALO);
    g.setLineDash([]);
  }
  if (smart.lines.length) {
    g.font = '600 12px system-ui, -apple-system, "Segoe UI", sans-serif';
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    for (const l of smart.lines) {
      const at = l.axis === 'v' ? l.pos * v.zoom + v.panX : l.pos * v.zoom + v.panY;
      const off = l.axis === 'v' ? v.panY : v.panX;
      line(g, l.axis, at, l.from * v.zoom + off, l.to * v.zoom + off);
      stroke(g, SMART_COLOUR, SMART_HALO);
    }
    for (const l of smart.lines) {
      if (!l.label || !l.at) continue;
      const x = l.at.x * v.zoom + v.panX, y = l.at.y * v.zoom + v.panY;
      const w = g.measureText(l.label).width + 10;
      g.fillStyle = SMART_COLOUR;
      g.beginPath();
      g.roundRect(x - w / 2, y - 9, w, 18, 3);
      g.fill();
      g.fillStyle = SMART_HALO;
      g.fillText(l.label, x, y + 0.5);
    }
  }
  g.restore();
}
