// Rulers (View > Rulers, Ctrl R): a top and a left strip in document units that follow zoom and
// pan. Drag out of a strip to add a guide (release over the picture; release back on the ruler
// to drop it). Drag the corner to move the zero point, double-click it to reset; right-click a
// strip (or click the corner) for the unit: pixels, percent, inches, centimetres.
import { useEffect, useRef, useState } from 'preact/hooks';
import { activeTab, docVersion, pointerDoc, resolvedTheme, viewVersion, type DocTab } from '@/app/state';
import { addGuide, guideDrag, originOf, rulerOrigin, setAids, setOrigin, viewAids, type RulerUnit } from '@/app/guides';
import { canvasRef } from '@/app/shortcuts';
import { beginSnap, type Snapper } from '@/app/snap';
import { PopupMenu } from './primitives/PopupMenu';
import { tip } from './primitives/Tooltip';

export const RULER = 20;

function pxPerUnit(tab: DocTab, u: RulerUnit, axis: 'top' | 'left'): number {
  const d = tab.doc;
  if (u === 'px') return 1;
  if (u === 'percent') return (axis === 'top' ? d.width : d.height) / 100;
  return u === 'in' ? d.dpi || 72 : (d.dpi || 72) / 2.54;
}

function niceStep(minUnits: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(minUnits, 1e-9))));
  for (const m of [1, 2, 5, 10]) if (m * p >= minUnits) return m * p;
  return 10 * p;
}

function draw(c: HTMLCanvasElement, tab: DocTab, axis: 'top' | 'left'): void {
  const dpr = window.devicePixelRatio || 1;
  const len = axis === 'top' ? c.clientWidth : c.clientHeight;
  if (!len) return;
  if (c.width !== Math.round((axis === 'top' ? len : RULER) * dpr)) c.width = Math.round((axis === 'top' ? len : RULER) * dpr);
  if (c.height !== Math.round((axis === 'top' ? RULER : len) * dpr)) c.height = Math.round((axis === 'top' ? RULER : len) * dpr);
  const g = c.getContext('2d')!;
  const cs = getComputedStyle(c);
  const bg = cs.getPropertyValue('--panel').trim() || '#202024';
  const ink = cs.getPropertyValue('--muted').trim() || '#9b9ba6';
  const line = cs.getPropertyValue('--line-strong').trim() || '#44444c';
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = bg;
  g.fillRect(0, 0, c.width, c.height);
  // In a left ruler, draw along x after rotating so text reads bottom-to-top.
  if (axis === 'left') { g.translate(RULER, 0); g.rotate(Math.PI / 2); }
  const v = tab.view;
  const unit = viewAids.peek().unit;
  const ppu = pxPerUnit(tab, unit, axis);
  const o = originOf(tab);
  const origin = axis === 'top' ? o.x : o.y;
  const pan = axis === 'top' ? v.panX : v.panY;
  const screenPerUnit = ppu * v.zoom;
  const major = niceStep(56 / screenPerUnit);
  const minor = major / (String(major).startsWith('2') ? 4 : 5);
  const toScreen = (u: number) => (origin + u * ppu) * v.zoom + pan;
  const u0 = ((0 - pan) / v.zoom - origin) / ppu, u1 = ((len - pan) / v.zoom - origin) / ppu;
  g.strokeStyle = line;
  g.lineWidth = 1;
  g.beginPath();
  for (let u = Math.floor(u0 / minor) * minor; u <= u1; u += minor) {
    const s = Math.round(toScreen(u)) + 0.5;
    const isMajor = Math.abs(u / major - Math.round(u / major)) < 1e-6;
    const h = isMajor ? RULER : RULER * 0.3;
    // Left ruler is drawn rotated a quarter turn, so ticks hang from its outer edge.
    g.moveTo(s, axis === 'left' ? 0 : RULER - h); g.lineTo(s, axis === 'left' ? h : RULER);
  }
  g.stroke();
  g.fillStyle = ink;
  g.font = '12px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.textBaseline = 'top';
  const dec = major < 1 ? Math.min(3, Math.ceil(-Math.log10(major))) : 0;
  for (let u = Math.floor(u0 / major) * major; u <= u1; u += major) {
    const s = toScreen(u);
    const label = (Math.abs(u) < 1e-9 ? 0 : u).toFixed(dec);
    if (axis === 'left') { g.save(); g.translate(s + 3, RULER - 2); g.scale(1, 1); g.textBaseline = 'bottom'; g.fillText(label, 0, 0); g.restore(); }
    else g.fillText(label, s + 3, 2);
  }
  // Pointer position.
  const p = pointerDoc.peek();
  if (p) {
    const s = Math.round(((axis === 'top' ? p.x : p.y) + 0.5) * v.zoom + pan) + 0.5;
    g.strokeStyle = '#4c8dff';
    g.beginPath(); g.moveTo(s, 0); g.lineTo(s, RULER); g.stroke();
  }
  // Bottom (or inner) edge line.
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = line;
  if (axis === 'top') g.fillRect(0, RULER - 1, c.clientWidth, 1); else g.fillRect(RULER - 1, 0, 1, c.clientHeight);
}

