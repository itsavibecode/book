// Effect registry: definitions (what the UI reads) next to their executable halves (what the
// compositors run). Folder index files hand their EffectModule lists to registerEffects.
import type { EffectDefinition, EffectParamSpec } from '../contract';
import type { Effect, EffectValue, GradientDef, RGBA } from '../types';
import { newId } from '../id';
import type { EffectImpl, EffectModule } from './types';
import { builtinEffects } from './builtin';
import { adjustEffects } from './adjust';
import { filterEffects } from './filters';
import { styleEffects } from './styles';

const defs = new Map<string, EffectDefinition>();
const impls = new Map<string, EffectImpl>();
/** Types met in loaded files that no module registers: shown as a disabled "Unknown effect". */
const unknownSeen = new Set<string>();
let loaded = false;

/**
 * Registers the built-in effects and every folder's list on first use, so nothing depends on
 * import order. Effect files must not import this module (they would form a cycle).
 */
function ensure(): void {
  if (loaded) return;
  loaded = true;
  registerEffects([...builtinEffects, ...adjustEffects, ...filterEffects, ...styleEffects]);
}

export function registerEffect(mod: EffectModule): void {
  ensure();
  registerOne(mod);
}

function registerOne(mod: EffectModule): void {
  const t = mod.def.type;
  if (defs.has(t)) throw new Error(`Effect '${t}' is registered twice`);
  if (mod.def.kind !== mod.impl.kind) throw new Error(`Effect '${t}' is declared ${mod.def.kind} but implemented as ${mod.impl.kind}`);
  const keys = new Set<string>();
  for (const p of mod.def.params) {
    if (keys.has(p.key)) throw new Error(`Effect '${t}' has two params called '${p.key}'`);
    keys.add(p.key);
    if (!p.why) throw new Error(`Effect '${t}' param '${p.key}' needs a why tooltip`);
    if (p.kind === 'asset' && !p.assetKind) throw new Error(`Effect '${t}' asset param '${p.key}' needs an assetKind`);
  }
  for (const p of mod.def.params) {
    if (p.showWhen && (!keys.has(p.showWhen.key) || p.showWhen.key === p.key)) {
      throw new Error(`Effect '${t}' param '${p.key}' shows when '${p.showWhen.key}', which is not another param`);
    }
  }
  defs.set(t, mod.def);
  impls.set(t, mod.impl);
}

export function registerEffects(mods: readonly EffectModule[]): void {
  for (const m of mods) registerOne(m);
}

/** Test hook: removes a type registered by a test. */
export function unregisterEffect(type: string): void {
  ensure();
  defs.delete(type);
  impls.delete(type);
}

export function listEffects(): EffectDefinition[] {
  ensure();
  return [...defs.values()];
}

function unknownDefinition(type: string): EffectDefinition {
  return {
    type, kind: 'filter', name: 'Unknown effect', category: 'Unknown',
    summary: 'Made by a newer version of PhotoChop. It is kept and saved unchanged but not drawn.',
    params: [], describe: () => 'Unknown effect',
  };
}

export function getEffect(type: string): EffectDefinition | undefined {
  ensure();
  const d = defs.get(type);
  if (d) return d;
  return unknownSeen.has(type) ? unknownDefinition(type) : undefined;
}

export function getImpl(type: string): EffectImpl | undefined {
  ensure();
  return impls.get(type);
}

export function isKnownEffect(type: string): boolean {
  ensure();
  return defs.has(type);
}

function copyValue(v: EffectValue): EffectValue {
  return structuredCloneish(v) as EffectValue;
}

/** Deep copy of plain JSON-like data (params never hold class instances). */
export function structuredCloneish<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => structuredCloneish(x)) as T;
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = structuredCloneish(x);
    return o as T;
  }
  return v;
}

/**
 * Whether a param's control applies with these params (its showWhen condition, if any, holds).
 * A missing controlling param counts as its default.
 */
export function paramApplies(def: EffectDefinition, spec: EffectParamSpec, params: Record<string, EffectValue>): boolean {
  const w = spec.showWhen;
  if (!w) return true;
  const ctl = def.params.find((p) => p.key === w.key);
  const v = params[w.key] ?? ctl?.default;
  const list: readonly unknown[] = Array.isArray(w.is) ? w.is : [w.is];
  return list.includes(v);
}

