// Select > Refine edge: a focused workspace beside the picture. View changes how the result is
// shown on the canvas; Radius rebuilds soft edges such as hair from colour; Smooth, Feather,
// Contrast and Shift edge shape the edge. Output goes to the selection, a layer mask, or a new
// layer with a layer mask (one undo step each).
import { useEffect, useState } from 'preact/hooks';
import { commands as cmds, refineMask, type RefineOptions } from '@/engine';
import { activeNode } from '@/app/layerOps';
import { duplicateWithMask, setSelectionOrRefuse } from '@/app/selectionOps';
import { previewSel, type Matte } from '@/app/selectionState';
import { toast, type DocTab } from '@/app/state';
import { errorText } from '@/app/util';
import { Button, Select } from '../primitives/controls';
import { Modal } from '../primitives/Modal';
import { closeSel, EnterApplies, PreviewStatus, SliderRow, useCanvasMode, useMaskPreview } from './common';
import { renderOnLayers } from './onLayers';

type Output = 'selection' | 'mask' | 'newLayer';
const ZERO: RefineOptions = { radius: 0, smooth: 0, feather: 0, contrast: 0, shiftEdge: 0 };

function isZero(o: RefineOptions): boolean {
  return !o.radius && !o.smooth && !o.feather && !o.contrast && !o.shiftEdge;
}

export function RefineEdgeDialog({ tab, top }: { tab: DocTab; top: boolean }) {
  const sel = tab.doc.selection;
  const [opts, setOpts] = useState<RefineOptions>(ZERO);
  const [view, setView] = useState<Matte>('overlay');
  const [output, setOutput] = useState<Output>('selection');
  useCanvasMode();
  const set = (patch: Partial<RefineOptions>) => setOpts((o) => ({ ...o, ...patch }));

  const state = useMaskPreview(tab, () => {
    if (!sel) return null;
    // All zeros is the selection as it is; no need to ask the engine.
    return isZero(opts) ? sel.mask : refineMask(tab.compositor, tab.doc, sel.mask, opts);
  }, [opts.radius, opts.smooth, opts.feather, opts.contrast, opts.shiftEdge], view, 180);

  // On layers: a separate render of the result (the document is not touched). The preview is
  // cleared with the dialog on Cancel, Escape and Apply.
  useEffect(() => {
    if (view !== 'layers' || state.status !== 'ready') return;
    let image: HTMLCanvasElement | null = null;
    try { image = renderOnLayers(tab.doc, state.mask); } catch (e) { toast(errorText(e), 'error'); }
    const p = previewSel.peek();
    if (p && p.tabKey === tab.key) previewSel.value = { ...p, image };
  }, [view, state]);

  const node = activeNode(tab);
  const canMask = !!node;
  const canLayer = !!node && node.type === 'raster';

  const apply = () => {
    if (state.status !== 'ready' || !sel) return;
    const m = { w: state.mask.w, h: state.mask.h, data: state.mask.data.slice() };
    if (output === 'selection') { if (setSelectionOrRefuse(tab, m, 'Refine edge')) closeSel(); return; }
    if (state.empty) { toast('Nothing would be left selected, so the selection was kept'); return; }
    try {
      if (output === 'mask' && node) {
        tab.doc.history.push(cmds.batch('Refine edge to layer mask', [cmds.setMask(tab.doc, node.id, m), cmds.setSelection(tab.doc, null)]));
      } else if (output === 'newLayer' && node) {
        tab.doc.history.push(cmds.batch('Refine edge to new layer', [duplicateWithMask(tab.doc, node.id, m), cmds.setSelection(tab.doc, null)]));
      }
      closeSel();
    } catch (e) { toast(errorText(e), 'error'); }
  };

  return (
    <Modal
      title="Refine edge" onCancel={closeSel} top={top} testid="refine-edge" width={380} placement="side" sheetSize="tall"
      footer={<>
        <Button onClick={() => setOpts(ZERO)} data-testid="refine-reset">Reset</Button>
        <span class="spacer" />
        <Button onClick={closeSel}>Cancel</Button>
        <Button variant="primary" onClick={apply} disabled={state.status !== 'ready'} data-testid="refine-apply">Apply</Button>
      </>}
    >
      <EnterApplies apply={apply}>
        <div class="sel-grid">
          <span class="fg-label">View</span>
          <Select<Matte> label="View" value={view} onChange={setView} width={170} why="How the result shows on the picture; switch views to check the edge against light and dark" testid="refine-view" options={[
            ['ants', 'Marching ants'], ['overlay', 'Overlay'], ['black', 'On black'], ['white', 'On white'], ['bw', 'Black and white'],
            ...(node ? [['layers', 'On layers'] as [Matte, string]] : []),
          ]} />
          <SliderRow label="Radius" why="Width of the band along the edge where soft detail such as hair is rebuilt from colour. 0 turns it off" value={opts.radius} min={0} max={250} unit="px" onChange={(v) => set({ radius: v })} testid="refine-radius" />
          <SliderRow label="Smooth" why="Rounds off jagged edges" value={opts.smooth} min={0} max={100} onChange={(v) => set({ smooth: v })} testid="refine-smooth" />
          <SliderRow label="Feather" why="Blurs the edge so it fades out" value={opts.feather} min={0} max={250} step={0.5} decimals={1} unit="px" onChange={(v) => set({ feather: v })} testid="refine-feather" />
          <SliderRow label="Contrast" why="Sharpens a soft edge; high values make it crisp" value={opts.contrast} min={0} max={100} unit="%" onChange={(v) => set({ contrast: v })} testid="refine-contrast" />
          <SliderRow label="Shift edge" why="Moves the edge inwards (negative) or outwards (positive), for example to drop a coloured fringe" value={opts.shiftEdge} min={-100} max={100} unit="%" onChange={(v) => set({ shiftEdge: v })} testid="refine-shift" />
          <span class="fg-label">Output to</span>
          <Select<Output> label="Output to" value={output} onChange={setOutput} width={210} testid="refine-output"
            why="Selection keeps working with the outline; a layer mask hides the rest without deleting it"
            options={[
              ['selection', 'Selection'],
              ...(canMask ? [['mask', 'Layer mask'] as [Output, string]] : []),
              ...(canLayer ? [['newLayer', 'New layer with layer mask'] as [Output, string]] : []),
            ]} />
        </div>
        <PreviewStatus state={state} />
      </EnterApplies>
    </Modal>
  );
}
