// Editors for the colour adjustments that work per range or per channel: Hue and saturation
// (range tabs over a hue strip), Colour balance (tone tabs, sliders with their two colours named),
// Black and white (six colour sliders with swatches), Channel mixer (one output at a time with its
// total) and Selective colour (pick a colour family, then its four inks).
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { EffectParamSpec } from '@/engine';
import { hueRangeWeight, RANGE_KEYS, RANGE_LABELS } from '@/engine/effects/adjust/colour';
import { BW_DEFAULTS } from '@/engine/effects/adjust/black-white';
import { SELECTIVE_TARGETS } from '@/engine/effects/adjust/selective-colour';
import { NumberField, Select } from '../../primitives/controls';
import { tip } from '../../primitives/Tooltip';
import { ParamSlider } from '../ParamControls';
import { registerEditor, type EffectEditorProps } from './registry';
import './editors.css';

/** A row of tab buttons that wraps on narrow screens (no horizontal scroll). */
function Tabs<T extends string>({ value, options, onChange, label, testid }: {
  value: T; options: Array<{ value: T; label: string; swatch?: string; why?: string }>; onChange(v: T): void; label: string; testid?: string;
}) {
  return (
    <div class="seg ed-tabs" role="tablist" aria-label={label} data-testid={testid}>
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={o.value === value} class={o.value === value ? 'on' : ''}
          data-value={o.value} onClick={() => onChange(o.value)} {...(o.why ? tip(o.label, o.why) : {})}>
          {o.swatch && <span class="ed-swatch" style={{ background: o.swatch }} aria-hidden="true" />}{o.label}
        </button>
      ))}
    </div>
  );
}

/** Slider row for one numeric param, labelled from its spec (or the given label) with its why. */
function NumRow({ p, k, label, lead, tail }: { p: EffectEditorProps; k: string; label?: ComponentChildren; lead?: string; tail?: string }) {
  const spec = p.def.params.find((s) => s.key === k) as EffectParamSpec;
  const v = typeof p.effect.params[k] === 'number' ? (p.effect.params[k] as number) : Number(spec.default);
  const min = spec.min ?? -100, max = spec.max ?? 100;
  const drag = { begin: p.beginDrag, end: p.endDrag };
  const name = typeof label === 'string' ? label : spec.label;
  if (lead || tail) {
    return (
      <div class="cb-row" data-param={k}>
        <span class="end" {...tip(name, spec.why, undefined, 'left')}>{lead}</span>
        <ParamSlider value={v} min={min} max={max} step={spec.step ?? 1} label={name} drag={drag} testid={`fx-param-${k}-slider`} onInput={(x, key) => p.patch({ [k]: x }, key)} />
        <span class="end r">{tail}</span>
        <NumberField label={`${name} value`} value={v} min={min} max={max} unit={spec.unit === '%' ? '%' : ''} testid={`fx-param-${k}`} onChange={(x) => p.patch({ [k]: x })} />
      </div>
    );
  }
  return (
    <div class="fx-param" data-param={k}>
      <span class="fx-param-label" {...tip(name, spec.why, undefined, 'left')}>{label ?? spec.label}</span>
      <span class="fx-param-ctl">
        <ParamSlider value={v} min={min} max={max} step={spec.step ?? 1} label={name} drag={drag} testid={`fx-param-${k}-slider`} onInput={(x, key) => p.patch({ [k]: x }, key)} />
        <NumberField label={`${name} value`} value={v} min={min} max={max} unit={spec.unit === '%' ? '%' : spec.kind === 'angle' ? '°' : ''} testid={`fx-param-${k}`} onChange={(x) => p.patch({ [k]: x })} />
      </span>
    </div>
  );
}

const num = (p: EffectEditorProps, k: string, d = 0) => (typeof p.effect.params[k] === 'number' ? (p.effect.params[k] as number) : d);
const hsl = (h: number, l = 50) => `hsl(${((h % 360) + 360) % 360}, 90%, ${l}%)`;

// ---- hue and saturation ----------------------------------------------------------------------