export function createEffect(type: string): Effect {
  ensure();
  const d = defs.get(type);
  if (!d) throw new Error(`There is no effect called '${type}'`);
  const params: Record<string, EffectValue> = {};
  for (const p of d.params) params[p.key] = copyValue(p.default);
  return { id: newId(), type, enabled: true, amount: d.defaultAmount ?? 1, params };
}

/** A copy of an effect with a new id (duplicate layer, paste effects). */
export function cloneEffect(e: Effect, keepId = false): Effect {
  return { ...structuredCloneish(e), id: keepId ? e.id : newId() };
}

// ----- validation on load -----

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function clampNum(v: number, p: EffectParamSpec): number {
  let x = v;
  if (p.min !== undefined && x < p.min) x = p.min;
  if (p.max !== undefined && x > p.max) x = p.max;
  return x;
}

function validColor(v: unknown): v is RGBA {
  return Array.isArray(v) && v.length === 4 && v.every(isNum);
}

function validGradient(v: unknown): v is GradientDef {
  if (!v || typeof v !== 'object') return false;
  const g = v as GradientDef;
  return ['linear', 'radial', 'angle', 'reflected', 'diamond'].includes(g.type) && Array.isArray(g.stops) && g.stops.length > 0
    && g.stops.every((s) => s && isNum(s.pos) && validColor(s.color)) && isNum(g.angle) && isNum(g.scale);
}

function validateParam(v: unknown, p: EffectParamSpec): EffectValue {
  switch (p.kind) {
    case 'number':
    case 'angle':
      return isNum(v) ? clampNum(v, p) : copyValue(p.default);
    case 'bool':
      return typeof v === 'boolean' ? v : copyValue(p.default);
    case 'select': {
      const ok = p.options ? p.options.some(([k]) => k === v) : typeof v === 'string';
      return ok ? (v as string) : copyValue(p.default);
    }
    case 'color':
      return validColor(v) ? (v.map((c) => Math.max(0, Math.min(255, c))) as RGBA) : copyValue(p.default);
    case 'gradient':
      return validGradient(v) ? structuredCloneish(v) : copyValue(p.default);
    case 'asset':
      return v && typeof v === 'object' && typeof (v as { asset?: unknown }).asset === 'string' ? { asset: (v as { asset: string }).asset } : copyValue(p.default);
    case 'custom':
      return v === undefined ? copyValue(p.default) : structuredCloneish(v as EffectValue);
  }
}

/**
 * Effect from untrusted JSON (a file, a pasted preset). Known types get every param clamped to its
 * spec and missing ones defaulted; unknown param keys and unknown top-level fields are kept, so a
 * newer file round-trips unchanged. Unknown types are kept as they are (and drawn as nothing).
 * Returns null only for values that cannot be an effect at all (not an object, no type).
 */
export function validateEffect(raw: unknown): Effect | null {
  ensure();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.type !== 'string' || r.type === '') return null;
  const base = structuredCloneish(r);
  const e = base as unknown as Effect;
  e.id = typeof r.id === 'string' && r.id ? r.id : newId();
  e.enabled = typeof r.enabled === 'boolean' ? r.enabled : true;
  e.amount = isNum(r.amount) ? Math.max(0, Math.min(1, r.amount)) : 1;
  const params = r.params && typeof r.params === 'object' && !Array.isArray(r.params) ? (base.params as Record<string, EffectValue>) : {};
  e.params = params;
  const d = defs.get(r.type);
  if (!d) {
    unknownSeen.add(r.type);
    return e;
  }
  for (const p of d.params) params[p.key] = validateParam(params[p.key], p);
  return e;
}

/** Validated copies of a stack; entries that cannot be effects are dropped. */
export function validateEffects(raw: unknown): Effect[] {
  if (!Array.isArray(raw)) return [];
  const out: Effect[] = [];
  for (const r of raw) {
    const e = validateEffect(r);
    if (e) out.push(e);
  }
  return out;
}

/** Asset ids an effect's params refer to ({ asset: id } values, one level deep). */
export function effectAssetIds(e: Effect): string[] {
  const out: string[] = [];
  for (const v of Object.values(e.params)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { asset?: unknown }).asset === 'string') {
      const id = (v as { asset: string }).asset;
      if (id) out.push(id);
    }
  }
  return out;
}
