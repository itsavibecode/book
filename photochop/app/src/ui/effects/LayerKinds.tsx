// Inspector bodies for adjustment layers (the layer's own effect, edited in place) and fill
// layers (solid colour, gradient or pattern).
import { builtinPatterns, commands as cmds, getEffect, type AdjustmentNode, type AnyNode, type FillDef, type FillNode, type GradientDef, type RGBA } from '@/engine';
import { patternAsset } from '@/app/effectOps';
import { setLayerProps } from '@/app/layerOps';
import { docVersion, toast, type DocTab } from '@/app/state';
import { cssOf } from '@/app/colour';
import { errorText } from '@/app/util';
import { openColour } from '../ColourPopover';
import { NumberField, Segmented } from '../primitives/controls';
import { tip } from '../primitives/Tooltip';
import { AmountRow, dragFor, EffectBody } from './EffectRow';
import { AssetChip, GradientChip } from './pickers';

export function AdjustmentProps({ tab, n }: { tab: DocTab; n: AdjustmentNode }) {
  void docVersion.value;
  const def = getEffect(n.effect.type);
  if (!def) return null;
  return (
    <section class="fx-adjust" aria-label={def.name} data-testid="adjustment-props">
      <div class="ph fx-head">
        <h3 class="ph-title" {...tip(def.name, def.summary)}>{def.name}</h3>
        <span class="spacer" />
        <span class="caption">Affects every layer below{n.clip ? ' it in the clip' : ''}</span>
      </div>
      <div class="fx-body flat">
        <AmountRow tab={tab} node={n} effect={n.effect} style={false} />
        <EffectBody tab={tab} node={n} effect={n.effect} def={def} />
      </div>
    </section>
  );
}

const FILL_KINDS: Array<{ value: FillDef['kind']; label: string; why: string }> = [
  { value: 'solid', label: 'Colour', why: 'One flat colour; use the mask to shape it' },
  { value: 'gradient', label: 'Gradient', why: 'A blend between colours across the whole document' },
  { value: 'pattern', label: 'Pattern', why: 'A repeating tile, for textures and backgrounds' },
];

export function FillProps({ tab, n }: { tab: DocTab; n: FillNode }) {
  void docVersion.value;
  const f = n.fill;
  const set = (fill: FillDef, key?: string) => setLayerProps(tab, n.id, { fill } as Partial<AnyNode>, key);
  const switchKind = (k: FillDef['kind']) => {
    if (k === f.kind) return;
    if (k === 'solid') set({ kind: 'solid', color: f.kind === 'gradient' ? [...f.gradient.stops[0].color] as RGBA : [128, 128, 128, 255] });
    else if (k === 'gradient') set({ kind: 'gradient', gradient: { type: 'linear', stops: [{ pos: 0, color: f.kind === 'solid' ? f.color : [0, 0, 0, 255] }, { pos: 1, color: [255, 255, 255, 255] }], angle: 90, scale: 1, reverse: false, dither: false } });
    else {
      const p = builtinPatterns()[0];
      if (!p) return;
      const { id, put } = patternAsset(tab, p.name, p.image);
      const next = cmds.setProps(tab.doc, n.id, { fill: { kind: 'pattern', asset: id, scale: 1, angle: 0 } } as Partial<AnyNode>);
      try { tab.doc.history.push(put ? cmds.batch('Pattern fill', [put, next]) : next); } catch (e) { toast(errorText(e), 'error'); }
    }
  };
  const drag = dragFor(tab);
  return (
    <section class="fx-fill" aria-label="Fill" data-testid="fill-props">
      <div class="insp-row">
        <span class="insp-label">Fill</span>
        <div class="insp-ctl"><Segmented<FillDef['kind']> label="Fill type" value={f.kind} options={FILL_KINDS} onChange={switchKind} testid="fill-kind" /></div>
      </div>
      {f.kind === 'solid' && (
        <div class="insp-row">
          <span class="insp-label">Colour</span>
          <div class="insp-ctl">
            <button
              type="button" class="chip-colour" aria-label={`Colour of ${n.name}`} data-colour-chip data-testid="fill-colour"
              onClick={(e) => openColour({
                which: 'custom', key: `fill:${n.id}`, title: `Colour of ${n.name}`,
                get: () => { const x = tab.doc.getNode(n.id); return x?.type === 'fill' && x.fill.kind === 'solid' ? x.fill.color : null; },
                set: (c, key) => set({ kind: 'solid', color: c }, key),
              }, e.currentTarget as HTMLElement)}
              {...tip('Fill colour', 'Changes the colour of this fill layer only')}
            >
              <span style={{ background: cssOf(f.color) }} />
            </button>
          </div>
        </div>
      )}
      {f.kind === 'gradient' && (
        <div class="insp-row">
          <span class="insp-label">Gradient</span>
          <div class="insp-ctl">
            <GradientChip tab={tab} value={f.gradient} label={`Gradient of ${n.name}`} beginDrag={drag.begin} endDrag={drag.end} testid="fill-gradient" onChange={(g: GradientDef, key) => set({ kind: 'gradient', gradient: g }, key)} />
          </div>
        </div>
      )}
      {f.kind === 'pattern' && (
        <>
          <div class="insp-row">
            <span class="insp-label">Pattern</span>
            <div class="insp-ctl">
              <AssetChip
                tab={tab} kind="pattern" value={f.asset} label="Pattern" testid="fill-pattern" onChange={(id) => set({ ...f, asset: id })}
                setVia={(id) => cmds.setProps(tab.doc, n.id, { fill: { ...f, asset: id } } as Partial<AnyNode>)}
              />
            </div>
          </div>
          <div class="insp-row">
            <span class="insp-label" {...tip('Scale', 'Size of each tile; 100% shows the pattern at its own pixel size', undefined, 'left')}>Scale</span>
            <div class="insp-ctl"><NumberField label="Pattern scale" value={Math.round(f.scale * 100)} min={1} max={1000} unit="%" onChange={(v) => set({ ...f, scale: v / 100 })} /></div>
          </div>
          <div class="insp-row">
            <span class="insp-label" {...tip('Angle', 'Turns the tiles, for diagonal stripes or text', undefined, 'left')}>Angle</span>
            <div class="insp-ctl"><NumberField label="Pattern angle" value={f.angle} min={-180} max={180} unit="°" onChange={(v) => set({ ...f, angle: v })} /></div>
          </div>
        </>
      )}
    </section>
  );
}
