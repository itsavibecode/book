// Levels editor: the input histogram with three input handles (black, grey, white) and an output
// ramp with two handles, per channel. Handles drag by pointer or touch and nudge with the arrow
// keys (Shift x10). Black, grey and white eyedroppers set the points from a pixel on the canvas;
// Auto stretches each channel from the histogram (0.1 percent clipped each end).
import { useRef, useState } from 'preact/hooks';
import type { EffectValue, RGBA } from '@/engine';
import { autoFromHistogram } from '@/engine/effects/analysis';
import { LEVELS_FIELDS, levelsKey, levelsMap, type LevelsField } from '@/engine/effects/adjust/levels';
import { newMergeKey } from '@/app/effectOps';
import { toast } from '@/app/state';
import { Icon } from '../../icons';
import { NumberField } from '../../primitives/controls';
import { tip } from '../../primitives/Tooltip';
import { registerEditor, type EffectEditorProps } from './registry';
import {
  armEyedropper, armedId, ChannelTabs, histChannel, histPath, inputImage, liveParams, pixelAt, useDisarmOnUnmount, useInputHistogram,
  type Channel4,
} from './shared';
import './editors.css';

const DEF: Record<LevelsField, number> = { inBlack: 0, gamma: 1, inWhite: 255, outBlack: 0, outWhite: 255 };
const PREFIX: Record<Channel4, '' | 'red' | 'green' | 'blue'> = { master: '', red: 'red', green: 'green', blue: 'blue' };
const RGB = ['red', 'green', 'blue'] as const;

type Handle = 'inBlack' | 'grey' | 'inWhite' | 'outBlack' | 'outWhite';

const round2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Where the grey handle sits for a gamma: the input that comes out as middle grey. */
const greyPos = (b: number, w: number, g: number) => b + (w - b) * 0.5 ** g;
/** The gamma that puts middle grey at input v. */
const gammaAt = (b: number, w: number, v: number) => clamp(round2(Math.log(clamp((v - b) / Math.max(1, w - b), 0.001, 0.999)) / Math.log(0.5)), 0.1, 9.99);

