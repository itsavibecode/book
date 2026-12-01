// Gradient chip and asset chip (pattern, LUT) used by the generated controls and fill layers.
// A registered picker (editors/registry.ts) opens in the popover when there is one; otherwise
// the popover offers the built-in presets and the few settings a preset needs.
import { useState } from 'preact/hooks';
import {
  builtinPatterns, commands as cmds, defaultGradients, gradientCss, newId, parseCubeLut, renderPatternSwatch,
  type Asset, type GradientDef,
} from '@/engine';
import { patternAsset } from '@/app/effectOps';
import { toast, type DocTab } from '@/app/state';
import { errorText } from '@/app/util';
import { NumberField, Select, Toggle } from '../primitives/controls';
import { tip } from '../primitives/Tooltip';
import { Popover } from './Popover';
import { getAssetPicker, getGradientPicker, type AssetKind } from './editors';

const swatchUrls = new WeakMap<ImageData, string>();

/** A small data URL of an image (pattern swatches), cached per ImageData. */
export function swatchUrl(img: ImageData, size = 32): string {
  const hit = swatchUrls.get(img);
  if (hit) return hit;
  let url = '';
  try {
    const sw = renderPatternSwatch(img, size, size, 1, 0);
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    c.getContext('2d')!.putImageData(sw, 0, 0);
    url = c.toDataURL();
  } catch { url = ''; }
  swatchUrls.set(img, url);
  return url;
}

function cssOfGradient(def: GradientDef): string {
  try { return gradientCss(def); } catch { return 'transparent'; }
}

const TYPES: Array<[GradientDef['type'], string]> = [['linear', 'Linear'], ['radial', 'Radial'], ['angle', 'Angle'], ['reflected', 'Reflected'], ['diamond', 'Diamond']];

export function GradientChip({ tab, value, onChange, beginDrag, endDrag, label, testid }: {
  tab: DocTab; value: GradientDef; onChange(g: GradientDef, mergeKey?: string): void; beginDrag(): string; endDrag(): void; label: string; testid?: string;
}) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const Picker = getGradientPicker();
  const close = () => setAt(null);
  return (
    <>
      <button
        type="button" class="fx-grad-chip checker" aria-label={label} aria-haspopup="dialog" data-testid={testid}
        onClick={(e) => setAt((e.currentTarget as HTMLElement).getBoundingClientRect())} {...tip(label, 'Click to pick a gradient or change its type and angle')}
      >
        <span style={{ background: cssOfGradient(value) }} />
      </button>
      {at && (
        <Popover anchor={at} onClose={close} label={label} width={Picker ? 360 : 280} testid="gradient-pop">
          {Picker ? <Picker tab={tab} value={value} onChange={onChange} beginDrag={beginDrag} endDrag={endDrag} onClose={close} label={label} /> : (
            <>
              <div class="fx-pop-title">Presets</div>
              <div class="fx-swatches" role="listbox" aria-label="Gradient presets">
                {defaultGradients().map((g) => (
                  <button
                    key={g.name} type="button" role="option" aria-selected={false} class="fx-swatch checker" aria-label={g.name}
                    onClick={() => onChange({ ...structuredClone(g.gradient), type: value.type, angle: value.angle, scale: value.scale, reverse: value.reverse })} {...tip(g.name)}
                  >
                    <span style={{ background: cssOfGradient(g.gradient) }} />
                  </button>
                ))}
              </div>
              <div class="fx-pop-grid">
                <span>Type</span>
                <Select<GradientDef['type']> label="Gradient type" value={value.type} options={TYPES} width={120} onChange={(t) => onChange({ ...value, type: t })} />
                <span>Angle</span>
                <NumberField label="Gradient angle" value={value.angle} min={-180} max={180} unit="°" onChange={(v) => onChange({ ...value, angle: v })} />
                <span {...tip('Scale', 'How far the gradient stretches across the layer; above 100% its ends fall outside')}>Scale</span>
                <NumberField label="Gradient scale" value={Math.round(value.scale * 100)} min={10} max={150} unit="%" onChange={(v) => onChange({ ...value, scale: v / 100 })} />
                <span />
                <Toggle label="Reverse" checked={value.reverse} onChange={(v) => onChange({ ...value, reverse: v })} why="Swaps the two ends without editing the colours" />
              </div>
            </>
          )}
        </Popover>
      )}
    </>
  );
}

function assetsOf(tab: DocTab, kind: AssetKind): Asset[] {
  return Array.from(tab.doc.assets.values()).filter((a) => a.kind === kind);
}

