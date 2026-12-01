// Blend mode select with all 27 modes in Photoshop's groups, plus the Layers panel strip that
// holds it with Opacity and Fill.
import { BLEND_MODES_IMPLEMENTED, type AnyNode, type BlendMode } from '@/engine';
import { setLayerProps } from '@/app/layerOps';
import { docVersion, type DocTab } from '@/app/state';
import { NumberField } from '../primitives/controls';
import { tip } from '../primitives/Tooltip';

export const BLEND_GROUPS: Array<{ name: string; modes: BlendMode[] }> = [
  { name: 'Normal', modes: ['normal', 'dissolve'] },
  { name: 'Darken', modes: ['darken', 'multiply', 'color-burn', 'linear-burn', 'darker-color'] },
  { name: 'Lighten', modes: ['lighten', 'screen', 'color-dodge', 'linear-dodge', 'lighter-color'] },
  { name: 'Contrast', modes: ['overlay', 'soft-light', 'hard-light', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix'] },
  { name: 'Compare', modes: ['difference', 'exclusion', 'subtract', 'divide'] },
  { name: 'Colour', modes: ['hue', 'saturation', 'color', 'luminosity'] },
];

export const BLEND_LABELS: Record<BlendMode, string> = {
  normal: 'Normal', dissolve: 'Dissolve',
  darken: 'Darken', multiply: 'Multiply', 'color-burn': 'Colour burn', 'linear-burn': 'Linear burn', 'darker-color': 'Darker colour',
  lighten: 'Lighten', screen: 'Screen', 'color-dodge': 'Colour dodge', 'linear-dodge': 'Linear dodge (add)', 'lighter-color': 'Lighter colour',
  overlay: 'Overlay', 'soft-light': 'Soft light', 'hard-light': 'Hard light', 'vivid-light': 'Vivid light', 'linear-light': 'Linear light', 'pin-light': 'Pin light', 'hard-mix': 'Hard mix',
  difference: 'Difference', exclusion: 'Exclusion', subtract: 'Subtract', divide: 'Divide',
  hue: 'Hue', saturation: 'Saturation', color: 'Colour', luminosity: 'Luminosity',
};

export function BlendSelect({ value, onChange, label = 'Blend mode', why, width, testid }: {
  value: BlendMode; onChange(m: BlendMode): void; label?: string; why?: string; width?: number; testid?: string;
}) {
  return (
    <select
      class="field" aria-label={label} value={value} data-testid={testid} style={width ? { width: `${width}px` } : undefined}
      {...(why ? tip(label, why) : {})}
      onChange={(e) => {
        const m = (e.currentTarget as HTMLSelectElement).value as BlendMode;
        if (BLEND_MODES_IMPLEMENTED.includes(m)) onChange(m);
      }}
    >
      {BLEND_GROUPS.map((g) => (
        <optgroup key={g.name} label={g.name}>
          {g.modes.filter((m) => BLEND_MODES_IMPLEMENTED.includes(m)).map((m) => <option key={m} value={m}>{BLEND_LABELS[m]}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

/** Blend, Opacity and Fill for the active layer, under the Layers panel header. */
export function LayerBlendStrip({ tab, n }: { tab: DocTab; n: AnyNode | undefined }) {
  void docVersion.value;
  const set = (patch: Partial<AnyNode>, key: string) => { if (n) setLayerProps(tab, n.id, patch, `strip:${key}:${n.id}`); };
  return (
    <div class="blend-strip" data-testid="blend-strip">
      <BlendSelect
        value={n?.blend ?? 'normal'} onChange={(m) => set({ blend: m }, 'blend')} testid="blend-select" width={132}
        why="How this layer mixes with the layers below it. Multiply darkens, Screen lightens, Overlay adds contrast"
      />
      <span class="blend-lbl" {...tip('Opacity', 'How see-through the whole layer is, styles included')}>Opacity</span>
      <NumberField label="Opacity" value={Math.round((n?.opacity ?? 1) * 100)} min={0} max={100} unit="%" testid="layer-opacity" onChange={(v) => set({ opacity: v / 100 }, 'opacity')} />
      <span class="blend-lbl fill" {...tip('Fill', 'Fades the layer\'s own pixels but keeps its styles, so a shadow or stroke can stay while the shape disappears')}>Fill</span>
      <NumberField label="Fill opacity" value={Math.round((n?.fillOpacity ?? 1) * 100)} min={0} max={100} unit="%" testid="layer-fill" onChange={(v) => set({ fillOpacity: v / 100 } as Partial<AnyNode>, 'fill')} />
    </div>
  );
}
