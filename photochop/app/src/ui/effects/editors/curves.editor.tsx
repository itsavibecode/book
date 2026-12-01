// Curves editor: a 256 x 256 graph per channel with the input histogram underneath. Click the
// graph to add a point (up to 16), drag points, drag one off the graph or press Delete to remove
// it. Points are focusable: arrows nudge (Shift x10), Tab moves between them. Numeric input and
// output for the selected point, preset shapes, and an eyedropper that adds a point at the value
// of a pixel clicked on the canvas.
import { useRef, useState } from 'preact/hooks';
import type { Point } from '@/engine';
import { CURVE_MAX_POINTS, CURVE_PRESETS, cleanPoints, monotoneSpline } from '@/engine/effects/adjust/curves';
import { newMergeKey } from '@/app/effectOps';
import { toast } from '@/app/state';
import { Icon } from '../../icons';
import { NumberField, Select } from '../../primitives/controls';
import { tip } from '../../primitives/Tooltip';
import { registerEditor, type EffectEditorProps } from './registry';
import {
  armEyedropper, armedId, ChannelTabs, channelValue, histChannel, histPath, inputImage, liveParams, pixelAt,
  useDisarmOnUnmount, useInputHistogram, type Channel4,
} from './shared';
import './editors.css';

const INK: Record<Channel4, string> = { master: 'var(--fg)', red: '#e5484d', green: '#35c26f', blue: '#4c8dff' };
/** How far outside the graph (in graph units) a dragged point must go to be removed. */
const OFF = 28;

const clampI = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));

/** Moves point i to (x, y), keeping it strictly between its neighbours. */
function moved(pts: Point[], i: number, x: number, y: number): Point[] {
  const lo = i > 0 ? pts[i - 1].x + 1 : 0;
  const hi = i < pts.length - 1 ? pts[i + 1].x - 1 : 255;
  const out = pts.map((p) => ({ ...p }));
  out[i] = { x: clampI(x, lo, hi), y: clampI(y, 0, 255) };
  return out;
}

