// Context bars for the crop group (Crop, Perspective crop, Straighten), the Ruler tool and the
// Move tool (auto-select, transform controls, align and distribute).
import { activeTab, docVersion, toolOptions } from '@/app/state';
import { activeNode } from '@/app/layerOps';
import { align, alignReference, distribute, type AlignHow } from '@/app/imageOps';
import { transformTargets } from '@/app/freeTransform';
import { applyCrop, cropSession, cycleCropOverlay, ratioValue, resetCrop, setCropRatio, setCropSize, swapCrop } from '@/tools/crop';
import { applyPerspectiveCrop, perspSession, resetPerspective, setPerspectiveSize } from '@/tools/perspectiveCrop';
import { clearMeasure, measure, measureFacts, straightenLayer } from '@/tools/ruler';
import type { CropOverlay, CropRatio, ToolOptions } from '@/tools/options';
import { Button, IconButton, NumberField, Select, Toggle } from '../primitives/controls';
import { tip } from '../primitives/Tooltip';
import { MoreChip } from '../MoreChip';

function setOpt<K extends keyof ToolOptions>(k: K, patch: Partial<ToolOptions[K]>): void {
  const o = toolOptions.peek();
  toolOptions.value = { ...o, [k]: { ...o[k], ...patch } };
}
const Sep = () => <span class="vsep" aria-hidden="true" />;

const RATIOS: Array<[CropRatio, string]> = [
  ['free', 'Free'], ['original', 'Original'], ['1:1', '1:1 square'], ['4:3', '4:3'], ['3:2', '3:2'], ['16:9', '16:9'],
  ['9:16', '9:16'], ['5:4', '5:4'], ['2:3', '2:3'], ['custom', 'Custom'],
];
const OVERLAYS: Array<[CropOverlay, string]> = [['thirds', 'Rule of thirds'], ['grid', 'Grid'], ['diagonal', 'Diagonal'], ['golden', 'Golden ratio'], ['none', 'None']];

function DeletePixels() {
  const o = toolOptions.value.crop;
  return <Toggle label="Delete cropped pixels" checked={o.deletePixels} testid="crop-delete" onChange={(v) => setOpt('crop', { deletePixels: v })}
    why="Off keeps the pixels outside the crop, so Image > Reveal all can bring them back. On trims them for a smaller file" />;
}

export function CropBar() {
  const s = cropSession.value;
  const tab = activeTab.value;
  const o = toolOptions.value.crop;
  const w = s ? Math.round(s.box.w) : tab?.doc.width ?? 0;
  const h = s ? Math.round(s.box.h) : tab?.doc.height ?? 0;
  return (
    <>
      <Select<CropRatio> label="Ratio" value={o.ratio} width={124} options={RATIOS} testid="crop-ratio" onChange={setCropRatio}
        why="Keeps the box to a shape, such as 1:1 for a profile picture or 16:9 for a video frame. Original keeps the picture's own shape" />
      {o.ratio === 'custom' && (
        <>
          <NumberField value={o.customW} min={0.01} max={9999} decimals={2} label="Ratio width" testid="crop-rw" onChange={(v) => { setOpt('crop', { customW: v }); setCropRatio('custom'); }} />
          <span class="ctl-label" aria-hidden="true">:</span>
          <NumberField value={o.customH} min={0.01} max={9999} decimals={2} label="Ratio height" testid="crop-rh" onChange={(v) => { setOpt('crop', { customH: v }); setCropRatio('custom'); }} />
        </>
      )}
      <IconButton icon="swap" label="Swap width and height" small testid="crop-swap" why="Turns a landscape box into a portrait one and back" onClick={swapCrop} />
      <span class="ctl"><span class="ctl-label">W</span>
        <NumberField value={w} min={1} max={30000} unit="px" label="Crop width" testid="crop-w" onChange={(v) => setCropSize(v, undefined)} /></span>
      <span class="ctl"><span class="ctl-label">H</span>
        <NumberField value={h} min={1} max={30000} unit="px" label="Crop height" testid="crop-h" onChange={(v) => setCropSize(undefined, v)} /></span>
      <MoreChip why="Composition overlay and what happens to the cropped pixels" testid="crop-more">
        <div class="more-grid">
          <span class="ctl"><span class="ctl-label">Overlay</span>
            <Select<CropOverlay> label="Overlay" value={o.overlay} width={140} options={OVERLAYS} testid="crop-overlay" onChange={(v) => setOpt('crop', { overlay: v })}
              why="Guide lines inside the box to help place the subject. Press O to cycle them" /></span>
          <Button variant="small" onClick={cycleCropOverlay} {...tip('Next overlay', undefined, 'O')}>Next overlay</Button>
          <DeletePixels />
        </div>
      </MoreChip>
      <Sep />
      <Button variant="small" onClick={resetCrop} data-testid="crop-cancel" {...tip('Reset', 'Puts the box back around the whole picture', 'Esc')}>Reset</Button>
      <Button variant="small" class="primary" onClick={applyCrop} data-testid="crop-apply" {...tip('Apply crop', 'Crops (and turns, if the box is rotated) in one undo step. Past the edge the canvas grows', 'Enter')}>Apply</Button>
      {ratioValue(tab) === null && <span class="hint">Shift keeps the shape; drag outside a corner to turn</span>}
    </>
  );
}

