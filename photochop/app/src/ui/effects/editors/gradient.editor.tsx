// Gradient editor, registered as the 'gradient' picker (Gradient overlay, Stroke, glows, gradient
// fill layers) and shown inline for Gradient map. Click the bar to add a stop, drag stops to move
// them, drag one well off the bar or press Delete to remove it (two always stay). A focused stop
// moves with the arrow keys (1 percent, Shift 10). Colour, location and opacity of the selected
// stop, then type, angle, scale, reverse, dither and the preset gradients.
import { useRef, useState } from 'preact/hooks';
import { defaultGradients, gradientColourAt, gradientCss, type GradientDef, type GradientStop, type RGBA } from '@/engine';
import { cssOf } from '@/app/colour';
import { newMergeKey } from '@/app/effectOps';
import { toast } from '@/app/state';
import { openColour } from '../../ColourPopover';
import { Icon } from '../../icons';
import { NumberField, Select, Toggle } from '../../primitives/controls';
import { tip } from '../../primitives/Tooltip';
import { registerEditor, registerPicker, type EffectEditorProps, type GradientPickerProps } from './registry';
import './editors.css';

const TYPES: Array<[GradientDef['type'], string]> = [['linear', 'Linear'], ['radial', 'Radial'], ['angle', 'Angle'], ['reflected', 'Reflected'], ['diamond', 'Diamond']];
const MAX_STOPS = 64;
/** Pixels above or below the stop row a dragged stop must travel to be removed. */
const OFF = 40;

const css = (g: GradientDef) => { try { return gradientCss({ ...g, reverse: false }); } catch { return 'transparent'; } };
const pct = (v: number) => Math.round(v * 1000) / 10;

