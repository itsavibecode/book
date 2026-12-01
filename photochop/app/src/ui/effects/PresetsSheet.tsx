// Photo presets sheet: pick a look, set its intensity, apply it as live effects. Save current,
// rename, delete, import and export JSON. Closes only via X or Close (house rule).
import { useEffect, useState } from 'preact/hooks';
import { getEffect } from '@/engine';
import { saveAs } from '@/io';
import * as P from '@/app/presets';
import { activeNode } from '@/app/layerOps';
import { activeTab, closeModal, confirmModal, docVersion, toast } from '@/app/state';
import { errorText } from '@/app/util';
import { Button, NumberField } from '../primitives/controls';
import { Modal } from '../primitives/Modal';
import { tip } from '../primitives/Tooltip';
import { ParamSlider } from './ParamControls';

function summary(p: P.Preset): string {
  return p.effects.map((e) => getEffect(e.type)?.name).filter(Boolean).join(', ');
}

export function PresetsSheet({ top }: { top: boolean }) {
  void docVersion.value;
  const [sel, setSel] = useState<string>(P.BUILTIN_PRESETS[0].id);
  const [intensity, setIntensity] = useState(100);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [saveName, setSaveName] = useState('');
  useEffect(() => { void P.loadPresets(); }, []);
  const close = () => closeModal('presets');
  const saved = P.savedPresets.value;
  const all = [...P.BUILTIN_PRESETS, ...saved];
  const cur = all.find((p) => p.id === sel) ?? all[0];
  const layer = activeNode(activeTab.value);
  const canApply = !!layer && layer.type !== 'adjustment';
  const canSave = !!layer && layer.effects.length > 0;

  const doImport = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try { const n = P.importPresets(await f.text()); toast(`Imported ${n} ${n === 1 ? 'preset' : 'presets'}`); }
      catch (e) { toast(`Could not import: ${errorText(e)}`, 'error'); }
    };
    input.click();
  };
  const doExport = async (list: P.Preset[], name: string) => {
    try { await saveAs(new Blob([P.exportJson(list)], { type: 'application/json' }), name, 'PhotoChop presets', { 'application/json': ['.json'] }); }
    catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) toast(errorText(e), 'error'); }
  };
  const remove = async (p: P.Preset) => {
    const ok = await confirmModal({ title: `Delete "${p.name}"?`, body: 'The preset is removed from this browser. Layers that used it keep their effects.', confirmLabel: 'Delete preset', danger: true });
    if (ok) { P.deletePreset(p.id); setSel(P.BUILTIN_PRESETS[0].id); }
  };

  return (
    <Modal
      title="Photo presets" onCancel={close} top={top} variant="sheet" width={640} testid="presets-sheet" placement="side"
      footer={<>
        <Button variant="small" onClick={doImport} {...tip('Import', 'Adds presets from a .json file exported by PhotoChop')}>Import...</Button>
        <Button variant="small" disabled={!saved.length} onClick={() => void doExport(saved, 'photochop-presets.json')} {...tip('Export', 'Saves your own presets to a .json file to keep or share')}>Export all</Button>
        <span class="spacer" />
        <Button onClick={close}>Close</Button>
        <Button variant="primary" disabled={!canApply} data-testid="preset-apply" onClick={() => { if (cur && P.applyPreset(cur, intensity / 100)) toast(`Applied ${cur.name}`); }}>Apply to layer</Button>
      </>}
    >
      <div class="preset-grid">
        <div class="preset-list" role="listbox" aria-label="Presets" data-testid="preset-list">
          {all.map((p) => (
            <div key={p.id} role="option" aria-selected={p.id === cur?.id} class={`preset-item${p.id === cur?.id ? ' on' : ''}`} data-testid="preset-item" data-name={p.name}>
              {renaming === p.id ? (
                <input
                  class="field" defaultValue={p.name} aria-label="Preset name" ref={(el) => el?.focus()}
                  onKeyDown={(e) => { if (e.key === 'Enter') { P.renamePreset(p.id, (e.currentTarget as HTMLInputElement).value); setRenaming(null); } if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }}
                  onBlur={(e) => { P.renamePreset(p.id, (e.currentTarget as HTMLInputElement).value); setRenaming(null); }}
                />
              ) : (
                <button type="button" class="preset-pick" onClick={() => setSel(p.id)} onDblClick={() => { if (!p.builtin) setRenaming(p.id); }}>
                  <span class="preset-name">{p.name}</span>
                  <span class="preset-sum">{p.builtin ? summary(p) : `Yours: ${summary(p)}`}</span>
                </button>
              )}
            </div>
          ))}
        </div>
        <div class="preset-side">
          {cur && (
            <>
              <h3 class="preset-title">{cur.name}</h3>
              <p class="muted">{summary(cur)}. Each becomes a live effect you can edit, turn off or delete.</p>
              <div class="fx-param">
                <span class="fx-param-label" {...tip('Intensity', 'Scales the amount of every effect in the preset; 50% gives half the look')}>Intensity</span>
                <span class="fx-param-ctl">
                  <ParamSlider value={intensity} min={0} max={200} step={1} label="Intensity" drag={{ begin: () => 'preset', end: () => {} }} onInput={(v) => setIntensity(v)} testid="preset-intensity" />
                  <NumberField label="Intensity value" value={intensity} min={0} max={200} unit="%" onChange={setIntensity} />
                </span>
              </div>
              {!cur.builtin && (
                <div class="preset-acts">
                  <Button variant="small" onClick={() => setRenaming(cur.id)}>Rename</Button>
                  <Button variant="small" onClick={() => void doExport([cur], `${cur.name}.json`)}>Export</Button>
                  <Button variant="small" onClick={() => void remove(cur)} data-testid="preset-delete">Delete</Button>
                </div>
              )}
              {!canApply && <p class="fx-note">Select a layer to apply a preset to.</p>}
            </>
          )}
          <div class="preset-save">
            <h3 class="preset-title">Save current</h3>
            <p class="muted">{canSave ? `Keeps the ${layer!.effects.length} ${layer!.effects.length === 1 ? 'effect' : 'effects'} on ${layer!.name} as a preset.` : 'Add effects to a layer first; this saves its whole stack.'}</p>
            <span class="inline">
              <input class="field" placeholder="Preset name" aria-label="New preset name" value={saveName} data-testid="preset-save-name" onInput={(e) => setSaveName((e.currentTarget as HTMLInputElement).value)} />
              <Button variant="small" disabled={!canSave} data-testid="preset-save" onClick={() => { const p = P.saveCurrent(saveName); if (p) { setSel(p.id); setSaveName(''); toast(`Saved ${p.name}`); } }}>Save</Button>
            </span>
          </div>
        </div>
      </div>
    </Modal>
  );
}
