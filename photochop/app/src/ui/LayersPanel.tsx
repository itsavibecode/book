// Layers panel: toolbar, filter, the layer tree with multi-select, drag to reorder / reparent,
// and a context menu for everything else.
import { useEffect, useRef, useState } from 'preact/hooks';
import { commands as cmds, type AnyNode, type NodeId } from '@/engine';
import { shortcutOf } from '@/app/commands';
import { selectLayer, setActiveNode } from '@/app/docs';
import * as L from '@/app/layerOps';
import { activeTab, docVersion, renameRequest, toast, type DocTab } from '@/app/state';
import { errorText } from '@/app/util';
import { IconButton } from './primitives/controls';
import { PopupMenu, type MenuEntry } from './primitives/PopupMenu';
import { LayerRow } from './LayerRow';
import * as F from '@/app/effectOps';
import { AddEffectPopover } from './effects/AddEffect';
import { LayerBlendStrip } from './effects/BlendSelect';


interface Row { node: AnyNode; depth: number }

function visibleRows(tab: DocTab, filter: string): Row[] {
  const all = tab.doc.flatten();
  const f = filter.trim().toLowerCase();
  if (f) return all.filter((r) => r.node.name.toLowerCase().includes(f)).map((r) => ({ node: r.node, depth: 0 }));
  const out: Row[] = [];
  let skipDepth = Infinity;
  for (const r of all) {
    if (r.depth > skipDepth) continue;
    skipDepth = Infinity;
    out.push({ node: r.node, depth: r.depth });
    if (r.node.type === 'group' && !r.node.expanded) skipDepth = r.depth;
  }
  return out;
}

function isDescendant(tab: DocTab, id: NodeId, maybeAncestor: NodeId): boolean {
  for (let p = tab.doc.parentOf(id); p && p !== tab.doc.root; p = tab.doc.parentOf(p.id)) if (p.id === maybeAncestor) return true;
  return false;
}

