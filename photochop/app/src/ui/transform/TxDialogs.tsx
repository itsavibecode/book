// Router for the Image-menu and guide dialogs, plus the three small ones: Rotate canvas
// (arbitrary angle), Trim, and New guide / Guide position.
import { useState } from 'preact/hooks';
import type { Interpolation } from '@/engine';
import { addGuide, fromUnit, moveGuide, removeGuide, toUnit, unitDecimals, unitLabel, viewAids } from '@/app/guides';
import { rotateCanvas, trimCanvas } from '@/app/imageOps';
import { activeTab, closeModal, type TxDialog } from '@/app/state';
import { Button, NumberField, Segmented, Select, Toggle } from '../primitives/controls';
import { Modal } from '../primitives/Modal';
import { EnterApplies } from '../select/common';
import { INTERP_OPTIONS, INTERP_WHY } from '../context/TransformBars';
import { CanvasSizeDialog } from './CanvasSize';
import { ImageSizeDialog } from './ImageSize';

const close = () => closeModal('tx');

function RotateDialog({ top }: { top: boolean }) {
  const [deg, setDeg] = useState(15);
  const [dir, setDir] = useState<'cw' | 'ccw'>('cw');
  const [expand, setExpand] = useState(true);
  const [interp, setInterp] = useState<Interpolation>('bicubic');
  const apply = () => { close(); const d = ((deg % 360) + 360) % 360; if (d) rotateCanvas(dir === 'cw' ? d : -d, expand, interp); };
  return (
    <Modal title="Rotate canvas" onCancel={close} top={top} testid="rotate-dialog" width={400} placement="center"
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" onClick={apply} data-testid="rotate-apply">Rotate</Button></>}>
      <EnterApplies apply={apply}>
        <div class="tx-form">
          <span class="fg-label">Angle</span>
          <NumberField value={deg} min={-999} max={999} decimals={2} unit="°" label="Angle" testid="rotate-angle" onChange={setDeg} />
          <span class="fg-label">Direction</span>
          <Segmented<"cw" | "ccw"> label="Direction" value={dir} onChange={setDir} testid="rotate-dir"
            options={[{ value: 'cw', label: 'Clockwise' }, { value: 'ccw', label: 'Anticlockwise' }]} />
          <span class="fg-label" />
          <Toggle label="Grow the canvas to fit" checked={expand} onChange={setExpand} why="On: nothing is cut off at the corners. Off: the canvas keeps its size" />
          <span class="fg-label">Resample</span>
          <Select<Interpolation> label="Resample method" value={interp} width={190} options={INTERP_OPTIONS} why={INTERP_WHY} onChange={setInterp} />
        </div>
        <p class="tx-why">Quarter turns are exact; other angles resample every layer. Text and shapes stay editable.</p>
      </EnterApplies>
    </Modal>
  );
}

function TrimDialog({ top }: { top: boolean }) {
  const [mode, setMode] = useState<'transparent' | 'top-left' | 'bottom-right'>('transparent');
  const apply = () => { if (trimCanvas(mode)) close(); };
  return (
    <Modal title="Trim" onCancel={close} top={top} testid="trim-dialog" width={420} placement="center"
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" onClick={apply} data-testid="trim-apply">Trim</Button></>}>
      <EnterApplies apply={apply}>
        <p>Cuts away the border of the picture, down to what is in it.</p>
        <Segmented<"transparent" | "top-left" | "bottom-right"> label="Based on" value={mode} onChange={setMode} testid="trim-mode"
          options={[
            { value: 'transparent', label: 'Transparent', why: 'Removes empty, see-through edges' },
            { value: 'top-left', label: 'Top-left colour', why: 'Removes a border the colour of the top-left pixel' },
            { value: 'bottom-right', label: 'Bottom-right colour', why: 'Removes a border the colour of the bottom-right pixel' },
          ]} />
      </EnterApplies>
    </Modal>
  );
}

function GuideDialog({ top, guideId }: { top: boolean; guideId?: string }) {
  const tab = activeTab.value!;
  const existing = guideId ? tab.doc.guides.find((g) => g.id === guideId) : undefined;
  const unit = viewAids.value.unit;
  const [axis, setAxis] = useState<'h' | 'v'>(existing?.axis ?? 'v');
  const startPx = existing?.pos ?? (axis === 'v' ? tab.doc.width / 2 : tab.doc.height / 2);
  const [val, setVal] = useState(toUnit(startPx, existing?.axis ?? 'v', unit, tab.doc));
  const apply = () => {
    const px = fromUnit(val, axis, unit, tab.doc);
    close();
    if (existing) moveGuide(tab, existing.id, px); else addGuide(tab, axis, px);
  };
  return (
    <Modal title={existing ? 'Guide position' : 'New guide'} onCancel={close} top={top} testid="guide-dialog" width={380} placement="center"
      footer={<>
        {existing && <Button onClick={() => { close(); removeGuide(tab, existing.id); }} data-testid="guide-delete">Delete guide</Button>}
        <span class="spacer" />
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" onClick={apply} data-testid="guide-apply">{existing ? 'Move' : 'Add'}</Button>
      </>}>
      <EnterApplies apply={apply}>
        <div class="tx-form">
          {!existing && <>
            <span class="fg-label">Orientation</span>
            <Segmented<"h" | "v"> label="Orientation" value={axis} testid="guide-axis"
              onChange={(a) => { setAxis(a); setVal(toUnit(a === 'v' ? tab.doc.width / 2 : tab.doc.height / 2, a, unit, tab.doc)); }}
              options={[{ value: 'v', label: 'Vertical' }, { value: 'h', label: 'Horizontal' }]} />
          </>}
          <span class="fg-label">{axis === 'v' ? 'From the left' : 'From the top'}</span>
          <NumberField value={val} min={-99999} max={99999} decimals={unitDecimals(unit)} unit={unitLabel(unit)} label="Guide position" testid="guide-pos" onChange={setVal} chars={6} />
        </div>
      </EnterApplies>
    </Modal>
  );
}

export function TxDialogHost({ which, top, guideId }: { which: TxDialog; top: boolean; guideId?: string }) {
  const tab = activeTab.value;
  if (!tab) return null;
  switch (which) {
    case 'imageSize': return <ImageSizeDialog tab={tab} top={top} />;
    case 'canvasSize': return <CanvasSizeDialog tab={tab} top={top} />;
    case 'rotate': return <RotateDialog top={top} />;
    case 'trim': return <TrimDialog top={top} />;
    case 'newGuide': case 'editGuide': return <GuideDialog top={top} guideId={which === 'editGuide' ? guideId : undefined} />;
    default: return null;
  }
}