export function assetName(tab: DocTab, id: string): string | null {
  return id ? tab.doc.assets.get(id)?.name ?? null : null;
}

/** Reads a .cube file, stores it in the document as one undo step with `then`, and returns its id. */
export function loadCube(tab: DocTab, then: (id: string) => ReturnType<typeof cmds.putAsset> | null): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.cube,text/plain';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const asset = parseCubeLut(await f.text(), f.name.replace(/\.cube$/i, ''));
      const id = asset.id || newId();
      const next = then(id);
      tab.doc.history.push(cmds.batch('Load lookup table', [cmds.putAsset(tab.doc, { ...asset, id } as Asset), ...(next ? [next] : [])]));
    } catch (e) { toast(errorText(e), 'error'); }
  };
  input.click();
}

export function AssetChip({ tab, kind, value, onChange, label, testid, setVia }: {
  tab: DocTab; kind: AssetKind; value: string; onChange(id: string): void; label: string; testid?: string;
  /** Builds the command that writes the id, so a new asset and its use are one undo step. */
  setVia(id: string): ReturnType<typeof cmds.putAsset> | null;
}) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const Picker = getAssetPicker(kind);
  const close = () => setAt(null);
  const current = value ? tab.doc.assets.get(value) : undefined;
  const name = current?.name ?? (kind === 'lut' ? 'No table loaded' : 'None');
  const pickBuiltin = (p: { name: string; image: ImageData }) => {
    const { id, put } = patternAsset(tab, p.name, p.image);
    if (!put) { onChange(id); return; }
    const next = setVia(id);
    try { tab.doc.history.push(cmds.batch('Pattern', [put, ...(next ? [next] : [])])); } catch (e) { toast(errorText(e), 'error'); }
  };
  return (
    <>
      <button
        type="button" class="fx-asset-chip" aria-label={`${label}: ${name}`} aria-haspopup="dialog" data-testid={testid}
        onClick={(e) => setAt((e.currentTarget as HTMLElement).getBoundingClientRect())}
        {...tip(label, kind === 'lut' ? 'Choose a loaded lookup table or load a .cube file' : 'Choose the tile to repeat')}
      >
        {current?.kind === 'pattern' && <img class="fx-asset-thumb checker" src={swatchUrl(current.image, 24)} alt="" />}
        <span class="fx-asset-name">{name}</span>
      </button>
      {at && (
        <Popover anchor={at} onClose={close} label={label} width={Picker ? 360 : 280} testid="asset-pop">
          {Picker ? <Picker tab={tab} kind={kind} value={value} onChange={(id) => { onChange(id); }} onClose={close} label={label} setVia={setVia} /> : kind === 'pattern' ? (
            <>
              <div class="fx-pop-title">Patterns</div>
              <div class="fx-swatches" role="listbox" aria-label="Patterns">
                {builtinPatterns().map((p) => (
                  <button key={p.name} type="button" role="option" aria-selected={current?.name === p.name} class={`fx-swatch checker${current?.name === p.name ? ' on' : ''}`} aria-label={p.name} onClick={() => { pickBuiltin(p); close(); }} {...tip(p.name)}>
                    <img src={swatchUrl(p.image)} alt="" />
                  </button>
                ))}
                {assetsOf(tab, 'pattern').filter((a) => !builtinPatterns().some((p) => p.name === a.name)).map((a) => a.kind === 'pattern' && (
                  <button key={a.id} type="button" role="option" aria-selected={a.id === value} class={`fx-swatch checker${a.id === value ? ' on' : ''}`} aria-label={a.name} onClick={() => { onChange(a.id); close(); }} {...tip(a.name)}>
                    <img src={swatchUrl(a.image)} alt="" />
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <div class="fx-pop-title">Lookup tables in this document</div>
              {assetsOf(tab, 'lut').length === 0 && <p class="fx-pop-note">None yet. Load a .cube file exported from a grading tool.</p>}
              <div class="fx-pop-list">
                {assetsOf(tab, 'lut').map((a) => (
                  <button key={a.id} type="button" class={`menu-item${a.id === value ? ' on' : ''}`} onClick={() => { onChange(a.id); close(); }}>{a.name}</button>
                ))}
              </div>
              <button type="button" class="btn small" onClick={() => { close(); loadCube(tab, setVia); }}>Load .cube file...</button>
            </>
          )}
        </Popover>
      )}
    </>
  );
}
