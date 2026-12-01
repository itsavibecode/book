// One effect in the Inspector stack: drag handle, switch, name with its describe() text, amount,
// menu; clicking the name opens the controls in place (a registered editor, else generated).
import { useMemo, useRef, useState } from 'preact/hooks';
import { getEffect, type AnyNode, type Effect, type EffectDefinition, type EffectValue } from '@/engine';
import * as F from '@/app/effectOps';
import { docVersion, type DocTab } from '@/app/state';
import { Icon } from '../icons';
import { NumberField } from '../primitives/controls';
import { PopupMenu, type MenuEntry } from '../primitives/PopupMenu';
import { tip } from '../primitives/Tooltip';
import { getEditor } from './editors';
import { GeneratedControls, ParamSlider, type Drag, type ParamProps } from './ParamControls';

/** Drag helpers bound to one tab (interactive quality while a pointer is down). */
export function dragFor(tab: DocTab): Drag {
  return { begin: () => { F.beginInteractive(tab); return F.newMergeKey('fx-drag'); }, end: () => F.endInteractive(tab) };
}

/** The body of an effect: its editor when one is registered, otherwise the generated controls. */
export function EffectBody({ tab, node, effect, def }: { tab: DocTab; node: AnyNode; effect: Effect; def: EffectDefinition }) {
  void docVersion.value;
  const drag = dragFor(tab);
  const patch = (params: Record<string, EffectValue>, mergeKey?: string) => F.updateEffect(tab, node.id, effect.id, { params }, mergeKey);
  const p: ParamProps = { tab, nodeId: node.id, effect, def, drag, patch };
  const pRef = useRef(p);
  pRef.current = p;
  // Stable component identity, so an editor re-rendering does not remount the generated controls.
  const Generated = useMemo(() => ({ only, skip }: { only?: string[]; skip?: string[] }) => <GeneratedControls p={pRef.current} only={only} skip={skip} />, []);
  const ed = getEditor(def.editor);
  if (ed) {
    const E = ed.component;
    return (
      <>
        <E tab={tab} nodeId={node.id} effect={effect} def={def} patch={patch} beginDrag={drag.begin} endDrag={drag.end} Generated={Generated} />
        {ed.placement === 'above' && <GeneratedControls p={p} />}
      </>
    );
  }
  const has = def.params.length > 0;
  return has ? <GeneratedControls p={p} /> : <p class="fx-note">No settings. Amount blends it with the original.</p>;
}

/** Amount (adjust and filter) or opacity (styles), as a slider row at the top of the body. */
export function AmountRow({ tab, node, effect, style }: { tab: DocTab; node: AnyNode; effect: Effect; style: boolean }) {
  const label = style ? 'Opacity' : 'Amount';
  const pct = Math.round(effect.amount * 100);
  const set = (v: number, key?: string) => F.updateEffect(tab, node.id, effect.id, { amount: v / 100 }, key);
  return (
    <div class="fx-param">
      <span class="fx-param-label" {...tip(label, style ? 'How strong this style is; it never changes the layer itself' : 'Mixes the result with the picture before this effect; 50% gives half the strength', undefined, 'left')}>{label}</span>
      <span class="fx-param-ctl">
        <ParamSlider value={pct} min={0} max={100} step={1} label={label} drag={dragFor(tab)} onInput={(v, k) => set(v, k)} testid="fx-amount-slider" />
        <NumberField label={`${label} value`} value={pct} min={0} max={100} unit="%" onChange={(v) => set(v)} />
      </span>
    </div>
  );
}

export interface RowProps {
  tab: DocTab; node: AnyNode; effect: Effect;
  dropHint: 'above' | 'below' | null;
  onHandleDown(e: PointerEvent): void;
  onKeyMove(dir: -1 | 1): void;
}

export function EffectRow({ tab, node, effect, dropHint, onHandleDown, onKeyMove }: RowProps) {
  void docVersion.value;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const def = getEffect(effect.type);
  const open = F.openEffectId.value === effect.id;
  if (!def) return null;
  const style = def.kind === 'style';
  const unknown = def.category === 'Unknown';
  let text = '';
  try { text = def.describe(effect.params); } catch { text = ''; }
  const canDuplicate = !style || !!def.multiple;
  const entries: MenuEntry[] = [
    { label: 'Duplicate', disabled: !canDuplicate, run: () => F.duplicateEffect(tab, node.id, effect.id), testid: 'fx-menu-duplicate' },
    { label: 'Copy effects', run: () => F.copyEffects(node.id) },
    { label: 'Reset', disabled: unknown, run: () => F.resetEffect(tab, node.id, effect.id), testid: 'fx-menu-reset' },
    { kind: 'sep' },
    { label: 'Delete', danger: true, run: () => F.removeEffect(tab, node.id, effect.id), testid: 'fx-menu-delete' },
  ];
  return (
    <div
      class={`fx-row${open ? ' open' : ''}${effect.enabled ? '' : ' off'}${dropHint ? ` drop-${dropHint}` : ''}`}
      data-testid="fx-row" data-effect-type={effect.type} data-effect-id={effect.id}
    >
      <div class="fx-row-head">
        <button
          type="button" class="fx-handle" aria-label={`Reorder ${def.name}`} data-testid="fx-handle"
          onPointerDown={onHandleDown}
          onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); onKeyMove(e.key === 'ArrowUp' ? -1 : 1); } }}
          {...tip('Drag to reorder', style ? 'Repeated styles: the one higher in the list is drawn on top. Arrow keys move it too' : 'Effects run from the top down, so order changes the result. Arrow keys move it too', undefined, 'left')}
        >
          <Icon name="drag" size={16} />
        </button>
        <label class="fx-switch" {...tip(effect.enabled ? `Turn ${def.name.toLowerCase()} off` : `Turn ${def.name.toLowerCase()} on`, 'Hides the effect without losing its settings')}>
          <input
            type="checkbox" checked={effect.enabled} aria-label={`${def.name} on`} data-testid="fx-enabled"
            onChange={(e) => F.updateEffect(tab, node.id, effect.id, { enabled: (e.currentTarget as HTMLInputElement).checked })}
          />
          <span class="sw" aria-hidden="true" />
        </label>
        <button
          type="button" class="fx-row-name" aria-expanded={open} data-testid="fx-open"
          onClick={() => { F.openEffectId.value = open ? null : effect.id; }}
          {...tip(def.name, unknown ? 'This file uses an effect this version does not know; it is kept as it is' : def.summary)}
        >
          <span class="fx-name">{def.name}</span>
          {text && <span class="fx-desc">{text}</span>}
        </button>
        <NumberField label={`${def.name} ${style ? 'opacity' : 'amount'}`} value={Math.round(effect.amount * 100)} min={0} max={100} unit="%" onChange={(v) => F.updateEffect(tab, node.id, effect.id, { amount: v / 100 })} />
        <button
          type="button" class="ib sm fx-more" aria-label={`${def.name} actions`} aria-haspopup="menu" data-testid="fx-menu"
          onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 180, y: r.bottom + 4 }); }}
        >
          <Icon name="more" size={16} />
        </button>
      </div>
      {open && !unknown && (
        <div class="fx-body" data-testid="fx-body">
          <AmountRow tab={tab} node={node} effect={effect} style={style} />
          <EffectBody tab={tab} node={node} effect={effect} def={def} />
        </div>
      )}
      {menu && <PopupMenu x={menu.x} y={menu.y} label={`${def.name} actions`} entries={entries} onClose={() => setMenu(null)} minWidth={180} />}
    </div>
  );
}
