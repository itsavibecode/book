// Image > Canvas size: more or less room around the picture without resampling. The anchor says
// where the current picture sits in the new canvas; the note says which sides grow or are cut.
import { useState } from 'preact/hooks';
import { applyCanvasSize } from '@/app/imageOps';
import { closeModal, compact, type DocTab } from '@/app/state';
import { Button, NumberField, Toggle } from '../primitives/controls';
import { Modal } from '../primitives/Modal';
import { tip } from '../primitives/Tooltip';
import { EnterApplies } from '../select/common';
import { RefGrid } from '../context/TransformBars';

function sidesNote(dw: number, dh: number, fx: number, fy: number): string {
  const parts: string[] = [];
  const side = (amount: number, name: string) => {
    const a = Math.round(amount);
    if (a > 0) parts.push(`${a} px added on the ${name}`);
    else if (a < 0) parts.push(`${-a} px cut from the ${name}`);
  };
  side(dw * fx, 'left'); side(dw * (1 - fx), 'right'); side(dh * fy, 'top'); side(dh * (1 - fy), 'bottom');
  return parts.length ? `${parts.join(', ')}.` : 'The canvas stays the same size.';
}

export function CanvasSizeDialog({ tab, top }: { tab: DocTab; top: boolean }) {
  const doc = tab.doc;
  const [w, setW] = useState(doc.width);
  const [h, setH] = useState(doc.height);
  const [rel, setRel] = useState(false);
  const [fx, setFx] = useState(0.5);
  const [fy, setFy] = useState(0.5);
  const [del, setDel] = useState(false);
  const close = () => closeModal('tx');
  const apply = () => { close(); applyCanvasSize(w, h, fx, fy, del); };
  const off = rel ? 1 : 0;
  return (
    <Modal title="Canvas size" onCancel={close} top={top} testid="canvas-size" width={440} placement="center"
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" onClick={apply} data-testid="canvas-size-apply">Resize canvas</Button></>}>
      <EnterApplies apply={apply}>
        <div class="tx-form">
          <span class="fg-label">Width</span>
          <NumberField value={rel ? w - doc.width : w} min={rel ? 1 - doc.width : 1} max={60000} unit="px" label={rel ? 'Width change' : 'Width'} testid="cs-w"
            onChange={(v) => setW(Math.max(1, Math.round(v + off * doc.width)))} chars={6} />
          <span class="fg-label">Height</span>
          <NumberField value={rel ? h - doc.height : h} min={rel ? 1 - doc.height : 1} max={60000} unit="px" label={rel ? 'Height change' : 'Height'} testid="cs-h"
            onChange={(v) => setH(Math.max(1, Math.round(v + off * doc.height)))} chars={6} />
          <span class="fg-label" />
          <Toggle label="Relative" checked={rel} testid="cs-rel" onChange={setRel} why="Type how much to add (or, negative, remove) instead of the new total size" />
          <span class="fg-label" {...tip('Anchor', 'Where the current picture sits in the new canvas; space is added on the other sides')}>Anchor</span>
          <RefGrid fx={fx} fy={fy} big={compact.value} onPick={(x, y) => { setFx(x); setFy(y); }} />
          <span class="fg-label" />
          <Toggle label="Delete pixels outside" checked={del} testid="cs-delete" onChange={setDel}
            why="Off keeps pixels that end up outside, so Reveal all can bring them back. On trims them" />
        </div>
        <p class="tx-facts" data-testid="cs-note">{sidesNote(w - doc.width, h - doc.height, fx, fy)}</p>
      </EnterApplies>
    </Modal>
  );
}
