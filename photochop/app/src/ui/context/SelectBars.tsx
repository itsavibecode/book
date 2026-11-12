// Context bars for the selection tools (marquees, lassos, wand, quick selection) and for a
// running Transform selection. Secondary options sit in a More chip so the bar fits at 1280 px
// with the right panel open.
import { setTransformFields, applyTransformSelection, cancelTransformSelection, transformSel } from '@/app/transformSelection';
import { toolId, toolOptions } from '@/app/state';
import { closeLasso, lassoPoints, undoLassoPoint } from '@/tools/lasso';
import type { MarqueeStyle, SelectMode, ToolOptions } from '@/tools/options';
import { Button, NumberField, Segmented, Select, SliderField, Toggle } from '../primitives/controls';
import { tip } from '../primitives/Tooltip';
import { MoreChip } from '../MoreChip';

function setOpt<K extends keyof ToolOptions>(k: K, patch: Partial<ToolOptions[K]>): void {
  const o = toolOptions.peek();
  toolOptions.value = { ...o, [k]: { ...o[k], ...patch } };
}

const Sep = () => <span class="vsep" aria-hidden="true" />;

function ModeSeg() {
  const o = toolOptions.value.select;
  return (
    <Segmented<SelectMode>
      label="Selection mode" value={o.mode} onChange={(v) => setOpt('select', { mode: v })}
      options={[
        { value: 'replace', label: 'New', why: 'Each drag starts a new selection' },
        { value: 'add', label: 'Add', why: 'Adds to the selection. Shift as you start does this once' },
        { value: 'subtract', label: 'Subtract', why: 'Removes from the selection. Alt as you start does this once' },
        { value: 'intersect', label: 'Intersect', why: 'Keeps only the overlap. Shift+Alt as you start does this once' },
      ]}
    />
  );
}

function Feather() {
  const o = toolOptions.value.select;
  return (
    <span class="ctl">
      <span class="ctl-label" {...tip('Feather', 'Softens the edge of the next selection you make, so edits fade out instead of stopping sharply')}>Feather</span>
      <NumberField value={o.feather} min={0} max={250} decimals={1} step={0.5} unit="px" onChange={(v) => setOpt('select', { feather: v })} label="Feather" testid="sel-feather" />
    </span>
  );
}

function AntiAlias() {
  const o = toolOptions.value.select;
  return <Toggle label="Anti-alias" checked={o.antialias} onChange={(v) => setOpt('select', { antialias: v })} why="Smooths curved and diagonal edges by partly selecting the pixels along them. Off gives hard pixel steps" testid="sel-antialias" />;
}

export function MarqueeBar() {
  const id = toolId.value;
  const o = toolOptions.value.select;
  const line = id === 'selectRow' || id === 'selectColumn';
  return (
    <>
      <ModeSeg />
      {!line && <Feather />}
      {id === 'selectEllipse' && <AntiAlias />}
      {!line && (
        <>
          <Sep />
          <span class="ctl-label">Style</span>
          <Select<MarqueeStyle> label="Style" value={o.style} width={120} onChange={(v) => setOpt('select', { style: v })} testid="sel-style"
            why="Fixed ratio keeps a shape such as 16:9 while you drag; fixed size places a box of exact pixels with one click"
            options={[['normal', 'Normal'], ['ratio', 'Fixed ratio'], ['size', 'Fixed size']]} />
          {o.style !== 'normal' && (
            <>
              <NumberField value={o.fixedW} min={1} max={o.style === 'size' ? 30000 : 1000} decimals={o.style === 'ratio' ? 2 : 0} unit={o.style === 'size' ? 'px' : ''} onChange={(v) => setOpt('select', { fixedW: v })} label="Width" testid="sel-fixed-w" />
              <span class="ctl-label" aria-hidden="true">x</span>
              <NumberField value={o.fixedH} min={1} max={o.style === 'size' ? 30000 : 1000} decimals={o.style === 'ratio' ? 2 : 0} unit={o.style === 'size' ? 'px' : ''} onChange={(v) => setOpt('select', { fixedH: v })} label="Height" testid="sel-fixed-h" />
            </>
          )}
        </>
      )}
      <Sep />
      <span class="hint">{line ? 'Click to select one pixel line' : 'After you start dragging: Shift for a square, Alt from the centre, Space to move'}</span>
    </>
  );
}

function CloseChips({ id }: { id: 'lassoPoly' | 'lassoMagnetic' }) {
  const n = lassoPoints.value;
  if (!n) return <span class="hint">{id === 'lassoPoly' ? 'Click corners; Enter or a click on the start closes' : 'Click to start, then follow the edge; Enter closes'}</span>;
  return (
    <>
      <Button variant="small" onClick={() => undoLassoPoint(id)} data-testid="lasso-undo" {...tip('Undo point', 'Removes the last corner', 'Backspace')}>Undo point</Button>
      <Button variant="small" onClick={() => closeLasso(id)} disabled={n < 3} data-testid="lasso-close" {...tip('Close', 'Joins the last corner to the first and makes the selection', 'Enter')}>Close</Button>
    </>
  );
}

