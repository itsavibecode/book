// The Inspector's Effects and Styles sections for the active layer. Index 0 of the layer's list
// is at the top. Rows reorder by dragging the handle (pointer events, so touch works) or with
// the arrow keys on the handle.
import { useRef, useState } from 'preact/hooks';
import { getEffect, type AnyNode, type Effect } from '@/engine';
import * as F from '@/app/effectOps';
import { docVersion, type DocTab } from '@/app/state';
import { Icon } from '../icons';
import { tip } from '../primitives/Tooltip';
import { AddEffectPopover } from './AddEffect';
import { EffectRow } from './EffectRow';

/** Final index in node.effects for moving `id` to slot `slot` (0..len) of its section list. */
function globalIndex(all: Effect[], section: Effect[], id: string, slot: number): number {
  const rest = all.filter((e) => e.id !== id);
  const others = section.filter((e) => e.id !== id);
  const from = section.findIndex((e) => e.id === id);
  const s = slot > from ? slot - 1 : slot;
  if (s >= others.length) return others.length ? rest.indexOf(others[others.length - 1]) + 1 : rest.length;
  return rest.indexOf(others[s]);
}

export function EffectStack({ tab, node, styles }: { tab: DocTab; node: AnyNode; styles: boolean }) {
  // The node object is mutated in place by commands, so subscribe to document changes explicitly.
  void docVersion.value;
  const [adding, setAdding] = useState<DOMRect | null>(null);
  const [drop, setDrop] = useState<{ id: string; slot: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const all = node.effects;
  const list = all.filter((e) => F.isStackKind(getEffect(e.type), styles));
  const title = styles ? 'Styles' : 'Effects';

  const move = (id: string, slot: number) => {
    const from = list.findIndex((e) => e.id === id);
    if (from < 0 || slot === from || slot === from + 1) return;
    F.moveEffect(tab, node.id, id, globalIndex(all, list, id, slot));
  };

  const onHandleDown = (id: string) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const slotAt = (y: number): number => {
      const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>(':scope > .fx-row') ?? []);
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i].querySelector<HTMLElement>('.fx-row-head')!.getBoundingClientRect();
        if (y < r.top + r.height / 2) return i;
      }
      return rows.length;
    };
    let moved = false;
    const y0 = e.clientY;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientY - y0) < 4) return;
      moved = true;
      setDrop({ id, slot: slotAt(ev.clientY) });
    };
    const up = (ev: PointerEvent) => {
      handle.removeEventListener('pointermove', mv);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', cancel);
      setDrop(null);
      if (moved) move(id, slotAt(ev.clientY));
    };
    const cancel = () => { handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', cancel); setDrop(null); };
    handle.addEventListener('pointermove', mv);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', cancel);
  };

  const hint = (i: number, id: string): 'above' | 'below' | null => {
    if (!drop || drop.id === id) return null;
    if (drop.slot === i) return 'above';
    if (drop.slot === list.length && i === list.length - 1) return 'below';
    return null;
  };

  const onCount = list.filter((e) => e.enabled).length;
  return (
    <section class="fx-stack" aria-label={title} data-testid={styles ? 'fx-styles' : 'fx-effects'}>
      <div class="ph fx-head">
        <h3 class="ph-title">{title}</h3>
        {list.length > 0 && <span class="caption tabular">{onCount === list.length ? list.length : `${onCount} of ${list.length} on`}</span>}
        <span class="spacer" />
        <button
          type="button" class="btn small fx-add" data-testid={styles ? 'add-style' : 'add-effect'}
          onClick={(e) => setAdding((e.currentTarget as HTMLElement).getBoundingClientRect())}
          {...tip(styles ? 'Add style' : 'Add effect', styles ? 'Shadows, glows, strokes and overlays drawn from the layer\'s shape, always editable' : 'Adjustments and filters that change this layer live; its pixels stay as they are', undefined, 'left')}
        >
          <Icon name="plus" size={16} />
          <span>{styles ? 'Add style' : 'Add effect'}</span>
        </button>
      </div>
      <div ref={listRef} class="fx-list">
        {list.length === 0 && (
          <p class="fx-empty">{styles ? 'No styles. A style follows the layer\'s shape and stays editable.' : 'No effects. Effects change how this layer looks without touching its pixels.'}</p>
        )}
        {list.map((e, i) => (
          <EffectRow
            key={e.id} tab={tab} node={node} effect={e} dropHint={hint(i, e.id)}
            onHandleDown={onHandleDown(e.id)}
            onKeyMove={(dir) => { const from = list.indexOf(e); const to = from + dir; if (to >= 0 && to < list.length) move(e.id, dir < 0 ? to : to + 1); }}
          />
        ))}
      </div>
      {adding && (
        <AddEffectPopover
          anchor={adding} mode={styles ? 'style' : 'effect'} node={node} onClose={() => setAdding(null)}
          onPick={(type) => F.addEffect(tab, node.id, type)}
        />
      )}
    </section>
  );
}
