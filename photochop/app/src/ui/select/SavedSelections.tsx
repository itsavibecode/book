// Save selection, Load selection (a saved one with a thumbnail and a combine mode, or an image
// file) and Delete saved selection. Saved selections live in the document, so they survive
// reloads and .photochop files.
import { useRef, useState } from 'preact/hooks';
import {
  deleteSaved, importSelectionFile, loadSaved, nextSavedName, saveSelectionAs,
} from '@/app/selectionOps';
import { docVersion, type DocTab } from '@/app/state';
import { errorText } from '@/app/util';
import type { SelectMode } from '@/tools/options';
import { Icon } from '../icons';
import { Button, Segmented } from '../primitives/controls';
import { Modal } from '../primitives/Modal';
import { tip } from '../primitives/Tooltip';
import { closeSel, EnterApplies, MaskThumb, useCanvasMode } from './common';

export function SaveSelectionDialog({ tab, top }: { tab: DocTab; top: boolean }) {
  const [name, setName] = useState(() => nextSavedName(tab.doc));
  useCanvasMode();
  const save = () => { if (saveSelectionAs(name)) closeSel(); };
  return (
    <Modal
      title="Save selection" onCancel={closeSel} top={top} testid="save-selection" width={380} placement="center"
      footer={<><Button onClick={closeSel}>Cancel</Button><Button variant="primary" onClick={save} data-testid="save-selection-ok">Save</Button></>}
    >
      <EnterApplies apply={save}>
        <p class="muted">Keeps this selection in the document so you can load it again later, even after a reload.</p>
        <label class="sel-row">
          <span class="fg-label">Name</span>
          <input
            class="field" style={{ flex: '1 1 160px', minWidth: 0 }} value={name} data-autofocus data-testid="save-selection-name" maxLength={60}
            onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
      </EnterApplies>
    </Modal>
  );
}

const MODES: Array<{ value: SelectMode; label: string; why: string }> = [
  { value: 'replace', label: 'New', why: 'Replaces the current selection' },
  { value: 'add', label: 'Add', why: 'Adds it to the current selection' },
  { value: 'subtract', label: 'Subtract', why: 'Removes it from the current selection' },
  { value: 'intersect', label: 'Intersect', why: 'Keeps only where both overlap' },
];

export function LoadSelectionDialog({ tab, top, manage }: { tab: DocTab; top: boolean; manage: boolean }) {
  void docVersion.value;
  const saved = tab.doc.savedSelections;
  const [picked, setPicked] = useState<string | null>(saved[0]?.id ?? null);
  const [mode, setMode] = useState<SelectMode>('replace');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useCanvasMode();
  const hasSel = !!tab.doc.selection;
  const current = saved.find((s) => s.id === picked) ? picked : saved[0]?.id ?? null;

  const load = () => { if (current && loadSaved(current, hasSel ? mode : 'replace')) closeSel(); };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setError(null);
    try {
      if (await importSelectionFile(f, hasSel ? mode : 'replace')) closeSel();
    } catch (e) {
      setError(`Could not use ${f.name} as a selection: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={manage ? 'Delete saved selections' : 'Load selection'} onCancel={closeSel} top={top} testid="load-selection" width={420} placement="center"
      footer={manage ? <Button variant="primary" onClick={closeSel}>Done</Button> : <>
        <Button onClick={closeSel}>Cancel</Button>
        <Button variant="primary" onClick={load} disabled={!current || busy} data-testid="load-selection-ok">Load</Button>
      </>}
    >
      <EnterApplies apply={manage ? closeSel : load}>
        {saved.length === 0 ? (
          <p class="empty-note" data-testid="saved-empty">
            {manage ? 'No saved selections are left in this document.' : 'This document has no saved selections yet. Use Select > Save selection to keep one, or load an image file below.'}
          </p>
        ) : (
          <div class="saved-list" role={manage ? 'list' : 'radiogroup'} aria-label="Saved selections">
            {saved.map((s) => manage ? (
              <div class="saved-item" role="listitem" key={s.id}>
                <MaskThumb mask={s.mask} />
                <span class="saved-name">{s.name}</span>
                <button type="button" class="ib sm" aria-label={`Delete ${s.name}`} data-testid="saved-delete" onClick={() => deleteSaved(s.id)} {...tip(`Delete ${s.name}`, 'Removes it from the document. Undo brings it back')}>
                  <Icon name="trash" size={16} />
                </button>
              </div>
            ) : (
              <button
                type="button" role="radio" aria-checked={s.id === current} key={s.id} class={`saved-item${s.id === current ? ' on' : ''}`}
                data-testid="saved-item" onClick={() => setPicked(s.id)}
              >
                <MaskThumb mask={s.mask} />
                <span class="saved-name">{s.name}</span>
              </button>
            ))}
          </div>
        )}
        {!manage && (
          <>
            {hasSel && (
              <div class="sel-row" style={{ marginBottom: '12px' }}>
                <span class="fg-label">Combine</span>
                <Segmented<SelectMode> label="Combine with the current selection" value={mode} onChange={setMode} options={MODES} />
              </div>
            )}
            <div class="sel-row">
              <Button onClick={() => fileRef.current?.click()} disabled={busy} {...tip('Load from an image', 'Any picture works: white is selected, black is not, greys are partly selected')}>
                {busy ? 'Reading the image...' : 'Load from an image file...'}
              </Button>
              <input
                ref={fileRef} type="file" accept="image/*" class="sr-only" tabIndex={-1} aria-hidden="true" data-testid="load-selection-file"
                onChange={(e) => { const el = e.currentTarget as HTMLInputElement; void onFile(el.files?.[0]); el.value = ''; }}
              />
            </div>
            {error && <p class="sel-status error" role="alert">{error}</p>}
          </>
        )}
      </EnterApplies>
    </Modal>
  );
}
