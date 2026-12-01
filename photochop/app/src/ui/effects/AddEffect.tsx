// "+ Add effect" search: every usable effect grouped by category with its one-line summary.
// Up / Down move, Enter adds, Escape closes. Used for effects, styles and adjustment layers.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { AnyNode, EffectDefinition } from '@/engine';
import { definitions } from '@/app/effectOps';
import { getEditor } from './editors';
import { generatable } from './ParamControls';
import { Popover } from './Popover';

export type AddMode = 'effect' | 'style' | 'adjustmentLayer';

const ORDER = ['Tone', 'Colour', 'Blur', 'Sharpen', 'Noise', 'Pixelate', 'Stylise', 'Distort', 'Lens', 'Layer style'];

/** An effect is offered only when the UI can edit it: a registered editor, generated controls, or no settings at all. */
export function usable(def: EffectDefinition): boolean {
  if (def.category === 'Unknown') return false;
  if (getEditor(def.editor)) return true;
  return def.params.length === 0 || def.params.some(generatable);
}

export function effectChoices(mode: AddMode): EffectDefinition[] {
  // Liquify paints a layer's own pixels, so it cannot be an adjustment layer.
  const list = definitions(mode === 'style' ? ['style'] : ['adjust', 'filter']).filter((d) => usable(d) && !(mode === 'adjustmentLayer' && d.editor === 'liquify'));
  const rank = (c: string) => { const i = ORDER.indexOf(c); return i < 0 ? ORDER.length : i; };
  return list.sort((a, b) => rank(a.category) - rank(b.category) || a.name.localeCompare(b.name));
}

export function AddEffectPopover({ anchor, mode, node, onPick, onClose }: {
  anchor: DOMRect; mode: AddMode; node?: AnyNode | null; onPick(type: string): void; onClose(): void;
}) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = effectChoices(mode);
  const hits = all.filter((d) => {
    const hay = `${d.name} ${d.category} ${d.summary} ${d.type}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  // Single-instance styles already on the layer cannot be added twice.
  const taken = (d: EffectDefinition) => d.kind === 'style' && !d.multiple && !!node?.effects.some((e) => e.type === d.type);
  const pickable = hits.filter((d) => !taken(d));
  const cur = pickable[Math.min(active, pickable.length - 1)];
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('.fx-add-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [active, q]);
  const pick = (d: EffectDefinition) => { onClose(); onPick(d.type); };
  const title = mode === 'style' ? 'Add style' : mode === 'adjustmentLayer' ? 'New adjustment layer' : 'Add effect';
  let lastCat = '';
  return (
    <Popover anchor={anchor} onClose={onClose} label={title} width={340} testid="fx-add-pop">
      <input
        ref={input} class="field fx-add-search" type="search" placeholder={mode === 'style' ? 'Search styles' : 'Search adjustments and filters'}
        aria-label={`${title}: search`} value={q} data-testid="fx-add-search"
        onInput={(e) => { setQ((e.currentTarget as HTMLInputElement).value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(pickable.length - 1, i + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
          else if (e.key === 'Enter' && cur) { e.preventDefault(); pick(cur); }
        }}
      />
      <div ref={listRef} class="fx-add-list" role="listbox" aria-label={title}>
        {hits.length === 0 && <p class="fx-pop-note">Nothing matches "{q}".</p>}
        {hits.map((d) => {
          const head = d.category !== lastCat ? d.category : '';
          lastCat = d.category;
          const off = taken(d);
          return (
            <div key={d.type} role="presentation">
              {head && <div class="fx-add-cat">{head}</div>}
              <button
                type="button" role="option" aria-selected={d === cur} disabled={off} data-testid={`fx-add-${d.type}`}
                class={`fx-add-item${d === cur ? ' active' : ''}`}
                onPointerEnter={() => { if (!off) setActive(pickable.indexOf(d)); }} onClick={() => pick(d)}
              >
                <span class="fx-add-name">{d.name}</span>
                <span class="fx-add-sum">{off ? 'Already on this layer' : d.summary}</span>
              </button>
            </div>
          );
        })}
      </div>
    </Popover>
  );
}