function CurvesEditor({ tab, nodeId, effect, patch, beginDrag, endDrag }: EffectEditorProps) {
  const [ch, setCh] = useState<Channel4>('master');
  const [sel, setSel] = useState(-1);
  const [ghost, setGhost] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ key: string; i: number; base: Point[]; off: boolean } | null>(null);
  const keyKey = useRef<string | null>(null);
  const hist = useInputHistogram(tab, nodeId);
  useDisarmOnUnmount('curves');
  const pts = cleanPoints(effect.params[ch]);
  const f = monotoneSpline(pts);
  const cur = sel >= 0 && sel < pts.length ? sel : -1;
  const write = (next: Point[], key?: string) => patch({ [ch]: next }, key);
  // The effect object in props may be stale by the time a key repeats or the canvas is clicked.
  const effectParams = () => liveParams(tab, nodeId, effect.id) ?? effect.params;

  const toGraph = (e: PointerEvent): { x: number; y: number; outside: number } => {
    const r = svg.current!.getBoundingClientRect();
    // The viewBox is the 256 graph plus a 6 unit margin each side (room for the end points).
    const gx = ((e.clientX - r.left) / r.width) * 268 - 6, gy = ((e.clientY - r.top) / r.height) * 268 - 6;
    const outside = Math.max(-gx, gx - 256, -gy, gy - 256, 0);
    return { x: gx, y: 255 - gy, outside };
  };

  const startDrag = (e: PointerEvent, i: number, base: Point[]) => {
    e.preventDefault();
    svg.current!.setPointerCapture(e.pointerId);
    drag.current = { key: beginDrag(), i, base, off: false };
    setSel(i);
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || drag.current) return;
    const hit = (e.target as Element).closest<SVGElement>('[data-point]');
    if (hit) { startDrag(e, Number(hit.dataset.point), pts); return; }
    const g = toGraph(e);
    if (pts.length >= CURVE_MAX_POINTS) { toast(`A curve holds up to ${CURVE_MAX_POINTS} points per channel`); return; }
    const x = clampI(g.x, 0, 255);
    if (pts.some((p) => p.x === x)) return;
    const next = cleanPoints([...pts, { x, y: clampI(g.y, 0, 255) }]);
    const i = next.findIndex((p) => p.x === x);
    startDrag(e, i, next);
    write(next, drag.current!.key);
  };

  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const g = toGraph(e);
    const removable = d.base.length > 2;
    if (removable && g.outside > OFF) {
      if (!d.off) { d.off = true; setGhost(d.i); write(d.base.filter((_, k) => k !== d.i), d.key); }
      return;
    }
    if (d.off) { d.off = false; setGhost(null); }
    const next = moved(d.base, d.i, g.x, g.y);
    d.base = next;
    write(next, d.key);
  };

  const onUp = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (d.off) { setSel(-1); setGhost(null); }
    endDrag();
  };

  /** The channel's points as the document holds them now (key repeats outrun re-renders). */
  const nowPts = () => cleanPoints(effectParams()[ch]);

  const nudge = (i: number, dx: number, dy: number) => {
    keyKey.current ??= newMergeKey('curves-key');
    const all = nowPts();
    const p = all[i];
    if (!p) return;
    write(moved(all, i, p.x + dx, p.y + dy), keyKey.current);
  };

  const remove = (i: number) => {
    const all = nowPts();
    if (all.length <= 2) { toast('A curve needs at least two points'); return; }
    write(all.filter((_, k) => k !== i));
    setSel(Math.min(i, all.length - 2));
  };

  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowLeft') nudge(i, -step, 0);
    else if (e.key === 'ArrowRight') nudge(i, step, 0);
    else if (e.key === 'ArrowUp') nudge(i, 0, step);
    else if (e.key === 'ArrowDown') nudge(i, 0, -step);
    else if (e.key === 'Delete' || e.key === 'Backspace') remove(i);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const pick = () => {
    const id = 'curves-pick';
    armEyedropper(id, (at) => {
      const n = tab.doc.getNode(nodeId);
      const c = n ? pixelAt(inputImage(tab, n), at) : null;
      if (!c) { toast('No pixels there on this layer'); return; }
      const all = nowPts();
      const x = channelValue(c, ch);
      const at2 = all.findIndex((p) => p.x === x);
      if (at2 >= 0) { setSel(at2); return; }
      if (all.length >= CURVE_MAX_POINTS) { toast(`A curve holds up to ${CURVE_MAX_POINTS} points per channel`); return; }
      const y = clampI(monotoneSpline(all)(x), 0, 255);
      const next = cleanPoints([...all, { x, y }]);
      write(next);
      setSel(next.findIndex((p) => p.x === x));
    }, 'Click the picture to add a point at that pixel. Escape cancels');
  };

  let line = '';
  for (let x = 0; x <= 255; x += 3) line += `${x ? 'L' : 'M'}${x} ${(255 - f(x)).toFixed(1)}`;
  line += `L255 ${(255 - f(255)).toFixed(1)}`;
  const presetOptions: Array<[string, string]> = [['', 'Preset shape...'], ...CURVE_PRESETS.map((p): [string, string] => [p.name, p.name])];

  return (
    <div class="ed curves-ed" data-testid="curves-editor">
      <div class="ed-bar">
        <ChannelTabs value={ch} onChange={(c) => { setCh(c); setSel(-1); }} testid="curves-channel" />
      </div>
      <div class="ed-graph-wrap">
        <svg
          ref={svg} class="ed-graph" viewBox="-6 -6 268 268" role="group" aria-label={`Curve, ${ch === 'master' ? 'RGB' : ch} channel. Click to add a point`}
          data-testid="curves-graph" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        >
          <rect x="0" y="0" width="256" height="256" class="ed-graph-bg" />
          <path d={histPath(hist, histChannel(ch), 256)} class="ed-hist" />
          {[64, 128, 192].map((v) => <path key={v} d={`M${v} 0V256M0 ${v}H256`} class="ed-grid" />)}
          <path d="M0 256L256 0" class="ed-diag" />
          <path d={line} class="ed-curve" style={{ stroke: INK[ch] }} />
          {pts.map((p, i) => (
            <g
              key={`${i}-${pts.length}`} data-point={i} tabIndex={0} role="slider" class={`ed-pt${i === cur ? ' on' : ''}${ghost === i ? ' ghost' : ''}`}
              aria-label={`Point ${i + 1} of ${pts.length}`} aria-valuetext={`input ${p.x}, output ${p.y}`} aria-valuenow={p.y} aria-valuemin={0} aria-valuemax={255}
              data-testid="curves-point" data-x={p.x} data-y={p.y}
              onFocus={() => setSel(i)} onBlur={() => { keyKey.current = null; }} onKeyDown={(e) => onKey(e as unknown as KeyboardEvent, i)}
            >
              <circle cx={p.x} cy={255 - p.y} r="16" class="ed-pt-hit" />
              <circle cx={p.x} cy={255 - p.y} r={i === cur ? 5.5 : 4.5} class="ed-pt-dot" />
            </g>
          ))}
        </svg>
      </div>
      <div class="ed-row">
        <span class="ed-lbl" {...tip('Input', 'The tone of the picture this point changes, 0 (black) to 255 (white)')}>Input</span>
        <NumberField label="Point input" value={cur >= 0 ? pts[cur].x : 0} min={0} max={255} testid="curves-input"
          onChange={(v) => { if (cur >= 0) write(moved(pts, cur, v, pts[cur].y)); }} />
        <span class="ed-lbl" {...tip('Output', 'What that tone becomes. Above the input brightens, below darkens')}>Output</span>
        <NumberField label="Point output" value={cur >= 0 ? pts[cur].y : 0} min={0} max={255} testid="curves-output"
          onChange={(v) => { if (cur >= 0) write(moved(pts, cur, pts[cur].x, v)); }} />
        <button type="button" class="ib sm ed-ib" aria-label="Delete point" disabled={cur < 0 || pts.length <= 2} data-testid="curves-delete"
          onClick={() => cur >= 0 && remove(cur)} {...tip('Delete point', 'Removes the selected point. Delete does the same, or drag the point off the graph')}>
          <Icon name="trash" size={16} />
        </button>
      </div>
      <div class="ed-row">
        <Select<string> label="Preset shape" value="" options={presetOptions} testid="curves-preset" why="Replaces this channel's curve with a ready-made shape you can then adjust"
          onChange={(name) => { const p = CURVE_PRESETS.find((x) => x.name === name); if (p) { write(p.points.map((q) => ({ ...q }))); setSel(-1); } }} />
        <button
          type="button" class={`ib sm ed-ib${armedId() === 'curves-pick' ? ' on' : ''}`} aria-label="Pick a point from the picture" aria-pressed={armedId() === 'curves-pick'} data-testid="curves-eyedropper"
          onClick={pick} {...tip('Pick from the picture', 'Click a pixel on the canvas to add a point at its tone in this channel, then drag the point to change just that tone')}
        >
          <Icon name="eyedropper" size={16} />
        </button>
      </div>
    </div>
  );
}

registerEditor('curves', { component: CurvesEditor, placement: 'replace' });