export function GradientEditor({ value, onChange, beginDrag, endDrag, onClose, label }: Omit<GradientPickerProps, 'tab' | 'onClose'> & { onClose?: () => void }) {
  const [sel, setSel] = useState(0);
  const [ghost, setGhost] = useState<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const live = useRef(value);
  live.current = value;
  const keyRef = useRef<string | null>(null);
  const stops = value.stops;
  const cur = Math.min(sel, stops.length - 1);
  const stop = stops[cur];

  /** Every change goes through here so `live` is current before the next key repeat arrives. */
  const change = (g: GradientDef, key?: string) => { live.current = g; onChange(g, key); };
  const withStops = (next: GradientStop[], key?: string) => change({ ...live.current, stops: next }, key);
  const setStop = (i: number, s: Partial<GradientStop>, key?: string) => withStops(live.current.stops.map((x, k) => (k === i ? { ...x, ...s } : x)), key);
  const tAt = (clientX: number) => { const r = bar.current!.getBoundingClientRect(); return Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width))); };

  const addAt = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (stops.length >= MAX_STOPS) { toast(`A gradient holds up to ${MAX_STOPS} stops`); return; }
    const t = tAt(e.clientX);
    const c = gradientColourAt({ ...value, reverse: false }, t).map((v) => Math.round(v)) as RGBA;
    withStops([...stops, { pos: Math.round(t * 1000) / 1000, color: c }]);
    setSel(stops.length);
  };

  const dragStop = (i: number, e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    el.focus();
    setSel(i);
    const key = beginDrag();
    const base = live.current.stops;
    const y0 = el.getBoundingClientRect().top + el.offsetHeight / 2;
    let off = false;
    const move = (ev: PointerEvent) => {
      if (base.length > 2 && Math.abs(ev.clientY - y0) > OFF) {
        if (!off) { off = true; setGhost(i); withStops(base.filter((_, k) => k !== i), key); }
        return;
      }
      if (off) { off = false; setGhost(null); }
      withStops(base.map((x, k) => (k === i ? { ...x, pos: Math.round(tAt(ev.clientX) * 1000) / 1000 } : x)), key);
    };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      if (off) { setGhost(null); setSel(0); }
      endDrag();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const remove = (i: number) => {
    const all = live.current.stops;
    if (all.length <= 2) { toast('A gradient needs at least two stops'); return; }
    withStops(all.filter((_, k) => k !== i));
    setSel(Math.max(0, i - 1));
  };

  const onKey = (i: number, e: KeyboardEvent) => {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); remove(i); return; }
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    keyRef.current ??= newMergeKey('grad-key');
    const p = Math.max(0, Math.min(1, live.current.stops[i].pos + d * (e.shiftKey ? 0.1 : 0.01)));
    setStop(i, { pos: Math.round(p * 1000) / 1000 }, keyRef.current);
  };

  const editColour = (el: HTMLElement) => openColour({
    which: 'custom', key: `grad:${label}:${cur}`, title: `Stop ${cur + 1} of ${label}`,
    get: () => live.current.stops[cur]?.color ?? null,
    set: (c, key) => { const a = live.current.stops[cur]?.color[3] ?? 255; setStop(cur, { color: [c[0], c[1], c[2], a] }, key); },
  }, el);

  return (
    <div class="ge" data-testid="gradient-editor">
      <div ref={bar} class="ge-bar checker" onPointerDown={addAt} data-testid="gradient-bar" {...tip('Gradient', 'Click the bar to add a colour stop there')}>
        <span style={{ background: css(value) }} />
      </div>
      <div class="ge-stops" role="group" aria-label="Colour stops">
        {stops.map((s, i) => (
          <button
            key={i} type="button" role="slider" class={`ge-stop${i === cur ? ' on' : ''}${ghost === i ? ' ghost' : ''}`} style={{ left: `${Math.max(0, Math.min(1, s.pos)) * 100}%` }}
            aria-label={`Stop ${i + 1}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct(s.pos)} aria-valuetext={`${pct(s.pos)}%`}
            data-testid="gradient-stop" data-pos={s.pos}
            onPointerDown={(e) => dragStop(i, e)} onFocus={() => setSel(i)} onBlur={() => { keyRef.current = null; }} onKeyDown={(e) => onKey(i, e)}
            {...tip('Colour stop', 'Drag to move it, drag it off the bar or press Delete to remove it. Arrow keys move it too')}
          >
            <span style={{ background: cssOf(s.color) }} />
          </button>
        ))}
      </div>
      {stop && (
        <div class="ge-grid">
          <span {...tip('Stop colour', 'Colour of the selected stop')}>Colour</span>
          <span class="inline">
            <button type="button" class="chip-colour" aria-label={`Colour of stop ${cur + 1}`} data-colour-chip data-testid="gradient-stop-colour" onClick={(e) => editColour(e.currentTarget as HTMLElement)}>
              <span style={{ background: cssOf(stop.color) }} />
            </button>
            <button type="button" class="ib sm ed-ib" aria-label="Delete stop" disabled={stops.length <= 2} data-testid="gradient-stop-delete" onClick={() => remove(cur)} {...tip('Delete stop', 'Removes the selected stop; a gradient keeps at least two')}>
              <Icon name="trash" size={16} />
            </button>
          </span>
          <span {...tip('Location', 'Where the stop sits along the gradient, 0 at the start')}>Location</span>
          <NumberField label="Stop location" value={pct(stop.pos)} min={0} max={100} step={1} decimals={1} unit="%" testid="gradient-stop-pos" onChange={(v) => setStop(cur, { pos: v / 100 })} />
          <span {...tip('Opacity', 'How solid the colour is at this stop; 0% lets the layer or picture show through')}>Opacity</span>
          <NumberField label="Stop opacity" value={Math.round((stop.color[3] / 255) * 100)} min={0} max={100} unit="%" testid="gradient-stop-opacity"
            onChange={(v) => setStop(cur, { color: [stop.color[0], stop.color[1], stop.color[2], Math.round((v / 100) * 255)] })} />
        </div>
      )}
      <div class="ge-grid">
        <span>Type</span>
        <Select<GradientDef['type']> label="Gradient type" value={value.type} options={TYPES} testid="gradient-type" why="Linear runs along a line; Radial spreads from the centre; Angle sweeps round it; Reflected mirrors a linear one; Diamond makes a square spread" onChange={(t) => change({ ...live.current, type: t })} />
        <span {...tip('Angle', 'Direction of a linear, reflected or angle gradient')}>Angle</span>
        <NumberField label="Gradient angle" value={value.angle} min={-180} max={180} unit="°" testid="gradient-angle" onChange={(v) => change({ ...live.current, angle: v })} />
        <span {...tip('Scale', 'How far the gradient stretches across the layer; above 100% its ends fall outside')}>Scale</span>
        <NumberField label="Gradient scale" value={Math.round(value.scale * 100)} min={10} max={150} unit="%" testid="gradient-scale" onChange={(v) => change({ ...live.current, scale: v / 100 })} />
        <span />
        <span class="inline">
          <Toggle label="Reverse" checked={value.reverse} testid="gradient-reverse" onChange={(v) => change({ ...live.current, reverse: v })} why="Swaps the two ends without moving the stops" />
          <Toggle label="Dither" checked={value.dither} onChange={(v) => change({ ...live.current, dither: v })} why="Adds a little noise so smooth gradients show no bands" />
        </span>
      </div>
      <div class="fx-pop-title">Presets</div>
      <div class="fx-swatches" role="listbox" aria-label="Gradient presets">
        {defaultGradients().map((g) => (
          <button key={g.name} type="button" role="option" aria-selected={false} class="fx-swatch checker" aria-label={g.name} data-testid="gradient-preset"
            onClick={() => { change({ ...live.current, stops: structuredClone(g.gradient.stops) }); setSel(0); }} {...tip(g.name, 'Uses these colours; type, angle and scale stay as they are')}>
            <span style={{ background: css(g.gradient) }} />
          </button>
        ))}
      </div>
      {onClose && <div class="ge-acts"><button type="button" class="btn small primary" data-testid="gradient-done" onClick={onClose}>Done</button></div>}
    </div>
  );
}

function GradientPicker(p: GradientPickerProps) {
  return <GradientEditor value={p.value} onChange={p.onChange} beginDrag={p.beginDrag} endDrag={p.endDrag} onClose={p.onClose} label={p.label} />;
}

const FALLBACK: GradientDef = { type: 'linear', angle: 90, scale: 1, reverse: false, dither: false, stops: [{ pos: 0, color: [0, 0, 0, 255] }, { pos: 1, color: [255, 255, 255, 255] }] };

/** Gradient map: the gradient is the whole effect, so its editor sits in the row. */
function GradientMapEditor({ effect, def, patch, beginDrag, endDrag }: EffectEditorProps) {
  const v = effect.params.gradient as GradientDef | undefined;
  const value = v && Array.isArray(v.stops) && v.stops.length ? v : FALLBACK;
  return (
    <div class="ed">
      <p class="ed-note">Dark tones take the colour at the left of the bar, bright tones the colour at the right.</p>
      <GradientEditor value={value} onChange={(g, k) => patch({ gradient: g }, k)} beginDrag={beginDrag} endDrag={endDrag} label={`Gradient of ${def.name}`} />
    </div>
  );
}

registerPicker('gradient', GradientPicker);
registerEditor('gradientMap', { component: GradientMapEditor });