/** Document point under a client position, through the canvas (viewport) rectangle. */
function docAt(tab: DocTab, clientX: number, clientY: number): { x: number; y: number; inside: boolean } {
  const el = canvasRef.current;
  const r = el?.getBoundingClientRect() ?? { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
  const x = clientX - r.left, y = clientY - r.top;
  return { x: (x - tab.view.panX) / tab.view.zoom, y: (y - tab.view.panY) / tab.view.zoom, inside: x >= 0 && y >= 0 && x <= r.width && y <= r.height };
}

const UNITS: Array<[RulerUnit, string]> = [['px', 'Pixels'], ['percent', 'Percent'], ['in', 'Inches'], ['cm', 'Centimetres']];

export function Rulers() {
  const tab = activeTab.value;
  const top = useRef<HTMLCanvasElement>(null);
  const left = useRef<HTMLCanvasElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<null | { axis: 'h' | 'v' | 'origin'; snap: Snapper | null; moved: boolean }>(null);
  // Redraw on view, document, pointer, unit, origin and theme changes.
  void viewVersion.value; void docVersion.value; void pointerDoc.value; void viewAids.value.unit; void rulerOrigin.value; void resolvedTheme.value;
  useEffect(() => {
    if (!tab) return;
    if (top.current) draw(top.current, tab, 'top');
    if (left.current) draw(left.current, tab, 'left');
  });
  useEffect(() => {
    const ro = new ResizeObserver(() => { const t = activeTab.peek(); if (t) { if (top.current) draw(top.current, t, 'top'); if (left.current) draw(left.current, t, 'left'); } });
    if (top.current) ro.observe(top.current);
    if (left.current) ro.observe(left.current);
    return () => ro.disconnect();
  }, []);
  if (!tab) return null;

  const down = (axis: 'h' | 'v' | 'origin') => (e: PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { axis, snap: axis === 'origin' ? null : beginSnap(tab, []), moved: false };
    e.preventDefault();
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    d.moved = true;
    const p = docAt(tab, e.clientX, e.clientY);
    if (d.axis === 'origin') { setOrigin(tab, p); return; }
    const pt = d.snap ? d.snap.point(p, e.altKey, { x: d.axis === 'v', y: d.axis === 'h' }) : p;
    guideDrag.value = { axis: d.axis, pos: Math.round(d.axis === 'v' ? pt.x : pt.y), id: null, remove: !p.inside };
  };
  const up = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    d.snap?.end();
    if (d.axis === 'origin') { if (!d.moved) setMenu({ x: e.clientX, y: e.clientY }); return; }
    const g = guideDrag.peek();
    guideDrag.value = null;
    if (g && d.moved && docAt(tab, e.clientX, e.clientY).inside) addGuide(tab, g.axis, g.pos);
  };
  const ctx = (e: MouseEvent) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); };
  const why = 'Drag onto the picture to add a guide. Right-click to change the unit';
  return (
    <div class="rulers" data-testid="rulers">
      <button
        type="button" class="ruler-corner" aria-label="Ruler zero point and units" data-testid="ruler-corner"
        onPointerDown={down('origin')} onPointerMove={move} onPointerUp={up} onDblClick={() => setOrigin(tab, null)} onContextMenu={ctx}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom }); } }}
        {...tip('Zero point and units', 'Drag onto the picture to measure from there; double-click to reset. Click for units', undefined, 'right')}
      />
      <canvas ref={top} class="ruler ruler-top" data-testid="ruler-top" onPointerDown={down('h')} onPointerMove={move} onPointerUp={up} onContextMenu={ctx} {...tip('Ruler', why, undefined, 'bottom')} />
      <canvas ref={left} class="ruler ruler-left" data-testid="ruler-left" onPointerDown={down('v')} onPointerMove={move} onPointerUp={up} onContextMenu={ctx} {...tip('Ruler', why, undefined, 'right')} />
      {menu && (
        <PopupMenu x={menu.x} y={menu.y} label="Ruler units" onClose={() => setMenu(null)}
          entries={[
            { kind: 'label', label: 'Units' },
            ...UNITS.map(([u, l]) => ({ label: l, checked: viewAids.peek().unit === u, run: () => setAids({ unit: u }), testid: `unit-${u}` })),
            { kind: 'sep' },
            { label: 'Reset zero point', run: () => setOrigin(tab, null) },
            { label: 'Hide rulers', run: () => setAids({ rulers: false }) },
          ]} />
      )}
    </div>
  );
}
