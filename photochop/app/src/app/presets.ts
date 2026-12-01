// Photo presets: a preset is a named list of effects. Eight built-ins are made of real effects;
// saved presets live in the settings store and can be renamed, deleted, imported and exported.
import { signal } from '@preact/signals';
import { commands as cmds, createEffect, getEffect, store, type Effect, type EffectValue } from '@/engine';
import { activeNode } from './layerOps';
import { activeTab, toast } from './state';
import { errorText } from './util';

export interface PresetEffect { type: string; amount: number; enabled?: boolean; params: Record<string, EffectValue> }
export interface Preset { id: string; name: string; builtin?: boolean; effects: PresetEffect[] }

type Spec = [string, Record<string, EffectValue>, number?];
const B = (id: string, name: string, list: Spec[]): Preset => ({ id, name, builtin: true, effects: list.map(([type, params, amount]) => ({ type, params, amount: amount ?? 1 })) });

/** The reference app's eight looks, rebuilt from live effects (all editable after applying). */
export const BUILTIN_PRESETS: Preset[] = [
  B('warm-glow', 'Warm glow', [['temperatureTint', { temperature: 30, tint: 4 }], ['brightnessContrast', { brightness: 12 }], ['glow', { threshold: 170, radius: 24, strength: 60 }]]),
  B('cool-tone', 'Cool tone', [['temperatureTint', { temperature: -32, tint: -4 }], ['vibrance', { saturation: -10 }]]),
  B('vintage', 'Vintage', [['sepia', { strength: 45 }], ['brightnessContrast', { contrast: -18, brightness: 6 }], ['addNoise', { amount: 6, mono: true }], ['vignette', { amount: -40 }]]),
  B('vivid', 'Vivid', [['vibrance', { vibrance: 45, saturation: 10 }], ['brightnessContrast', { contrast: 22 }]]),
  B('dramatic', 'Dramatic', [['brightnessContrast', { contrast: 45, brightness: -8 }], ['vibrance', { saturation: -22 }], ['vignette', { amount: -55 }]]),
  B('pastel', 'Pastel', [['vibrance', { saturation: -35 }], ['levels', { outBlack: 40 }], ['brightnessContrast', { brightness: 18, contrast: -20 }]]),
  B('bw-contrast', 'B&W high contrast', [['blackWhite', {}], ['brightnessContrast', { contrast: 60 }]]),
  B('golden-hour', 'Golden hour', [['photoFilter', { filter: 'warming85', density: 35 }], ['temperatureTint', { temperature: 25, tint: 10 }], ['vignette', { amount: -30 }]]),
];

export const savedPresets = signal<Preset[]>([]);
const KEY = 'photoPresets';
let loaded = false;

export async function loadPresets(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const v = await store.getSetting<unknown>(KEY, []);
    savedPresets.value = sanitise(v);
  } catch { savedPresets.value = []; }
}

function persist(): void {
  store.setSetting(KEY, savedPresets.peek()).catch(() => toast('Presets could not be saved in this browser', 'error'));
}

/** Keeps only well-formed presets of known effect types; unknown params are dropped later by build(). */
export function sanitise(v: unknown): Preset[] {
  const raw = Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as { presets?: unknown }).presets) ? (v as { presets: unknown[] }).presets : [];
  const out: Preset[] = [];
  for (const p of raw) {
    if (!p || typeof p !== 'object') continue;
    const name = String((p as Preset).name ?? '').trim().slice(0, 60);
    const list = Array.isArray((p as Preset).effects) ? (p as Preset).effects : [];
    const effects = list.filter((e) => e && typeof e.type === 'string' && getEffect(e.type) && getEffect(e.type)!.category !== 'Unknown').map((e) => ({
      type: e.type, enabled: e.enabled !== false,
      amount: typeof e.amount === 'number' ? Math.max(0, Math.min(1, e.amount)) : 1,
      params: e.params && typeof e.params === 'object' ? e.params : {},
    }));
    if (name && effects.length) out.push({ id: `p${Date.now().toString(36)}${out.length}${Math.random().toString(36).slice(2, 6)}`, name, effects });
  }
  return out;
}

/** Real effects for a preset, each amount scaled by intensity (0..1). Params the effect does not know are ignored. */
export function build(p: Preset, intensity: number): Effect[] {
  const out: Effect[] = [];
  for (const pe of p.effects) {
    const def = getEffect(pe.type);
    if (!def || def.category === 'Unknown') continue;
    const e = createEffect(pe.type);
    const known = new Set(def.params.map((s) => s.key));
    for (const [k, v] of Object.entries(pe.params)) if (known.has(k)) e.params[k] = structuredClone(v);
    e.amount = Math.max(0, Math.min(1, pe.amount * intensity));
    e.enabled = pe.enabled !== false;
    out.push(e);
  }
  return out;
}

/** Adds the preset's effects after the active layer's own, as one step. */
export function applyPreset(p: Preset, intensity: number): boolean {
  const tab = activeTab.peek();
  const n = activeNode(tab);
  if (!tab || !n) { toast('Select a layer to apply the preset to'); return false; }
  if (n.type === 'adjustment') { toast('Select an ordinary layer; adjustment layers hold one adjustment'); return false; }
  const list = build(p, intensity);
  if (!list.length) { toast('This preset has no effects this version knows'); return false; }
  try {
    tab.doc.history.push(cmds.batch(`Preset: ${p.name}`, list.map((e) => cmds.addEffect(tab.doc, n.id, e))));
    return true;
  } catch (e) { toast(errorText(e), 'error'); return false; }
}

export function saveCurrent(name: string): Preset | null {
  const n = activeNode(activeTab.peek());
  if (!n || !n.effects.length) { toast('The active layer has no effects to save'); return null; }
  const p: Preset = {
    id: `p${Date.now().toString(36)}`, name: name.trim() || 'My preset',
    effects: n.effects.map((e) => ({ type: e.type, amount: e.amount, enabled: e.enabled, params: structuredClone(e.params) })),
  };
  savedPresets.value = [...savedPresets.peek(), p];
  persist();
  return p;
}

export function renamePreset(id: string, name: string): void {
  const v = name.trim();
  if (!v) return;
  savedPresets.value = savedPresets.peek().map((p) => (p.id === id ? { ...p, name: v.slice(0, 60) } : p));
  persist();
}

export function deletePreset(id: string): void {
  savedPresets.value = savedPresets.peek().filter((p) => p.id !== id);
  persist();
}

export function importPresets(json: string): number {
  const list = sanitise(JSON.parse(json));
  if (!list.length) throw new Error('No presets found in that file');
  savedPresets.value = [...savedPresets.peek(), ...list];
  persist();
  return list.length;
}

/** JSON for the given presets (built-ins export too, as ordinary presets). */
export function exportJson(list: Preset[]): string {
  return JSON.stringify({ app: 'PhotoChop', kind: 'presets', version: 1, presets: list.map(({ name, effects }) => ({ name, effects })) }, null, 2);
}