const HS_TABS = [
  { value: 'master', label: 'All', why: 'Shifts every colour together' },
  ...RANGE_KEYS.map((k, i) => ({ value: k as string, label: RANGE_LABELS[i], swatch: `hsl(${i * 60}, 70%, 55%)`, why: `Only the ${k}: the strip shows which hues this range reaches` })),
];

function HueSatEditor(p: EffectEditorProps) {
  const [range, setRange] = useState('master');
  const colourise = p.effect.params.colourise === true;
  const k = (f: string) => (range === 'master' ? f.toLowerCase() : range + f);
  const ri = RANGE_KEYS.indexOf(range as (typeof RANGE_KEYS)[number]);
  // Output hue at each input hue: the master shift plus every range's shift by its weight.
  const out: string[] = [], band: string[] = [];
  for (let h = 0; h <= 360; h += 10) {
    let d = num(p, 'hue');
    RANGE_KEYS.forEach((r, i) => { d += hueRangeWeight(h, i) * num(p, `${r}Hue`); });
    out.push(`${hsl(h + d)} ${(h / 360) * 100}%`);
    const w = ri < 0 ? 1 : hueRangeWeight(h, ri);
    band.push(`rgba(0, 0, 0, ${((1 - w) * 0.5).toFixed(2)}) ${(h / 360) * 100}%`);
  }
  const input = Array.from({ length: 13 }, (_, i) => `${hsl(i * 30)} ${(i / 12) * 100}%`).join(', ');
  return (
    <div class="ed hs-ed" data-testid="huesat-editor">
      {!colourise && <Tabs label="Colour range" value={range} options={HS_TABS} onChange={setRange} testid="huesat-range" />}
      {!colourise && (
        <div class="hs-strip" role="img" aria-label="Hue strip: the top half is the picture's hues, the bottom half what they become; dimmed hues are outside the chosen range" {...tip('Hue strip', 'Top: hues in the picture. Bottom: what they become. The bright part is the range these sliders reach')}>
          <div style={{ background: `linear-gradient(90deg, ${input})` }} />
          <div style={{ background: `linear-gradient(90deg, ${out.join(', ')})` }} />
          <span class="hs-band" style={{ left: 0, right: 0, background: `linear-gradient(90deg, ${band.join(', ')})`, boxShadow: 'none' }} />
        </div>
      )}
      {!colourise && ['Hue', 'Saturation', 'Lightness'].map((f) => <NumRow key={k(f)} p={p} k={k(f)} />)}
      <p.Generated only={['colourise', 'colouriseHue', 'colouriseSaturation', 'colouriseLightness']} />
      {colourise && <p class="ed-note">Colourise tints the whole picture one colour, so the range sliders are hidden until you turn it off.</p>}
    </div>
  );
}

// ---- colour balance ----------------------------------------------------------------------------

const TONES = [
  { value: 'shadows', label: 'Shadows', why: 'The darkest tones' },
  { value: 'midtones', label: 'Midtones', why: 'Everything between; most casts live here' },
  { value: 'highlights', label: 'Highlights', why: 'The brightest tones' },
];
const AXES: Array<[string, string, string]> = [['CyanRed', 'Cyan', 'Red'], ['MagentaGreen', 'Magenta', 'Green'], ['YellowBlue', 'Yellow', 'Blue']];

function ColourBalanceEditor(p: EffectEditorProps) {
  const [tone, setTone] = useState('midtones');
  return (
    <div class="ed cb-ed" data-testid="balance-editor">
      <Tabs label="Tones" value={tone} options={TONES} onChange={setTone} testid="balance-tone" />
      {AXES.map(([axis, lo, hi]) => <NumRow key={tone + axis} p={p} k={tone + axis} lead={lo} tail={hi} />)}
      <p.Generated only={['preserveLuminosity']} />
    </div>
  );
}

// ---- black and white ---------------------------------------------------------------------------

const BW: Array<[string, string, string]> = [['reds', 'Reds', '#e5484d'], ['yellows', 'Yellows', '#f0c93a'], ['greens', 'Greens', '#35c26f'], ['cyans', 'Cyans', '#3fd0d8'], ['blues', 'Blues', '#4c8dff'], ['magentas', 'Magentas', '#d64cd6']];

