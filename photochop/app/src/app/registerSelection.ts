// Select menu, the selection side of the Edit menu, and the mask commands of the Layer menu.
// Kept apart from registerCommands.ts so each file stays readable.
import { fillSelectionNow } from '@/tools/fill';
import { defineCommands, type AppCommand } from './commands';
import { copy, cut, layerVia, pasteCommand, pasteInto } from './editOps';
import { activeNode } from './layerOps';
import * as S from './selectionOps';
import { maskTarget } from './selectionState';
import { activeTab, openModal, toast, type SelDialog } from './state';
import { startTransformSelection } from './transformSelection';

const hasDoc = () => !!activeTab.value;
const hasSel = () => !!activeTab.value?.doc.selection;
const hasActive = () => !!activeTab.value?.doc.activeId;
const activeHasMask = () => !!activeNode(activeTab.value)?.mask;
const open = (which: SelDialog) => () => openModal({ kind: 'sel', which });

export function registerSelectionCommands(): void {
  const list: AppCommand[] = [
    // Select
    { id: 'select.reselect', title: 'Reselect', category: 'Select', keys: ['Mod+Shift+D'], keywords: 'restore last selection', enabled: S.canReselect, run: S.reselect },
    { id: 'select.colourRange', title: 'Colour range...', category: 'Select', keywords: 'color range sample hue highlights shadows', enabled: hasDoc, run: open('colourRange') },
    { id: 'select.refineEdge', title: 'Refine edge...', category: 'Select', keys: ['Mod+Alt+R'], keywords: 'select and mask hair soft edge', enabled: hasSel, run: open('refineEdge') },
    { id: 'select.feather', submenu: 'Modify', title: 'Feather...', category: 'Select', keys: ['Shift+F6'], keywords: 'modify soften edge blur', enabled: hasSel, run: open('feather') },
    { id: 'select.expand', submenu: 'Modify', title: 'Expand...', category: 'Select', keywords: 'modify grow bigger', enabled: hasSel, run: open('expand') },
    { id: 'select.contract', submenu: 'Modify', title: 'Contract...', category: 'Select', keywords: 'modify shrink smaller', enabled: hasSel, run: open('contract') },
    { id: 'select.smooth', submenu: 'Modify', title: 'Smooth...', category: 'Select', keywords: 'modify round jagged', enabled: hasSel, run: open('smooth') },
    { id: 'select.border', submenu: 'Modify', title: 'Border...', category: 'Select', keywords: 'modify outline band', enabled: hasSel, run: open('border') },
    { id: 'select.grow', title: 'Grow', category: 'Select', keywords: 'similar neighbouring colour contiguous', enabled: hasSel, run: S.grow },
    { id: 'select.similar', title: 'Similar', category: 'Select', keywords: 'same colour everywhere', enabled: hasSel, run: S.similar },
    { id: 'select.transform', title: 'Transform selection', category: 'Select', keywords: 'scale rotate move outline', enabled: hasSel, run: startTransformSelection },
    { id: 'select.save', title: 'Save selection...', category: 'Select', keywords: 'store channel keep', enabled: hasSel, run: open('saveSelection') },
    { id: 'select.load', title: 'Load selection...', category: 'Select', keywords: 'saved channel import image', enabled: hasDoc, run: open('loadSelection') },
    { id: 'select.deleteSaved', title: 'Delete saved selection...', category: 'Select', keywords: 'remove saved', enabled: () => !!activeTab.value?.doc.savedSelections.length, run: open('deleteSelection') },
    { id: 'select.export', title: 'Export selection as PNG', category: 'Select', keywords: 'save mask image download', enabled: hasSel, run: () => S.exportSelectionPng() },
    { id: 'select.toMask', title: 'Selection to mask', category: 'Select', keywords: 'layer mask from selection', enabled: () => hasSel() && hasActive(), run: S.selectionToMask },
    { id: 'select.fromMask', title: 'Mask to selection', category: 'Select', keywords: 'load mask as selection', enabled: activeHasMask, run: S.maskToSelection },
    { id: 'select.stroke', title: 'Stroke selection...', category: 'Select', keywords: 'outline border paint edge', enabled: hasSel, run: open('stroke') },
    { id: 'select.fill', title: 'Fill selection', category: 'Select', keywords: 'paint foreground', enabled: hasDoc, run: () => fillSelectionNow() },

    // Edit
    { id: 'edit.copy', title: 'Copy', category: 'Edit', keys: ['Mod+C'], keywords: 'clipboard', enabled: hasActive, run: () => { copy(false); } },
    { id: 'edit.copyMerged', title: 'Copy merged', category: 'Edit', keys: ['Mod+Shift+C'], keywords: 'clipboard all layers composite', enabled: hasDoc, run: () => { copy(true); } },
    { id: 'edit.cut', title: 'Cut', category: 'Edit', keys: ['Mod+X'], keywords: 'clipboard', enabled: hasActive, run: cut },
    // No keys: Ctrl V must reach the browser's paste event (files.ts), which handles both cases.
    { id: 'edit.paste', title: 'Paste', category: 'Edit', displayKey: 'Mod+V', keywords: 'clipboard in place', enabled: hasDoc, run: pasteCommand },
    { id: 'edit.pasteInto', title: 'Paste into selection', category: 'Edit', keys: ['Mod+Alt+Shift+V'], keywords: 'clipboard mask', enabled: hasSel, run: pasteInto },
    { id: 'edit.fill', title: 'Fill...', category: 'Edit', keys: ['Shift+F5'], keywords: 'foreground background colour', enabled: hasDoc, run: open('fill') },
    { id: 'edit.stroke', title: 'Stroke...', category: 'Edit', keywords: 'outline selection edge', enabled: hasSel, run: open('stroke') },

    // Layer
    { id: 'layer.viaCopy', title: 'Layer via copy', category: 'Layer', keys: ['Mod+J'], keywords: 'duplicate selection new layer', enabled: hasActive, run: () => layerVia('copy') },
    { id: 'layer.viaCut', title: 'Layer via cut', category: 'Layer', keys: ['Mod+Shift+J'], keywords: 'move selection new layer', enabled: () => hasActive() && hasSel(), run: () => layerVia('cut') },
    {
      id: 'layer.paintMask', title: 'Paint on mask or layer', category: 'Layer', keywords: 'mask target brush hide reveal', enabled: activeHasMask,
      run: () => {
        const t = activeTab.peek();
        const n = activeNode(t);
        if (!t || !n?.mask) return;
        const on = maskTarget.peek()?.nodeId === n.id;
        S.setPaintTarget(t, n.id, on ? 'layer' : 'mask');
        toast(on ? 'Painting on the layer' : 'Painting on the mask: white reveals, black hides');
      },
    },
    {
      id: 'layer.maskOverlay', title: 'Show mask as red overlay', category: 'Layer', keys: ['\\'], keywords: 'quick mask rubylith', enabled: activeHasMask,
      run: () => { const t = activeTab.peek(); const n = activeNode(t); if (t && n) S.toggleMaskView(t, n.id, 'overlay'); },
    },
    {
      id: 'layer.maskAlone', title: 'Show mask alone', category: 'Layer', keywords: 'view mask greyscale', enabled: activeHasMask,
      run: () => { const t = activeTab.peek(); const n = activeNode(t); if (t && n) S.toggleMaskView(t, n.id, 'alone'); },
    },
  ];
  defineCommands(list);
}
