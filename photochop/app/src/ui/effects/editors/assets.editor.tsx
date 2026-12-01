// Pattern picker (built-in tiles, the document's own, import an image) and the lookup table
// list used by Colour lookup and by any LUT param (load a .cube file, pick one, delete one the
// document no longer needs).
import {
  builtinPatterns, commands as cmds, newId, type Asset, type Command, type DocumentLike, type EffectValue,
} from '@/engine';
import { patternAsset } from '@/app/effectOps';
import { docVersion, toast, type DocTab } from '@/app/state';
import { errorText } from '@/app/util';
import { Icon } from '../../icons';
import { tip } from '../../primitives/Tooltip';
import { loadCube, swatchUrl } from '../pickers';
import { registerEditor, registerPicker, type AssetPickerProps, type EffectEditorProps } from './registry';
import './editors.css';

/** Longest side of an imported pattern tile; bigger images are scaled down to keep files small. */
const MAX_TILE = 1024;

/** How many effects and fills point at an asset id. */
function usesOf(doc: DocumentLike, id: string): number {
  let n = 0;
  const scan = (v: EffectValue | undefined) => { if (v && typeof v === 'object' && !Array.isArray(v) && (v as { asset?: unknown }).asset === id) n++; };
  for (const { node } of doc.flatten()) {
    const list = node.type === 'adjustment' ? [node.effect, ...node.effects] : node.effects;
    for (const e of list) for (const v of Object.values(e.params)) scan(v);
    if (node.type === 'fill' && node.fill.kind === 'pattern' && node.fill.asset === id) n++;
  }
  return n;
}

function push(tab: DocTab, label: string, steps: Array<Command | null | undefined>): boolean {
  const list = steps.filter((s): s is Command => !!s);
  if (!list.length) return false;
  try { tab.doc.history.push(list.length === 1 ? list[0] : cmds.batch(label, list)); return true; } catch (e) { toast(errorText(e), 'error'); return false; }
}

/** Reads an image file into a pattern asset (scaled so its longest side is at most MAX_TILE). */
function importPattern(tab: DocTab, setVia: ((id: string) => Command | null) | undefined, onDone: (id: string) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const bmp = await createImageBitmap(f);
      const k = Math.min(1, MAX_TILE / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d')!;
      g.drawImage(bmp, 0, 0, w, h);
      bmp.close();
      const asset: Asset = { id: newId(), kind: 'pattern', name: f.name.replace(/\.[^.]+$/, '') || 'Pattern', image: g.getImageData(0, 0, w, h) };
      if (push(tab, 'Import pattern', [cmds.putAsset(tab.doc, asset), setVia?.(asset.id)])) onDone(asset.id);
    } catch (e) { toast(`That image could not be read: ${errorText(e)}`, 'error'); }
  };
  input.click();
}

function PatternPicker({ tab, value, onChange, onClose, setVia }: AssetPickerProps) {
  void docVersion.value;
  const builtins = builtinPatterns();
  const own = Array.from(tab.doc.assets.values()).filter((a): a is Extract<Asset, { kind: 'pattern' }> => a.kind === 'pattern' && !builtins.some((b) => b.name === a.name));
  const current = value ? tab.doc.assets.get(value) : undefined;
  const pickBuiltin = (p: { name: string; image: ImageData }) => {
    const { id, put } = patternAsset(tab, p.name, p.image);
    if (!put) onChange(id);
    else {
      const via = setVia?.(id) ?? null;
      if (push(tab, 'Pattern', [put, via]) && !via) onChange(id);
    }
    onClose();
  };
  return (
    <div class="ge" data-testid="pattern-picker">
      <div class="fx-pop-title">Built-in</div>
      <div class="fx-swatches" role="listbox" aria-label="Built-in patterns">
        {builtins.map((p) => (
          <button key={p.name} type="button" role="option" aria-selected={current?.name === p.name} class={`fx-swatch checker${current?.name === p.name ? ' on' : ''}`}
            aria-label={p.name} data-testid="pattern-builtin" onClick={() => pickBuiltin(p)} {...tip(p.name)}>
            <img src={swatchUrl(p.image)} alt="" />
          </button>
        ))}
      </div>
      <div class="fx-pop-title">In this document</div>
      {own.length === 0 && <p class="fx-pop-note">None yet. Import any image to repeat it as a tile.</p>}
      {own.length > 0 && (
        <div class="fx-swatches" role="listbox" aria-label="Imported patterns">
          {own.map((a) => (
            <button key={a.id} type="button" role="option" aria-selected={a.id === value} class={`fx-swatch checker${a.id === value ? ' on' : ''}`}
              aria-label={a.name} data-testid="pattern-own" onClick={() => { onChange(a.id); onClose(); }} {...tip(a.name, `${a.image.width} x ${a.image.height} px tile`)}>
              <img src={swatchUrl(a.image)} alt="" />
            </button>
          ))}
        </div>
      )}
      <div class="ge-acts">
        <button type="button" class="btn small" data-testid="pattern-import" onClick={() => importPattern(tab, setVia, (id) => { if (!setVia) onChange(id); onClose(); })}
          {...tip('Import image', `Uses any picture as a repeating tile; images over ${MAX_TILE} px are scaled down`)}>Import image...</button>
      </div>
    </div>
  );
}