function BlackWhiteEditor(p: EffectEditorProps) {
  const dflt = () => p.patch(Object.fromEntries(BW.map(([k], i) => [k, BW_DEFAULTS[i]])));
  return (
    <div class="ed bw-ed" data-testid="bw-editor">
      {BW.map(([k, label, ink]) => <NumRow key={k} p={p} k={k} label={<><span class="ed-swatch" style={{ background: ink }} aria-hidden="true" />{label}</>} />)}
      <div class="ed-row">
        <button type="button" class="btn small" onClick={dflt} {...tip('Default mix', 'Back to the starting mix (reds 40, yellows 60, greens 40, cyans 60, blues 20, magentas 80), a good neutral conversion')}>Default mix</button>
      </div>
      <p.Generated only={['tint', 'tintColour', 'tintStrength']} />
    </div>
  );
}

// ---- channel mixer -----------------------------------------------------------------------------

const OUTPUTS: Array<[string, string]> = [['red', 'Red'], ['green', 'Green'], ['blue', 'Blue']];

function ChannelMixerEditor(p: EffectEditorProps) {
  const [outCh, setOut] = useState('red');
  const mono = p.effect.params.monochrome === true;
  const row = mono ? 'grey' : outCh;
  const srcDefault = (src: string) => Number(p.def.params.find((s) => s.key === row + src)?.default ?? 0);
  const total = ['Red', 'Green', 'Blue'].reduce((s, src) => s + num(p, row + src, srcDefault(src)), 0);
  return (
    <div class="ed mix-ed" data-testid="mixer-editor">
      <p.Generated only={['monochrome']} />
      {!mono && (
        <div class="fx-param">
          <span class="fx-param-label" {...tip('Output channel', 'The channel you are rebuilding; the sliders below say how much of each input feeds it', undefined, 'left')}>Output</span>
          <span class="fx-param-ctl"><Select<string> label="Output channel" value={outCh} options={OUTPUTS} onChange={setOut} testid="mixer-output" /></span>
        </div>
      )}
      {['Red', 'Green', 'Blue', 'Constant'].map((src) => <NumRow key={row + src} p={p} k={row + src} />)}
      <p class={`ed-total${total > 100 ? ' warn' : ''}`} data-testid="mixer-total" {...tip('Total', 'Red, green and blue added up. Near 100% keeps the brightness the same; above it highlights can clip')}>
        Total {total > 0 ? '+' : ''}{total}%{total > 100 ? ', highlights may clip' : ''}
      </p>
    </div>
  );
}

// ---- selective colour --------------------------------------------------------------------------

const TARGET_INK: Record<string, string> = {
  reds: '#e5484d', yellows: '#f0c93a', greens: '#35c26f', cyans: '#3fd0d8', blues: '#4c8dff', magentas: '#d64cd6', whites: '#ffffff', neutrals: '#808080', blacks: '#000000',
};

function SelectiveColourEditor(p: EffectEditorProps) {
  const [target, setTarget] = useState<string>('reds');
  const opts = SELECTIVE_TARGETS.map((t): [string, string] => [t, t[0].toUpperCase() + t.slice(1)]);
  return (
    <div class="ed sc-ed" data-testid="selective-editor">
      <div class="fx-param">
        <span class="fx-param-label" {...tip('Colours', 'The colour family to adjust; the four inks below change only that family', undefined, 'left')}>
          <span class="ed-swatch" style={{ background: TARGET_INK[target] }} aria-hidden="true" />Colours
        </span>
        <span class="fx-param-ctl"><Select<string> label="Colours" value={target} options={opts} onChange={setTarget} testid="selective-target" /></span>
      </div>
      {['Cyan', 'Magenta', 'Yellow', 'Black'].map((ink) => <NumRow key={target + ink} p={p} k={target + ink} />)}
      <p.Generated only={['method']} />
    </div>
  );
}

registerEditor('hueSat', { component: HueSatEditor });
registerEditor('colourBalance', { component: ColourBalanceEditor });
registerEditor('blackWhite', { component: BlackWhiteEditor });
registerEditor('channelMixer', { component: ChannelMixerEditor });
registerEditor('selectiveColour', { component: SelectiveColourEditor });
