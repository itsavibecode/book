// One row in the Layers panel: visibility, thumbnail (+ mask thumbnail), name (double-click to
// rename), lock, group disclosure. Drag and drop is handled by the panel.
import { useEffect, useRef, useState } from 'preact/hooks';
import { getEffect, type AnyNode } from '@/engine';
import { effectsOf, enabledCount, toggleAllEffects } from '@/app/effectOps';
import { renameRequest, type DocTab } from '@/app/state';
import { setLayerProps, toggleVisible } from '@/app/layerOps';
import { isPaintingOnMask, loadFromThumb, setPaintTarget, toggleMaskView } from '@/app/selectionOps';
import { Icon } from './icons';
import { tip } from './primitives/Tooltip';
import { thumbFor, thumbSize, thumbTick } from './thumbs';

function Thumb({ tab, node, kind, target }: { tab: DocTab; node: AnyNode; kind: 'layer' | 'mask'; target?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = thumbSize(tab.doc);
  const tick = thumbTick.value;
  const bmp = thumbFor(tab, node.id, kind);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, c.width, c.height);
    if (bmp) { try { g.drawImage(bmp, 0, 0, c.width, c.height); } catch { /* bitmap was released; the next tick redraws */ } }
  }, [bmp, tick]);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  return (
    <canvas
      ref={ref} class={`thumb ${kind === 'mask' ? 'mask-thumb' : 'checker'}${kind === 'mask' && !node.maskEnabled ? ' off' : ''}${target ? ' thumb-target' : ''}`}
      width={size.w * dpr} height={size.h * dpr} style={{ width: `${size.w}px`, height: `${size.h}px` }} aria-hidden="true"
    />
  );
}

export interface RowProps {
  tab: DocTab;
  node: AnyNode;
  depth: number;
  active: boolean;
  selected: boolean;
  dropHint: 'above' | 'below' | 'into' | null;
  onSelect(e: MouseEvent): void;
  onMenu(e: MouseEvent): void;
  /** Pointer-based reordering (mouse drag, or long-press then drag on touch); handled by the panel. */
  onPress(e: PointerEvent): void;
}

