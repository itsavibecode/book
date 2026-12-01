// Controls generated from an effect's param specs: slider plus number field, angle, toggle,
// select, colour chip, gradient chip, asset chip. Every label carries the spec's `why`.
// A slider drag is one undo step (one merge key per gesture) and runs with interactive quality.
import type { CSSProperties } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { commands as cmds, type Effect, type EffectDefinition, type EffectParamSpec, type EffectValue, type GradientDef, type NodeId, type RGBA } from '@/engine';
import { cssOf } from '@/app/colour';
import { newMergeKey } from '@/app/effectOps';
import type { DocTab } from '@/app/state';
import { clamp } from '@/app/util';
import { openColour } from '../ColourPopover';
import { Icon } from '../icons';
import { NumberField, Select, Toggle } from '../primitives/controls';
import { tip } from '../primitives/Tooltip';
import { AssetChip, GradientChip } from './pickers';
import type { AssetKind } from './editors';

export interface Drag { begin(): string; end(): void }

/** Range slider that turns a drag into one merge key and interactive quality. */
export function ParamSlider({ value, min, max, step, label, onInput, drag, testid }: {
  value: number; min: number; max: number; step: number; label: string; onInput(v: number, key: string): void; drag: Drag; testid?: string;
}) {
  const key = useRef<string | null>(null);
  const down = useRef(false);
  const pct = ((clamp(value, min, max) - min) / (max - min || 1)) * 100;
  const finish = () => { if (down.current) { down.current = false; drag.end(); } key.current = null; };
  return (
    <input
      type="range" class="slider fx-slider" min={min} max={max} step={step} value={value} aria-label={label} data-testid={testid}
      style={{ '--pct': `${pct}%` } as CSSProperties}
      onPointerDown={() => { down.current = true; key.current = drag.begin(); }}
      onPointerUp={finish} onPointerCancel={finish} onBlur={finish}
      onInput={(e) => { key.current ??= newMergeKey('fx-key'); onInput(Number((e.currentTarget as HTMLInputElement).value), key.current); }}
    />
  );
}

function decimalsOf(step: number | undefined): number {
  if (!step || step >= 1) return 0;
  return Math.min(3, Math.max(1, Math.ceil(-Math.log10(step) - 1e-9)));
}

function assetKindOf(spec: EffectParamSpec): AssetKind | null {
  const k = spec.key.toLowerCase();
  if (k.includes('lut') || k.includes('cube')) return 'lut';
  if (k.includes('pattern')) return 'pattern';
  return null;
}

/** Whether a param gets a generated control (custom points and liquify fields need an editor). */
export function generatable(spec: EffectParamSpec): boolean {
  if (spec.kind === 'custom') return false;
  if (spec.kind === 'asset') return assetKindOf(spec) !== null;
  return true;
}

export interface ParamProps {
  tab: DocTab; nodeId: NodeId; effect: Effect; def: EffectDefinition; drag: Drag;
  patch(params: Record<string, EffectValue>, mergeKey?: string): void;
}