export function LassoBar() {
  const id = toolId.value;
  const l = toolOptions.value.lasso;
  return (
    <>
      <ModeSeg />
      <Feather />
      <AntiAlias />
      {id === 'lassoMagnetic' && (
        <MoreChip why="How the magnetic lasso finds and follows edges" testid="lasso-more" label="Edge">
          <div class="more-grid">
            <SliderField label="Width" value={l.width} min={1} max={256} unit="px" sliderWidth={96} onChange={(v) => setOpt('lasso', { width: v })} why="How far from the pointer the lasso looks for an edge" testid="lasso-width" />
            <SliderField label="Contrast" value={l.contrast} min={1} max={100} unit="%" sliderWidth={96} onChange={(v) => setOpt('lasso', { contrast: v })} why="How strong an edge must be to snap to. Raise it on busy pictures" testid="lasso-contrast" />
            <SliderField label="Frequency" value={l.frequency} min={0} max={100} sliderWidth={96} onChange={(v) => setOpt('lasso', { frequency: v })} why="How often anchor points are fixed automatically as you move" testid="lasso-frequency" />
          </div>
        </MoreChip>
      )}
      <Sep />
      {id === 'lassoFree' ? <span class="hint">Drag around the area; letting go closes it</span> : <CloseChips id={id as 'lassoPoly' | 'lassoMagnetic'} />}
    </>
  );
}

export function WandBar() {
  const w = toolOptions.value.wand;
  return (
    <>
      <ModeSeg />
      <SliderField label="Tolerance" value={w.tolerance} min={0} max={255} sliderWidth={72} onChange={(v) => setOpt('wand', { tolerance: v })} why="How different a colour can be from the one you click and still be selected. 0 picks the exact colour only" testid="wand-tolerance" />
      <Toggle label="Contiguous" checked={w.contiguous} onChange={(v) => setOpt('wand', { contiguous: v })} why="On: only the connected area you click. Off: every matching pixel in the picture" testid="wand-contiguous" />
      <MoreChip why="Anti-alias and which layers the wand looks at" testid="wand-more">
        <div class="more-grid">
          <AntiAlias />
          <Toggle label="Sample all layers" checked={w.sampleAll} onChange={(v) => setOpt('wand', { sampleAll: v })} why="On: matches the colours you see. Off: looks only at the active layer" testid="wand-sample-all" />
        </div>
      </MoreChip>
    </>
  );
}

export function QuickSelectBar() {
  const q = toolOptions.value.quick;
  return (
    <>
      <SliderField label="Size" value={q.size} min={1} max={500} unit="px" sliderWidth={80} onChange={(v) => setOpt('quick', { size: v })} why="Brush diameter. Press [ and ] to change it while you work" testid="quick-size" />
      <Toggle label="Sample all layers" checked={q.sampleAll} onChange={(v) => setOpt('quick', { sampleAll: v })} why="On: finds edges in what you see. Off: looks only at the active layer" testid="quick-sample-all" />
      <Toggle label="Auto-enhance" checked={q.autoEnhance} onChange={(v) => setOpt('quick', { autoEnhance: v })} why="Smooths and tightens the edge a little after each stroke" testid="quick-enhance" />
      <Sep />
      <span class="hint">Drag to add, Alt-drag to subtract</span>
    </>
  );
}

/** Shown instead of the tool's bar while Transform selection runs. */
export function TransformSelectionBar() {
  const s = transformSel.value;
  if (!s) return null;
  const b = s.box;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return (
    <>
      <span class="ctl"><span class="ctl-label" {...tip('X', 'Horizontal position of the centre, in document pixels')}>X</span>
        <NumberField value={r1(b.cx)} min={-30000} max={30000} decimals={1} unit="px" onChange={(v) => setTransformFields({ x: v })} label="Centre X" testid="ts-x" /></span>
      <span class="ctl"><span class="ctl-label" {...tip('Y', 'Vertical position of the centre, in document pixels')}>Y</span>
        <NumberField value={r1(b.cy)} min={-30000} max={30000} decimals={1} unit="px" onChange={(v) => setTransformFields({ y: v })} label="Centre Y" testid="ts-y" /></span>
      <span class="ctl"><span class="ctl-label">W</span>
        <NumberField value={r1(b.width)} min={1} max={30000} decimals={1} unit="px" onChange={(v) => setTransformFields({ w: v })} label="Width" testid="ts-w" /></span>
      <span class="ctl"><span class="ctl-label">H</span>
        <NumberField value={r1(b.height)} min={1} max={30000} decimals={1} unit="px" onChange={(v) => setTransformFields({ h: v })} label="Height" testid="ts-h" /></span>
      <span class="ctl"><span class="ctl-label" {...tip('Angle', 'Rotation in degrees, clockwise. Shift-drag outside a corner snaps to 15 degree steps')}>Angle</span>
        <NumberField value={b.angle} min={-180} max={180} decimals={1} unit="°" onChange={(v) => setTransformFields({ angle: v })} label="Angle" testid="ts-angle" /></span>
      <Sep />
      <Button variant="small" onClick={cancelTransformSelection} data-testid="ts-cancel" {...tip('Cancel', 'Leaves the selection as it was', 'Esc')}>Cancel</Button>
      <Button variant="small" class="primary" onClick={applyTransformSelection} data-testid="ts-apply" {...tip('Apply', 'Transforms the selection outline (not the pixels)', 'Enter')}>Apply</Button>
    </>
  );
}