export function LayersPanel() {
  void docVersion.value;
  const tab = activeTab.value;
  const [filter, setFilter] = useState('');
  const [drag, setDrag] = useState<{ id: NodeId; over: NodeId | null; pos: 'above' | 'below' | 'into' | null } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: NodeId } | null>(null);
  const [addAt, setAddAt] = useState<DOMRect | null>(null);
  const [adjAt, setAdjAt] = useState<DOMRect | null>(null);
  const suppressClick = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const press = useRef<null | { id: NodeId; x: number; y: number; touch: boolean; timer: ReturnType<typeof setTimeout> | null; started: boolean; long: boolean; off(): void }>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  // While a touch drag runs, stop the list from scrolling under the finger.
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const tm = (e: TouchEvent) => { if (press.current?.started) e.preventDefault(); };
    el.addEventListener('touchmove', tm, { passive: false });
    return () => el.removeEventListener('touchmove', tm);
  }, [tab]);
  if (!tab) return null;
  const doc = tab.doc;
  const rows = visibleRows(tab, filter);
  const active = L.activeNode(tab);

  const onDrop = (id: NodeId, target: AnyNode, pos: 'above' | 'below' | 'into') => {
    if (id === target.id || isDescendant(tab, target.id, id)) return;
    const src = doc.getNode(id);
    if (!src) return;
    const parentNode = pos === 'into' && target.type === 'group' ? target : doc.parentOf(target.id);
    if (!parentNode) return;
    let index = pos === 'into' ? parentNode.children.length : doc.indexOf(target.id) + (pos === 'above' ? 1 : 0);
    const srcParent = doc.parentOf(id);
    if (srcParent === parentNode && doc.indexOf(id) < index) index -= 1;
    const parentId = parentNode === doc.root ? null : parentNode.id;
    try {
      doc.history.push(cmds.moveNode(doc, id, parentId, index));
    } catch (e) { toast(errorText(e), 'error'); }
  };

  /** Row under a client point and where in it (above / below / into a group). */
  const overAt = (x: number, y: number): { node: AnyNode; pos: 'above' | 'below' | 'into' } | null => {
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('.layer-row');
    const id = el?.dataset.nodeId;
    const node = id ? doc.getNode(id) : undefined;
    if (!el || !node) return null;
    const r = el.getBoundingClientRect();
    const f = (y - r.top) / r.height;
    return { node, pos: node.type === 'group' && f > 0.28 && f < 0.72 ? 'into' : f < 0.5 ? 'above' : 'below' };
  };

  // Reordering: a mouse drag starts after 4 px; on touch a long press starts it (lifting without
  // moving opens the row menu instead), so a plain swipe still scrolls the list.
  const onPress = (node: AnyNode, e: PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input')) return;
    // Alt-click on the line between two layers clips the upper one to the lower one (Photoshop).
    if (e.altKey && !(e.target as HTMLElement).closest('.mask-wrap, .thumb-wrap')) {
      const el = (e.currentTarget as HTMLElement | null) ?? (e.target as HTMLElement).closest<HTMLElement>('.layer-row');
      const r = el?.getBoundingClientRect();
      if (r) {
        const f = (e.clientY - r.top) / r.height;
        const i = rows.findIndex((x) => x.node.id === node.id);
        const upper = f < 0.35 ? rows[i - 1]?.node : f > 0.65 ? node : null;
        const lower = f < 0.35 ? node : rows[i + 1]?.node;
        if (upper && lower && doc.parentOf(upper.id) === doc.parentOf(lower.id)) {
          e.preventDefault();
          suppressClick.current = true;
          F.toggleClip(upper.id);
          return;
        }
      }
    }
    press.current?.off();
    const touch = e.pointerType !== 'mouse';
    const p = { id: node.id, x: e.clientX, y: e.clientY, touch, timer: null as ReturnType<typeof setTimeout> | null, started: false, long: false, off: () => {} };
    const begin = () => { p.started = true; setDrag({ id: node.id, over: null, pos: null }); };
    if (touch) p.timer = setTimeout(() => { p.long = true; begin(); try { navigator.vibrate?.(8); } catch { /* optional */ } }, 450);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const dist = Math.hypot(ev.clientX - p.x, ev.clientY - p.y);
      if (!p.started) {
        if (!touch && dist > 4) begin();
        else if (touch && dist > 8) { finish(); return; }
        if (!p.started) return;
      }
      const o = overAt(ev.clientX, ev.clientY);
      const cur = dragRef.current;
      if (o && o.node.id !== p.id && (cur?.over !== o.node.id || cur?.pos !== o.pos)) setDrag({ id: p.id, over: o.node.id, pos: o.pos });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const wasLong = p.long && Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < 8;
      const cur = dragRef.current;
      const started = p.started;
      finish();
      if (wasLong) { setMenu({ x: ev.clientX, y: ev.clientY, id: p.id }); if (!doc.selectedIds.includes(p.id)) selectLayer(tab, p.id); return; }
      if (started && cur?.over && cur.pos) { const t = doc.getNode(cur.over); if (t) onDrop(p.id, t, cur.pos); }
    };
    const finish = () => {
      if (p.timer) clearTimeout(p.timer);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      if (press.current === p) press.current = null;
      setDrag(null);
    };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) finish(); };
    p.off = finish;
    press.current = p;
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
  };

  const menuFor = (n: AnyNode): MenuEntry[] => [
    { label: 'Rename', shortcut: shortcutOf('layer.rename'), run: () => { renameRequest.value = n.id; } },
    { label: 'Duplicate', shortcut: shortcutOf('layer.duplicate'), run: L.duplicateLayer },
    { label: 'Group', shortcut: shortcutOf('layer.group'), run: L.newGroup },
    { label: 'Merge down', shortcut: shortcutOf('layer.mergeDown'), disabled: n.type === 'group' || n.type === 'adjustment', run: L.mergeDown },
    { label: 'Rasterise', disabled: n.type === 'raster' || n.type === 'adjustment', run: () => L.rasterizeLayer(n.id) },
    { kind: 'sep' },
    { label: n.clip ? 'Release clipping mask' : 'Create clipping mask', shortcut: shortcutOf('layer.clip'), run: () => F.toggleClip(n.id), testid: 'menu-clip' },
    { label: 'Copy effects', disabled: !n.effects.length, run: () => F.copyEffects(n.id), testid: 'menu-copy-fx' },
    { label: 'Paste effects', disabled: !F.fxClipboard.value?.length, run: () => F.pasteEffects(n.id), testid: 'menu-paste-fx' },
    { label: 'Clear effects', disabled: !n.effects.length, run: () => F.clearEffects(n.id), testid: 'menu-clear-fx' },
    n.type === 'adjustment'
      ? { label: 'Apply adjustment layer', run: F.applyAdjustmentLayer }
      : { label: 'Flatten effects', disabled: !n.effects.length, run: F.flattenEffects },
    { kind: 'sep' },
    n.mask ? { label: n.maskEnabled ? 'Turn mask off' : 'Turn mask on', run: L.toggleMask } : { label: 'Add mask', run: () => L.addMask(false) },
    ...(n.mask ? [{ label: 'Delete mask', run: L.deleteMask } as MenuEntry] : doc.selection ? [{ label: 'Add mask from selection', run: () => L.addMask(true) } as MenuEntry] : []),
    { label: n.locked ? 'Unlock' : 'Lock', run: () => L.toggleLock(n.id) },
    { label: 'Hide others', run: () => L.hideOthers(n.id) },
    { label: 'Move up', shortcut: shortcutOf('layer.up'), run: () => L.moveLayer(1) },
    { label: 'Move down', shortcut: shortcutOf('layer.down'), run: () => L.moveLayer(-1) },
    { kind: 'sep' },
    { label: 'Delete', danger: true, run: L.deleteLayers },
  ];

  return (
    <section class="layers" aria-label="Layers" data-testid="layers-panel">
      <div class="ph">
        <h2 class="ph-title">Layers</h2>
        <span class="spacer" />
        <IconButton icon="plus" label="Add" why="A new pixel layer, group, mask, adjustment layer or fill layer" small testid="add-layer" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAddAt(r); }} />
        <IconButton icon="folder" label="New group" why="Groups keep related layers together; with layers selected, they go into the group" kbd={shortcutOf('layer.group')} small onClick={L.newGroup} />
        <IconButton icon="mask" label={doc.selection ? 'Add mask from selection' : 'Add mask'} why="A mask hides parts of the layer without erasing them; paint can bring them back" small disabled={!active || !!active?.mask} onClick={() => L.addMask(!!doc.selection)} />
        <IconButton icon="trash" label="Delete layer" why="Removes the selected layers. Undo brings them back" small disabled={!active} onClick={L.deleteLayers} />
      </div>
      {active && <LayerBlendStrip tab={tab} n={active} />}
      <div class="layer-filter">
        <input class="field" type="search" placeholder="Filter layers" aria-label="Filter layers" value={filter} onInput={(e) => setFilter((e.currentTarget as HTMLInputElement).value)} />
      </div>
      <div
        ref={list} class={`layer-list${drag ? ' reordering' : ''}`} role="tree" aria-label="Layer stack" aria-multiselectable="true"
        onClick={(e) => { if (e.target === e.currentTarget) setActiveNode(tab, null); }}
        onKeyDown={(e) => {
          if ((e.key === 'Delete' || e.key === 'Backspace') && (e.target as HTMLElement).classList.contains('layer-row')) { e.preventDefault(); L.deleteLayers(); }
        }}
      >
        {rows.length === 0 && <div class="empty-note">{filter ? 'No layer matches.' : 'No layers yet. Paint, type or drop an image to add one.'}</div>}
        {rows.map(({ node, depth }) => (
          <LayerRow
            key={node.id} tab={tab} node={node} depth={depth} active={node.id === doc.activeId} selected={doc.selectedIds.includes(node.id)}
            dropHint={drag && drag.over === node.id ? drag.pos : null}
            onSelect={(e) => { if (suppressClick.current) { suppressClick.current = false; return; } selectLayer(tab, node.id, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'replace'); }}
            onMenu={(e) => { if (press.current?.touch) return; /* touch long-press is ours: menu on lift, drag on move */ if (!doc.selectedIds.includes(node.id) || doc.activeId !== node.id) selectLayer(tab, node.id); setMenu({ x: e.clientX, y: e.clientY, id: node.id }); }}
            onPress={(e) => onPress(node, e)}
          />
        ))}
      </div>
      {menu && (() => {
        const n = doc.getNode(menu.id);
        return n ? <PopupMenu x={menu.x} y={menu.y} label={`${n.name} actions`} entries={menuFor(n)} onClose={() => setMenu(null)} /> : null;
      })()}
      {addAt && (
        <PopupMenu
          x={addAt.left} y={addAt.bottom + 4} label="Add" minWidth={220} onClose={() => setAddAt(null)}
          entries={[
            { label: 'Layer', shortcut: shortcutOf('layer.new'), run: () => { L.newLayer(); }, testid: 'add-pixel-layer' },
            { label: 'Group', shortcut: shortcutOf('layer.group'), run: L.newGroup },
            { label: doc.selection ? 'Mask from selection' : 'Mask', disabled: !active || !!active.mask, run: () => L.addMask(!!doc.selection) },
            { kind: 'sep' },
            { label: 'Adjustment layer...', run: () => setAdjAt(addAt), testid: 'add-adjustment-layer' },
            { kind: 'label', label: 'Fill layer' },
            { label: 'Solid colour', run: () => F.addFillLayer('solid'), testid: 'add-fill-solid' },
            { label: 'Gradient', run: () => F.addFillLayer('gradient'), testid: 'add-fill-gradient' },
            { label: 'Pattern', run: () => F.addFillLayer('pattern'), testid: 'add-fill-pattern' },
          ]}
        />
      )}
      {adjAt && <AddEffectPopover anchor={adjAt} mode="adjustmentLayer" onClose={() => setAdjAt(null)} onPick={F.addAdjustmentLayer} />}
    </section>
  );
}