/** The document's lookup tables as a pick list with delete buttons, plus Load .cube file. */
function LutList({ tab, value, onPick, setVia, ownUses }: {
  tab: DocTab; value: string; onPick(id: string): void; setVia(id: string): Command | null;
  /** References to the current table that belong to the effect being edited (they go away with it). */
  ownUses: number;
}) {
  void docVersion.value;
  const luts = Array.from(tab.doc.assets.values()).filter((a): a is Extract<Asset, { kind: 'lut' }> => a.kind === 'lut');
  const del = (a: Extract<Asset, { kind: 'lut' }>) => {
    const mine = a.id === value ? ownUses : 0;
    const others = usesOf(tab.doc, a.id) - mine;
    if (others > 0) { toast(`"${a.name}" is still used by ${others === 1 ? 'another effect' : `${others} other effects`}; remove those first`); return; }
    const clear = a.id === value ? setVia('') : null;
    // One undo step: point away from the table, then delete it (removeAsset checks when it runs).
    let rm: Command | null = null;
    const step: Command = {
      label: 'Delete lookup table',
      do(d) { clear?.do(d); rm ??= cmds.removeAsset(d, a.id); rm.do(d); },
      undo(d) { rm?.undo(d); clear?.undo(d); },
    };
    push(tab, 'Delete lookup table', [step]);
  };
  return (
    <div class="ed lut-ed" data-testid="lut-list">
      <div class="lut-list" role="radiogroup" aria-label="Lookup tables in this document">
        <div class="lut-item">
          <button type="button" role="radio" aria-checked={!value} class="lut-pick" onClick={() => onPick('')} {...tip('None', 'Leaves the colours as they are')}>
            <span class="lut-dot" aria-hidden="true" /><span>None</span>
          </button>
        </div>
        {luts.map((a) => (
          <div key={a.id} class="lut-item" data-testid="lut-item">
            <button type="button" role="radio" aria-checked={a.id === value} class="lut-pick" onClick={() => onPick(a.id)} {...tip(a.name, `${a.size} x ${a.size} x ${a.size} table`)}>
              <span class="lut-dot" aria-hidden="true" /><span>{a.name}</span>
            </button>
            <button type="button" class="ib sm ed-ib" aria-label={`Delete ${a.name}`} data-testid="lut-delete" onClick={() => del(a)} {...tip('Delete table', 'Removes it from this document; refused while another effect still uses it')}>
              <Icon name="trash" size={16} />
            </button>
          </div>
        ))}
      </div>
      {luts.length === 0 && <p class="ed-note">No tables yet. Load a .cube file exported from a grading tool or a camera maker.</p>}
      <div class="ed-row">
        <button type="button" class="btn small" data-testid="lut-load" onClick={() => loadCube(tab, (id) => setVia(id))}
          {...tip('Load .cube file', 'Adds a 1D or 3D .cube lookup table to this document and uses it')}>Load .cube file...</button>
      </div>
    </div>
  );
}

function LutPicker({ tab, value, onChange, onClose, setVia }: AssetPickerProps) {
  const via = setVia ?? (() => null);
  return <LutList tab={tab} value={value} ownUses={value ? 1 : 0} setVia={via} onPick={(id) => { onChange(id); onClose(); }} />;
}

/** Colour lookup: the table is the whole effect, so the list sits in the row. */
function ColourLookupEditor({ tab, nodeId, effect, patch }: EffectEditorProps) {
  const v = effect.params.lut as { asset?: string } | undefined;
  const id = typeof v?.asset === 'string' ? v.asset : '';
  return (
    <LutList
      tab={tab} value={id} ownUses={id ? 1 : 0} onPick={(x) => patch({ lut: { asset: x } })}
      setVia={(x) => cmds.updateEffect(tab.doc, nodeId, effect.id, { params: { lut: { asset: x } } })}
    />
  );
}

registerPicker('pattern', PatternPicker);
registerPicker('lut', LutPicker);
registerEditor('lut', { component: ColourLookupEditor });