export function LayerRow(p: RowProps) {
  const { tab, node, depth } = p;
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renameRequest.value === node.id) { renameRequest.value = null; setEditing(true); }
  }, [renameRequest.value]);
  useEffect(() => { if (editing) { input.current?.focus(); input.current?.select(); } }, [editing]);

  const commitName = (v: string) => {
    setEditing(false);
    const name = v.trim();
    if (name && name !== node.name) setLayerProps(tab, node.id, { name });
  };

  const isGroup = node.type === 'group';
  const onMask = isPaintingOnMask(tab, node.id);
  // Ctrl-click a thumbnail loads it as a selection (Ctrl+Shift adds, Ctrl+Alt subtracts).
  const thumbClick = (kind: 'layer' | 'mask') => (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey) { e.stopPropagation(); loadFromThumb(tab, node.id, kind, e); return; }
    if (kind === 'mask' && e.shiftKey) { e.stopPropagation(); setLayerProps(tab, node.id, { maskEnabled: !node.maskEnabled }); return; }
    if (kind === 'mask' && e.altKey) { e.stopPropagation(); toggleMaskView(tab, node.id, 'alone'); return; }
    setPaintTarget(tab, node.id, kind);
  };
  const typeLabel = node.type === 'raster' ? 'Pixel layer' : node.type === 'text' ? 'Text layer' : node.type === 'shape' ? 'Shape layer'
    : node.type === 'adjustment' ? 'Adjustment layer' : node.type === 'fill' ? 'Fill layer' : 'Group';
  const fxTotal = effectsOf(node).length;
  const fxOn = enabledCount(node);
  return (
    <div
      class={`layer-row${p.active ? ' active' : ''}${p.selected ? ' selected' : ''}${!node.visible ? ' hidden-layer' : ''}${p.dropHint ? ` drop-${p.dropHint}` : ''}${node.clip ? ' clipped' : ''}`}
      style={{ paddingLeft: `${8 + depth * 16}px` }} role="treeitem" aria-selected={p.selected} aria-level={depth + 1}
      aria-expanded={isGroup ? (node as { expanded: boolean }).expanded : undefined} aria-label={`${node.name}, ${typeLabel}${node.clip ? ', clipped to the layer below' : ''}`}
      data-testid="layer-row" data-layer-type={node.type} data-layer-name={node.name} data-node-id={node.id}
      tabIndex={-1}
      onClick={(e) => p.onSelect(e)}
      onContextMenu={(e) => { e.preventDefault(); p.onMenu(e); }}
      onDblClick={(e) => { if ((e.target as HTMLElement).closest('.layer-name')) setEditing(true); }}
      onPointerDown={(e) => { if (!editing) p.onPress(e); }}
    >
      <button
        type="button" class="row-ib" aria-label={node.visible ? `Hide ${node.name}` : `Show ${node.name}`} aria-pressed={node.visible}
        onClick={(e) => { e.stopPropagation(); toggleVisible(tab, node.id); }}
        {...tip(node.visible ? 'Hide layer' : 'Show layer', 'Hidden layers are not drawn or exported but stay in the file')}
      >
        <Icon name={node.visible ? 'eye' : 'eyeOff'} size={16} />
      </button>
      {isGroup ? (
        <button
          type="button" class="row-ib disclosure" aria-label={(node as { expanded: boolean }).expanded ? 'Collapse group' : 'Expand group'}
          onClick={(e) => { e.stopPropagation(); setLayerProps(tab, node.id, { expanded: !(node as { expanded: boolean }).expanded } as Partial<AnyNode>); }}
        >
          <Icon name={(node as { expanded: boolean }).expanded ? 'chevronDown' : 'chevronRight'} size={16} />
        </button>
      ) : null}
      {node.clip && (
        <span class="clip-arrow" aria-hidden="true" {...tip('Clipped', 'Shows only where the layer below has pixels. Alt-click the line between the two layers, or Ctrl Alt G, to release it')}>
          <Icon name="clip" size={14} />
        </span>
      )}
      {isGroup ? (
        <span class="thumb-folder" aria-hidden="true"><Icon name="folder" size={18} /></span>
      ) : node.type === 'adjustment' ? (
        <span class="thumb-adjust" aria-hidden="true" {...tip(getEffect(node.effect.type)?.name ?? 'Adjustment layer', 'Changes every visible layer below it; its mask limits where')}>
          <Icon name="adjust" size={18} />
        </span>
      ) : (
        <span
          class="thumb-wrap" onClick={thumbClick('layer')}
          {...tip(node.mask ? 'Layer pixels' : 'Layer thumbnail', node.mask ? 'Click to paint on the layer rather than its mask. Ctrl-click selects its pixels' : 'Ctrl-click selects its pixels; Ctrl+Shift adds them, Ctrl+Alt subtracts them')}
        >
          <Thumb tab={tab} node={node} kind="layer" target={p.active && !!node.mask && !onMask} />
        </span>
      )}
      {node.mask && (
        <span
          class="mask-wrap" role="button" tabIndex={-1} aria-pressed={onMask} aria-label={`Paint on the mask of ${node.name}`} data-testid="mask-thumb"
          onClick={thumbClick('mask')}
          {...tip(node.maskEnabled ? 'Layer mask' : 'Layer mask (off)', 'Click to paint on the mask: white shows the layer, black hides it. Alt-click shows the mask alone, Shift-click turns it off, Ctrl-click selects it')}
        >
          <Thumb tab={tab} node={node} kind="mask" target={p.active && onMask} />
        </span>
      )}
      {editing ? (
        <input
          ref={input} class="field layer-name-input" defaultValue={node.name} aria-label="Layer name"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') commitName((e.currentTarget as HTMLInputElement).value);
            if (e.key === 'Escape') setEditing(false);
          }}
          onBlur={(e) => commitName((e.currentTarget as HTMLInputElement).value)}
        />
      ) : (
        <span class="layer-name">{node.name}</span>
      )}
      {fxTotal > 0 && (
        <button
          type="button" class={`fx-chip${fxOn ? '' : ' off'}`} aria-pressed={fxOn > 0} data-testid="fx-chip"
          aria-label={fxOn ? `Turn off ${fxOn} effects on ${node.name}` : `Turn on the effects of ${node.name}`}
          onClick={(e) => { e.stopPropagation(); toggleAllEffects(tab, node.id); }}
          {...tip(fxOn ? `${fxOn} of ${fxTotal} effects on` : 'Effects off', 'Click to turn every effect on this layer off or back on, for a quick before and after')}
        >
          fx{fxTotal > 1 ? <span class="fx-chip-n tabular">{fxOn}</span> : null}
        </button>
      )}
      {node.locked && (
        <button
          type="button" class="row-ib lock" aria-label={`Unlock ${node.name}`}
          onClick={(e) => { e.stopPropagation(); setLayerProps(tab, node.id, { locked: false }); }}
          {...tip('Locked', 'Locked layers cannot be painted, moved or deleted by accident. Click to unlock')}
        >
          <Icon name="lock" size={14} />
        </button>
      )}
    </div>
  );
}