function Param({ spec, p }: { spec: EffectParamSpec; p: ParamProps }) {
  const v = p.effect.params[spec.key] ?? spec.default;
  const set = (val: EffectValue, key?: string) => p.patch({ [spec.key]: val }, key);
  const tid = `fx-param-${spec.key}`;
  let ctl;
  switch (spec.kind) {
    case 'number':
    case 'angle': {
      const min = spec.min ?? (spec.kind === 'angle' ? -180 : 0), max = spec.max ?? (spec.kind === 'angle' ? 180 : 100);
      const step = spec.step ?? (max - min > 20 ? 1 : 0.01);
      const n = typeof v === 'number' ? v : Number(spec.default) || 0;
      const unit = spec.kind === 'angle' || spec.unit === 'deg' ? '°' : spec.unit ?? '';
      ctl = (
        <>
          <ParamSlider value={n} min={min} max={max} step={step} label={spec.label} drag={p.drag} testid={`${tid}-slider`} onInput={(x, k) => set(x, k)} />
          <NumberField label={`${spec.label} value`} value={n} min={min} max={max} step={step} decimals={decimalsOf(step)} unit={unit} testid={tid} onChange={(x) => set(x)} />
        </>
      );
      break;
    }
    case 'bool':
      ctl = <Toggle label={v ? 'On' : 'Off'} checked={!!v} testid={tid} onChange={(x) => set(x)} />;
      break;
    case 'select':
      ctl = <Select<string> label={spec.label} value={String(v)} options={spec.options ?? []} testid={tid} onChange={(x) => set(x)} />;
      break;
    case 'color': {
      const c = (Array.isArray(v) ? v : spec.default) as RGBA;
      ctl = (
        <button
          type="button" class="chip-colour" aria-label={`${spec.label} of ${p.def.name}`} data-colour-chip data-testid={tid}
          onClick={(e) => openColour({
            which: 'custom', key: `${p.effect.id}:${spec.key}`, title: `${spec.label} of ${p.def.name}`,
            get: () => {
              const n = p.tab.doc.getNode(p.nodeId);
              const e2 = n && (n.type === 'adjustment' && n.effect.id === p.effect.id ? n.effect : n.effects.find((x) => x.id === p.effect.id));
              return e2 ? ((e2.params[spec.key] ?? spec.default) as RGBA) : null;
            },
            set: (col, key) => set(col, key),
          }, e.currentTarget as HTMLElement)}
        >
          <span style={{ background: cssOf(c) }} />
        </button>
      );
      break;
    }
    case 'gradient':
      ctl = <GradientChip tab={p.tab} value={v as GradientDef} label={`${spec.label} of ${p.def.name}`} beginDrag={p.drag.begin} endDrag={p.drag.end} onChange={(g, k) => set(g, k)} testid={tid} />;
      break;
    case 'asset': {
      const kind = assetKindOf(spec)!;
      const id = (v as { asset?: string })?.asset ?? '';
      ctl = (
        <AssetChip
          tab={p.tab} kind={kind} value={id} label={spec.label} testid={tid} onChange={(x) => set({ asset: x })}
          setVia={(x) => cmds.updateEffect(p.tab.doc, p.nodeId, p.effect.id, { params: { [spec.key]: { asset: x } } })}
        />
      );
      break;
    }
    default:
      return null;
  }
  return (
    <div class="fx-param">
      <span class="fx-param-label" {...tip(spec.label, spec.why, undefined, 'left')}>{spec.label}</span>
      <span class="fx-param-ctl">{ctl}</span>
    </div>
  );
}

/** Params in spec order, split into their `group`s. With several groups only the first starts open. */
export function GeneratedControls({ p, only, skip }: { p: ParamProps; only?: string[]; skip?: string[] }) {
  const specs = p.def.params.filter((s) => generatable(s) && (!only || only.includes(s.key)) && !skip?.includes(s.key));
  const groups: Array<{ name: string; specs: EffectParamSpec[] }> = [];
  for (const s of specs) {
    const name = s.group ?? '';
    const g = groups.find((x) => x.name === name);
    if (g) g.specs.push(s); else groups.push({ name, specs: [s] });
  }
  const [open, setOpen] = useState<Set<string>>(() => new Set(groups.slice(0, 1).map((g) => g.name)));
  if (!specs.length) return null;
  if (groups.length === 1) return <div class="fx-params">{groups[0].specs.map((s) => <Param key={s.key} spec={s} p={p} />)}</div>;
  return (
    <div class="fx-params">
      {groups.map((g) => {
        const isOpen = !g.name || open.has(g.name);
        return (
          <div key={g.name} class="fx-group">
            {g.name && (
              <button
                type="button" class="fx-group-head" aria-expanded={isOpen}
                onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(g.name)) n.delete(g.name); else n.add(g.name); return n; })}
              >
                <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={16} />
                <span>{g.name}</span>
              </button>
            )}
            {isOpen && g.specs.map((s) => <Param key={s.key} spec={s} p={p} />)}
          </div>
        );
      })}
    </div>
  );
}
