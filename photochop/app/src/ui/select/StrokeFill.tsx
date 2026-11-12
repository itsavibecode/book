// Edit > Stroke (a band along the selection edge in the foreground colour) and Edit > Fill
// (foreground, background, black, white or 50 percent grey).
import { useState } from 'preact/hooks';
import type { RGBA } from '@/engine';
import { strokeSelectionNow } from '@/app/selectionOps';
import { background, foreground, type DocTab } from '@/app/state';
import { cssOf } from '@/app/colour';
import { fillSelectionNow } from '@/tools/fill';
import { Button, NumberField, Segmented, Select } from '../primitives/controls';
import { Modal } from '../primitives/Modal';
import { tip } from '../primitives/Tooltip';
import { closeSel, EnterApplies, useCanvasMode } from './common';

type Position = 'inside' | 'center' | 'outside';

export function StrokeDialog({ tab, top }: { tab: DocTab; top: boolean }) {
  const [width, setWidth] = useState(4);
  const [pos, setPos] = useState<Position>('center');
  useCanvasMode();
  void tab;
  const apply = () => { if (strokeSelectionNow(width, pos)) closeSel(); };
  return (
    <Modal
      title="Stroke selection" onCancel={closeSel} top={top} testid="stroke-dialog" width={400} placement="side"
      footer={<><Button onClick={closeSel}>Cancel</Button><Button variant="primary" onClick={apply} data-testid="stroke-apply">Stroke</Button></>}
    >
      <EnterApplies apply={apply}>
        <div class="sel-grid">
          <span class="fg-label" {...tip('Width', 'Thickness of the painted band')}>Width</span>
          <span><NumberField value={width} min={1} max={250} unit="px" onChange={setWidth} label="Stroke width" testid="stroke-width" /></span>
          <span class="fg-label" {...tip('Position', 'Where the band sits: inside the edge, across it, or outside it')}>Position</span>
          <Segmented<Position> label="Stroke position" value={pos} onChange={setPos} options={[
            { value: 'inside', label: 'Inside', why: 'The band stays within the selection' },
            { value: 'center', label: 'Centre', why: 'The band straddles the edge' },
            { value: 'outside', label: 'Outside', why: 'The band sits just outside the selection' },
          ]} />
          <span class="fg-label">Colour</span>
          <span class="sel-row"><span class="cr-sample" style={{ background: cssOf(foreground.value) }} aria-hidden="true" /><span>Foreground colour</span></span>
        </div>
      </EnterApplies>
    </Modal>
  );
}

type Contents = 'fg' | 'bg' | 'black' | 'white' | 'grey';

function colourOf(c: Contents): RGBA {
  switch (c) {
    case 'fg': return foreground.peek();
    case 'bg': return background.peek();
    case 'black': return [0, 0, 0, 255];
    case 'white': return [255, 255, 255, 255];
    case 'grey': return [128, 128, 128, 255];
  }
}

export function FillDialog({ tab, top }: { tab: DocTab; top: boolean }) {
  const [contents, setContents] = useState<Contents>('fg');
  useCanvasMode();
  const apply = () => { fillSelectionNow(colourOf(contents)); closeSel(); };
  void foreground.value; void background.value;
  return (
    <Modal
      title="Fill" onCancel={closeSel} top={top} testid="fill-dialog" width={380} placement="side"
      footer={<><Button onClick={closeSel}>Cancel</Button><Button variant="primary" onClick={apply} data-testid="fill-apply">Fill</Button></>}
    >
      <EnterApplies apply={apply}>
        <p class="muted">{tab.doc.selection ? 'Fills the selection on the active layer.' : 'Nothing is selected, so this fills the whole active layer.'}</p>
        <div class="sel-row">
          <span class="fg-label">Contents</span>
          <Select<Contents> label="Fill contents" value={contents} onChange={setContents} width={170} options={[
            ['fg', 'Foreground colour'], ['bg', 'Background colour'], ['black', 'Black'], ['white', 'White'], ['grey', '50% grey'],
          ]} />
          <span class="cr-sample" style={{ background: cssOf(colourOf(contents)) }} aria-hidden="true" />
        </div>
      </EnterApplies>
    </Modal>
  );
}