function LevelsEditor({ tab, nodeId, effect, patch, beginDrag, endDrag }: EffectEditorProps) {
  const [ch, setCh] = useState<Channel4>('master');
  const hist = useInputHistogram(tab, nodeId);
  const keyRef = useRef<string | null>(null);
  useDisarmOnUnmount('levels');
  const pre = PREFIX[ch];
  const val = (f: LevelsField, c: '' | 'red' | 'green' | 'blue' = pre) => {
    // From the document, not the props: drags and key repeats can outrun re-renders.
    const v = (liveParams(tab, nodeId, effect.id) ?? effect.params)[levelsKey(c, f)];
    return typeof v === 'number' && Number.isFinite(v) ? v : DEF[f];
  };
  const b = val('inBlack'), g = val('gamma'), w = val('inWhite'), ob = val('outBlack'), ow = val('outWhite');
  const set = (f: LevelsField, v: number, key?: string) => patch({ [levelsKey(pre, f)]: v }, key);

  /** New params for a handle moved to input or output value v. */
  const moveTo = (h: Handle, v: number, key?: string) => {
    const x = Math.round(clamp(v, 0, 255));
    if (h === 'inBlack') set('inBlack', Math.min(x, val('inWhite') - 2), key);
    else if (h === 'inWhite') set('inWhite', Math.max(x, val('inBlack') + 2), key);
    else if (h === 'grey') set('gamma', gammaAt(val('inBlack'), val('inWhite'), v), key);
    else set(h, x, key);
  };

  const startDrag = (h: Handle, e: PointerEvent) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    const track = el.parentElement!;
    el.setPointerCapture(e.pointerId);
    el.focus();
    const key = beginDrag();
    const at = (ev: PointerEvent) => { const r = track.getBoundingClientRect(); return ((ev.clientX - r.left) / Math.max(1, r.width)) * 255; };
    const move = (ev: PointerEvent) => moveTo(h, at(ev), key);
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); endDrag(); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    e.preventDefault();
  };

  const onKey = (h: Handle, e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    keyRef.current ??= newMergeKey('levels-key');
    const step = d * (e.shiftKey ? 10 : 1);
    const cur = h === 'grey' ? greyPos(val('inBlack'), val('inWhite'), val('gamma')) : val(h);
    moveTo(h, cur + step, keyRef.current);
  };

  const handle = (h: Handle, pos: number, cls: string, label: string, why: string, text: string) => (
    <button
      type="button" class={`lv-h ${cls}`} style={{ left: `${(clamp(pos, 0, 255) / 255) * 100}%` }} role="slider"
      aria-label={label} aria-valuemin={0} aria-valuemax={255} aria-valuenow={Math.round(pos)} aria-valuetext={text} data-testid={`levels-${h}`}
      onPointerDown={(e) => startDrag(h, e)} onKeyDown={(e) => onKey(h, e)} onBlur={() => { keyRef.current = null; }} {...tip(label, why)}
    />
  );

  /** Reads the input pixel under a canvas click, or tells the user there is none. */
  const sampleThen = (id: string, hint: string, use: (c: RGBA) => Record<string, EffectValue>) => {
    armEyedropper(id, (at) => {
      const n = tab.doc.getNode(nodeId);
      const c = n ? pixelAt(inputImage(tab, n), at) : null;
      if (!c) { toast('No pixels there on this layer'); return; }
      patch(use(c));
    }, hint);
  };
  const pickBlack = () => sampleThen('levels-black', 'Click the darkest part that should be black. Escape cancels', (c) => Object.fromEntries(RGB.map((k, i) => [levelsKey(k, 'inBlack'), Math.min(c[i], val('inWhite', k) - 2)])));
  const pickWhite = () => sampleThen('levels-white', 'Click the brightest part that should be white. Escape cancels', (c) => Object.fromEntries(RGB.map((k, i) => [levelsKey(k, 'inWhite'), Math.max(c[i], val('inBlack', k) + 2)])));
  const pickGrey = () => sampleThen('levels-grey', 'Click something that should be neutral grey. Escape cancels', (c) => {
    // Each channel after the composite curve, then the gamma that brings all three to their mean.
    const t = RGB.map((k, i) => {
      const m = levelsMap(c[i] / 255, val('inBlack', ''), val('gamma', ''), val('inWhite', ''), val('outBlack', ''), val('outWhite', '')) * 255;
      return clamp((m - val('inBlack', k)) / Math.max(1, val('inWhite', k) - val('inBlack', k)), 0.002, 0.998);
    });
    const target = (t[0] + t[1] + t[2]) / 3;
    return Object.fromEntries(RGB.map((k, i) => [levelsKey(k, 'gamma'), clamp(round2(Math.log(t[i]) / Math.log(target)), 0.1, 9.99)]));
  });

  const auto = () => {
    const a = hist ? autoFromHistogram(hist, 'levels')[0] : undefined;
    if (!hist) { toast('Still counting the picture; try again in a moment'); return; }
    if (!a) { toast('This picture already uses the full range; nothing to stretch'); return; }
    const next: Record<string, EffectValue> = {};
    for (const c of ['', ...RGB] as const) for (const f of LEVELS_FIELDS) next[levelsKey(c, f)] = DEF[f];
    patch({ ...next, ...a.params });
  };

  const armed = armedId();
  const dropper = (id: string, run: () => void, label: string, why: string, ink: string) => (
    <button type="button" class={`ib sm ed-ib${armed === id ? ' on' : ''}`} aria-label={label} aria-pressed={armed === id} data-testid={id.replace('levels-', 'levels-pick-')} onClick={run} {...tip(label, why)}>
      <Icon name="eyedropper" size={16} /><span class="ed-swatch" style={{ background: ink }} aria-hidden="true" />
    </button>
  );
  const nf = (f: LevelsField, label: string, dec = 0) => (
    <NumberField label={label} value={val(f)} min={f === 'gamma' ? 0.1 : 0} max={f === 'gamma' ? 9.99 : 255} step={f === 'gamma' ? 0.01 : 1} decimals={dec}
      testid={`fx-param-${levelsKey(pre, f)}`} onChange={(v) => (f === 'gamma' ? set('gamma', v) : moveTo(f, v))} />
  );

  return (
    <div class="ed levels-ed" data-testid="levels-editor">
      <div class="ed-bar"><ChannelTabs value={ch} onChange={setCh} testid="levels-channel" /></div>
      <div class="lv-plot">
        <svg class="lv-hist" viewBox="0 0 256 96" preserveAspectRatio="none" role="img" aria-label={hist ? 'Histogram of the picture this levels effect works on' : 'Counting the picture'}>
          <path d={histPath(hist, histChannel(ch), 96)} class="ed-hist" />
        </svg>
        <div class="lv-track" aria-label="Input levels">
          {handle('inBlack', b, 'black', 'Input black', 'Drag right until the darkest real detail touches black: deepens shadows and removes haze', `${Math.round(b)}`)}
          {handle('grey', greyPos(b, w, g), 'grey', 'Midtones', 'Drag left to brighten the midtones, right to darken them, without moving black or white', `gamma ${g.toFixed(2)}`)}
          {handle('inWhite', w, 'white', 'Input white', 'Drag left until the brightest real detail touches white: brightens a dull picture', `${Math.round(w)}`)}
        </div>
        <div class="lv-ramp" aria-hidden="true" />
        <div class="lv-track" aria-label="Output levels">
          {handle('outBlack', ob, 'black', 'Output black', 'Drag right to fade the shadows to grey, for a matte look', `${Math.round(ob)}`)}
          {handle('outWhite', ow, 'white', 'Output white', 'Drag left to dim the brightest values, for a softer look', `${Math.round(ow)}`)}
        </div>
      </div>
      <div class="lv-nums">
        <span class="ed-lbl">Input</span>{nf('inBlack', 'Input black')}{nf('gamma', 'Gamma', 2)}{nf('inWhite', 'Input white')}
        <span class="ed-lbl">Output</span>{nf('outBlack', 'Output black')}<span />{nf('outWhite', 'Output white')}
      </div>
      <div class="ed-row">
        {dropper('levels-black', pickBlack, 'Set black point', 'Click a pixel that should be pure black; each channel is set from it, which also removes a colour cast in the shadows', '#000')}
        {dropper('levels-grey', pickGrey, 'Set grey point', 'Click something that should be neutral grey (a road, a shadow on white paper) to remove a colour cast', '#808080')}
        {dropper('levels-white', pickWhite, 'Set white point', 'Click a pixel that should be pure white; each channel is set from it', '#fff')}
        <button type="button" class="btn small" data-testid="levels-auto" onClick={auto} {...tip('Auto', 'Stretches each channel so its darkest and lightest real values reach black and white (0.1% clipped)')}>Auto</button>
      </div>
    </div>
  );
}

registerEditor('levels', { component: LevelsEditor, placement: 'replace' });
