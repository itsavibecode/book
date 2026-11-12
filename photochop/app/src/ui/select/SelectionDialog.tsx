// Routes a { kind: 'sel' } modal to its dialog. Dialogs need an open document; when the
// document closes underneath one, it closes too.
import { useEffect } from 'preact/hooks';
import { activeTab, type SelDialog } from '@/app/state';
import { ColourRangeDialog } from './ColourRange';
import { closeSel } from './common';
import { ModifyDialog } from './ModifyDialog';
import { RefineEdgeDialog } from './RefineEdge';
import { LoadSelectionDialog, SaveSelectionDialog } from './SavedSelections';
import { FillDialog, StrokeDialog } from './StrokeFill';
import './select.css';

const NEEDS_SELECTION: SelDialog[] = ['feather', 'expand', 'contract', 'smooth', 'border', 'refineEdge', 'saveSelection', 'stroke'];

export function SelectionDialog({ which, top }: { which: SelDialog; top: boolean }) {
  const tab = activeTab.value;
  const missing = !tab || (NEEDS_SELECTION.includes(which) && !tab.doc.selection);
  useEffect(() => { if (missing) closeSel(); }, [missing]);
  if (!tab || missing) return null;
  // key: a dialog opened on another document starts fresh.
  switch (which) {
    case 'feather': case 'expand': case 'contract': case 'smooth': case 'border':
      return <ModifyDialog key={tab.key} which={which} tab={tab} top={top} />;
    case 'colourRange': return <ColourRangeDialog key={tab.key} tab={tab} top={top} />;
    case 'refineEdge': return <RefineEdgeDialog key={tab.key} tab={tab} top={top} />;
    case 'saveSelection': return <SaveSelectionDialog key={tab.key} tab={tab} top={top} />;
    case 'loadSelection': return <LoadSelectionDialog key={tab.key} tab={tab} top={top} manage={false} />;
    case 'deleteSelection': return <LoadSelectionDialog key={tab.key} tab={tab} top={top} manage />;
    case 'stroke': return <StrokeDialog key={tab.key} tab={tab} top={top} />;
    case 'fill': return <FillDialog key={tab.key} tab={tab} top={top} />;
  }
}