export function PerspectiveCropBar() {
  const s = perspSession.value;
  return (
    <>
      <span class="ctl"><span class="ctl-label" {...tip('Output width', 'Starts from the quad edge lengths; type to set your own')}>W</span>
        <NumberField value={s?.outW ?? 1} min={1} max={30000} unit="px" label="Output width" testid="pc-w" onChange={(v) => setPerspectiveSize(v, undefined)} /></span>
      <span class="ctl"><span class="ctl-label">H</span>
        <NumberField value={s?.outH ?? 1} min={1} max={30000} unit="px" label="Output height" testid="pc-h" onChange={(v) => setPerspectiveSize(undefined, v)} /></span>
      <Sep />
      <Button variant="small" onClick={resetPerspective} data-testid="pc-cancel" {...tip('Reset', 'Puts the corners back', 'Esc')}>Reset</Button>
      <Button variant="small" class="primary" onClick={() => { void applyPerspectiveCrop(); }} data-testid="pc-apply" {...tip('Apply', 'Flattens the quad into a straight W x H picture', 'Enter')}>Apply</Button>
      <span class="hint">Drag the four corners onto the corners of something rectangular</span>
    </>
  );
}

export function StraightenBar() {
  return (
    <>
      <span class="hint-strong">Drag along a line that should be level or upright</span>
      <Sep />
      <DeletePixels />
    </>
  );
}

export function RulerBar() {
  const m = measure.value;
  const f = m ? measureFacts(m) : null;
  const n = (v: number | undefined, d = 1) => (v === undefined ? '-' : v.toFixed(d));
  return (
    <>
      <span class="readout" data-testid="ruler-dist" {...tip('Distance', 'Length of the line in document pixels')}>D <b class="tabular">{n(f?.dist)} px</b></span>
      <span class="readout" data-testid="ruler-angle" {...tip('Angle', 'Measured anticlockwise from the horizontal, as on a protractor')}>A <b class="tabular">{n(f?.angle)}°</b></span>
      <span class="readout" data-testid="ruler-dx">W <b class="tabular">{n(f?.dx)} px</b></span>
      <span class="readout" data-testid="ruler-dy">H <b class="tabular">{n(f ? -f.dy : undefined)} px</b></span>
      <Sep />
      <Button variant="small" disabled={!m} onClick={straightenLayer} data-testid="ruler-straighten" {...tip('Straighten layer', 'Turns the selected layer so this line becomes level, or upright if it is closer to vertical')}>Straighten layer</Button>
      <Button variant="small" disabled={!m} onClick={clearMeasure} {...tip('Clear', 'Removes the measuring line', 'Esc')}>Clear</Button>
    </>
  );
}

export function MoveBar() {
  void docVersion.value;
  const tab = activeTab.value;
  const n = activeNode(tab);
  const o = toolOptions.value.move;
  const ref = tab ? alignReference(tab.doc) : 'document';
  const count = tab ? transformTargets(tab.doc).length : 0;
  const to = ref === 'selection' ? 'the selection' : ref === 'layers' ? 'each other' : 'the document';
  const A = (how: AlignHow, icon: Parameters<typeof IconButton>[0]['icon'], label: string) => (
    <IconButton icon={icon} label={label} small disabled={!n} testid={`align-${how}`} why={`Lines up the selected layers with ${to}`} onClick={() => align(how)} />
  );
  return (
    <>
      <Toggle label="Auto-select" checked={o.autoSelect} onChange={(v) => setOpt('move', { autoSelect: v })} why="Click any object to pick its layer. Hold Ctrl for the same thing once" testid="auto-select" />
      <Toggle label="Transform controls" checked={o.showTransform} onChange={(v) => setOpt('move', { showTransform: v })} testid="show-transform"
        why="Shows handles around the layer; dragging one starts Free transform without the menu" />
      <Sep />
      <span class="ctl-label" {...tip('Align', `Aligns to ${to}: with a selection, to it; with two or more layers, to each other; otherwise to the document`)}>Align</span>
      {A('left', 'alignLeft', 'Align left edges')}
      {A('hcenter', 'alignHCenter', 'Align horizontal centres')}
      {A('right', 'alignRight', 'Align right edges')}
      {A('top', 'alignTop', 'Align top edges')}
      {A('vmiddle', 'alignVMiddle', 'Align vertical centres')}
      {A('bottom', 'alignBottom', 'Align bottom edges')}
      <IconButton icon="distributeH" label="Distribute horizontally" small disabled={count < 3} testid="distribute-h" why="Equal gaps between three or more layers, left to right" onClick={() => distribute('h')} />
      <IconButton icon="distributeV" label="Distribute vertically" small disabled={count < 3} testid="distribute-v" why="Equal gaps between three or more layers, top to bottom" onClick={() => distribute('v')} />
    </>
  );
}
