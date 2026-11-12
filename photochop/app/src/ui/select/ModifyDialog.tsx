// Select > Modify: Feather, Expand, Contract, Smooth, Border. One number field with units, the
// result previewed as marching ants while the dialog is open, Enter applies. A result that
// would empty the selection is refused and the original kept.
import { useState } from 'preact/hooks';
import { MODIFY_INFO, modifyMask, setSelectionOrRefuse, type ModifyKind } from '@/app/selectionOps';
import type { DocTab } from '@/app/state';
import { Button, NumberField } from '../primitives/controls';
import { Modal } from '../primitives/Modal';
import { tip } from '../primitives/Tooltip';
import { closeSel, EnterApplies, PreviewStatus, useCanvasMode, useMaskPreview } from './common';

export function ModifyDialog({ which, tab, top }: { which: ModifyKind; tab: DocTab; top: boolean }) {
  const info = MODIFY_INFO[which];
  const sel = tab.doc.selection;
  const [value, setValue] = useState(info.def);
  useCanvasMode();
  const state = useMaskPreview(tab, () => (sel ? modifyMask(which, sel.mask, value) : null), [value]);

  const apply = () => {
    if (!sel) { closeSel(); return; }
    let m = state.status === 'ready' ? state.mask : null;
    if (!m) {
      try { m = modifyMask(which, sel.mask, value); } catch { return; }
    }
    if (setSelectionOrRefuse(tab, m, info.title)) closeSel();
  };

  return (
    <Modal
      title={info.title} onCancel={closeSel} top={top} testid="modify-dialog" width={360} placement="side"
      footer={<>
        <Button onClick={closeSel}>Cancel</Button>
        <Button variant="primary" onClick={apply} disabled={state.status === 'error'} data-testid="modify-apply">Apply</Button>
      </>}
    >
      <EnterApplies apply={apply}>
        <div class="sel-row">
          <span class="fg-label" {...tip(info.label, info.why)}>{info.label}</span>
          <NumberField
            value={value} min={info.min} max={info.max} decimals={info.decimals} step={info.decimals ? 0.5 : 1} unit="px"
            onChange={setValue} label={info.label} testid="modify-value"
          />
        </div>
        <PreviewStatus state={state} />
      </EnterApplies>
    </Modal>
  );
}
