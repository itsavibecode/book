// Live effect commands (0.3.0): the stack, adjustment layers, assets and the global light.
// commands.ts spreads `effectCommands` into the CommandFactory. Every command swaps whole objects
// (an effect is replaced, never edited in place), so undo is exact and caches keyed by object
// identity stay valid. Each emits { kind: 'node', nodeId } for stack changes and
// { kind: 'document' } for assets and the global light.
import type { Command, CommandFactory, DocumentLike } from './contract';
import type { AnyNode, Asset, Effect, EffectValue, GlobalLight, GroupNode, NodeId, RasterNode } from './types';
import { Document, DEFAULT_GLOBAL_LIGHT } from './document';
import { requireNode, restoreActive, snapshotActive, type ActiveState } from './command-util';
import { bakeLook, rasterLike } from './commands-raster';
import { blendIndex } from './compositor/blend';
import { blendAdjust } from './compositor/cpu-blend';
import { createCpuContext, effectiveMask, effectPadding, envOf } from './compositor/cpu';
import { cloneEffect, effectAssetIds, getEffect } from './effects/registry';
import { runEffectsCpu } from './effects/stack-cpu';
import { makeImageData, rectOuter } from './util';

function asDoc(d: DocumentLike): Document {
  if (!(d instanceof Document)) throw new Error('This document cannot hold effects');
  return d;
}

/** Swaps node.effects for another array; undo swaps back. */
function stackCommand(label: string, nodeId: NodeId, change: (list: Effect[]) => Effect[]): Command {
  let before: Effect[] | null = null;
  let after: Effect[] | null = null;
  return {
    label,
    do(d) {
      const n = requireNode(d, nodeId);
      if (!after) { before = n.effects; after = change(n.effects.slice()); }
      n.effects = after;
      d.emit({ kind: 'node', nodeId });
    },
    undo(d) {
      if (!before) return;
      requireNode(d, nodeId).effects = before;
      d.emit({ kind: 'node', nodeId });
    },
  };
}

function indexOfEffect(list: Effect[], id: string): number {
  const i = list.findIndex((e) => e.id === id);
  if (i < 0) throw new Error('That effect is no longer on this layer');
  return i;
}

function addEffect(doc: DocumentLike, nodeId: NodeId, effect: Effect, index?: number): Command {
  const node = requireNode(doc, nodeId);
  const def = getEffect(effect.type);
  if (def?.kind === 'style' && !def.multiple && node.effects.some((e) => e.type === effect.type)) {
    throw new Error(`This layer already has a ${def.name.toLowerCase()}`);
  }
  // Keeps the given id (createEffect makes a unique one), so the caller knows what it added. Only
  // an id already on this node (a duplicate of one of its own effects) gets a fresh one.
  const clash = node.effects.some((e) => e.id === effect.id) || (node.type === 'adjustment' && node.effect.id === effect.id);
  const copy = cloneEffect(effect, !clash);
  return stackCommand(`Add ${def ? def.name.toLowerCase() : 'effect'}`, nodeId, (list) => {
    const at = index === undefined ? list.length : Math.max(0, Math.min(list.length, Math.round(index)));
    list.splice(at, 0, copy);
    return list;
  });
}

function removeEffect(_doc: DocumentLike, nodeId: NodeId, effectId: string): Command {
  return stackCommand('Delete effect', nodeId, (list) => {
    list.splice(indexOfEffect(list, effectId), 1);
    return list;
  });
}

function moveEffect(_doc: DocumentLike, nodeId: NodeId, effectId: string, index: number): Command {
  return stackCommand('Move effect', nodeId, (list) => {
    const [e] = list.splice(indexOfEffect(list, effectId), 1);
    list.splice(Math.max(0, Math.min(list.length, Math.round(index))), 0, e);
    return list;
  });
}

function setEffects(_doc: DocumentLike, nodeId: NodeId, effects: Effect[]): Command {
  const copies = effects.map((e) => cloneEffect(e, true));
  return stackCommand(copies.length ? 'Paste effects' : 'Clear effects', nodeId, () => copies);
}

type EffectPatch = Partial<Pick<Effect, 'enabled' | 'amount'>> & { params?: Record<string, EffectValue> };

/** Where an effect lives: an entry of node.effects, or an adjustment layer's own effect. */
function readEffect(n: AnyNode, id: string): Effect {
  if (n.type === 'adjustment' && n.effect.id === id) return n.effect;
  return n.effects[indexOfEffect(n.effects, id)];
}

function writeEffect(n: AnyNode, e: Effect): void {
  if (n.type === 'adjustment' && n.effect.id === e.id) { n.effect = e; return; }
  const list = n.effects.slice();
  list[indexOfEffect(list, e.id)] = e;
  n.effects = list;
}

class UpdateEffectCommand implements Command {
  label = 'Edit effect';
  private before: Effect | null = null;
  private after: Effect | null = null;

  constructor(readonly nodeId: NodeId, readonly effectId: string, private patch: EffectPatch, readonly mergeKey?: string) {}

  do(d: DocumentLike): void {
    const n = requireNode(d, this.nodeId);
    const cur = readEffect(n, this.effectId);
    if (!this.after) {
      this.before = cur;
      const p = this.patch;
      const amount = p.amount === undefined ? cur.amount : Math.max(0, Math.min(1, p.amount));
      this.after = { ...cur, enabled: p.enabled ?? cur.enabled, amount, params: { ...cur.params, ...(p.params ?? {}) } };
      const def = getEffect(cur.type);
      if (def) this.label = p.enabled !== undefined && !p.params && p.amount === undefined ? `${def.name} on or off` : `Edit ${def.name.toLowerCase()}`;
    }
    writeEffect(n, this.after);
    d.emit({ kind: 'node', nodeId: this.nodeId });
  }

  undo(d: DocumentLike): void {
    if (!this.before) return;
    writeEffect(requireNode(d, this.nodeId), this.before);
    d.emit({ kind: 'node', nodeId: this.nodeId });
  }

  merge(next: Command): boolean {
    if (!(next instanceof UpdateEffectCommand) || !this.mergeKey || next.mergeKey !== this.mergeKey) return false;
    if (next.nodeId !== this.nodeId || next.effectId !== this.effectId || !this.before || !next.after) return false;
    // Keep the oldest before-state and the newest after-state: one undo step per drag.
    this.after = next.after;
    return true;
  }
}

function updateEffect(_doc: DocumentLike, nodeId: NodeId, effectId: string, patch: EffectPatch, mergeKey?: string): Command {
  return new UpdateEffectCommand(nodeId, effectId, patch, mergeKey);
}

/** Replaces a node by another with the SAME id (so the selection and the UI's references survive). */
function swapNodeCommand(label: string, nodeId: NodeId, build: (d: DocumentLike, n: AnyNode) => AnyNode): Command {
  let original: AnyNode | null = null;
  let replacement: AnyNode | null = null;
  return {
    label,
    do(d) {
      const n = requireNode(d, nodeId);
      const parent = d.parentOf(nodeId) as GroupNode;
      if (!replacement) { original = n; replacement = build(d, n); }
      parent.children[parent.children.indexOf(n)] = replacement;
      d.emit({ kind: 'tree' });
    },
    undo(d) {
      if (!original || !replacement) return;
      const parent = d.parentOf(nodeId) as GroupNode;
      parent.children[parent.children.indexOf(replacement)] = original;
      d.emit({ kind: 'tree' });
    },
  };
}

function flattenEffects(doc: DocumentLike, nodeId: NodeId): Command {
  const node = requireNode(doc, nodeId);
  if (node.type === 'adjustment') throw new Error('Use Apply adjustment to bake an adjustment layer');
  return swapNodeCommand('Flatten effects', nodeId, (d, n) => {
    const ctx = createCpuContext(undefined, d);
    const out: RasterNode = { ...rasterLike(n, n.id, false), x: 0, y: 0 };
    const pad = effectPadding(d, ctx).pad;
    const b = d.nodeBounds(n.id);
    if (b) {
      const r = rectOuter({ x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad });
      const s = bakeLook(d, n, r, ctx);
      out.tiles.write(makeImageData(s.w, s.h, s.data), s.x, s.y);
      out.tiles.prune();
    }
    return out;
  });
}

function applyAdjustment(doc: DocumentLike, nodeId: NodeId): Command {
  const adj = requireNode(doc, nodeId);
  if (adj.type !== 'adjustment') throw new Error('This is not an adjustment layer');
  const parent = doc.parentOf(nodeId) as GroupNode;
  const lower = parent.children[parent.children.indexOf(adj) - 1];
  if (!lower || lower.type !== 'raster') throw new Error('Apply adjustment needs a pixel layer directly below it');
  let before: { tiles: RasterNode['tiles']; index: number; act: ActiveState } | null = null;
  let after: RasterNode['tiles'] | null = null;
  const build = (d: DocumentLike): RasterNode['tiles'] => {
    const ctx = createCpuContext(undefined, d);
    const env = envOf(ctx);
    const tiles = lower.tiles.clone();
    if (!env) return tiles;
    // The adjustment applies to this layer's own pixels, inside the document.
    const region = { x: 0, y: 0, w: d.width, h: d.height };
    const nx = Math.round(lower.x), ny = Math.round(lower.y);
    const img = lower.tiles.read({ x: -nx, y: -ny, w: d.width, h: d.height });
    const base = { data: img.data, ...region, scale: 1 };
    const fx = runEffectsCpu([adj.effect, ...adj.effects], () => ({ ...base, data: base.data.slice() }), {
      env, envKey: 'apply', nodeId: adj.id, contentKey: null, fill: 1,
    }, null);
    if (!fx) return tiles;
    blendAdjust(base, fx.body ?? fx.content, region, adj.opacity, effectiveMask(adj), blendIndex(adj.blend), fx.body ? false : fx.premul, null);
    tiles.write(makeImageData(region.w, region.h, base.data), -nx, -ny);
    tiles.prune();
    return tiles;
  };
  return {
    label: 'Apply adjustment',
    do(d) {
      const p = d.parentOf(nodeId) as GroupNode;
      const i = p.children.indexOf(adj);
      if (!after) after = build(d);
      before = { tiles: lower.tiles, index: i, act: snapshotActive(d) };
      p.children.splice(i, 1);
      lower.tiles = after;
      d.emit({ kind: 'tree' });
      d.emit({ kind: 'pixels', nodeId: lower.id, rect: d.nodeBounds(lower.id) ?? { x: 0, y: 0, w: d.width, h: d.height } });
      if (d.activeId === nodeId) { d.activeId = lower.id; d.selectedIds = [lower.id]; d.emit({ kind: 'active' }); }
    },
    undo(d) {
      if (!before) return;
      const p = d.parentOf(lower.id) as GroupNode;
      lower.tiles = before.tiles;
      p.children.splice(before.index, 0, adj);
      d.emit({ kind: 'tree' });
      d.emit({ kind: 'pixels', nodeId: lower.id, rect: d.nodeBounds(lower.id) ?? { x: 0, y: 0, w: d.width, h: d.height } });
      restoreActive(d, before.act);
    },
  };
}

// ----- assets -----

function checkAsset(a: Asset): void {
  if (!a || typeof a.id !== 'string' || !a.id) throw new Error('An asset needs an id');
  if (a.kind === 'lut' && a.data.length !== a.size * a.size * a.size * 3) throw new Error('This LUT has the wrong amount of data');
  if (a.kind === 'field' && a.data.length !== a.w * a.h * 2) throw new Error('This displacement field has the wrong amount of data');
  if (a.kind === 'pattern' && (!a.image || a.image.data.length !== a.image.width * a.image.height * 4)) throw new Error('This pattern has no usable image');
}

/** Ids of assets referenced anywhere in the tree (effect params and pattern fills). */
export function referencedAssets(doc: DocumentLike): Map<string, number> {
  const out = new Map<string, number>();
  const add = (id: string) => out.set(id, (out.get(id) ?? 0) + 1);
  const walk = (ns: AnyNode[]) => {
    for (const n of ns) {
      for (const e of n.effects) effectAssetIds(e).forEach(add);
      if (n.type === 'adjustment') effectAssetIds(n.effect).forEach(add);
      if (n.type === 'fill' && n.fill.kind === 'pattern') add(n.fill.asset);
      if (n.type === 'group') walk(n.children);
    }
  };
  walk(doc.root.children);
  return out;
}

function putAsset(_doc: DocumentLike, asset: Asset): Command {
  checkAsset(asset);
  let before: Asset | undefined;
  return {
    label: 'Add asset',
    do(d) {
      const m = asDoc(d).assets;
      before = m.get(asset.id);
      m.set(asset.id, asset);
      d.emit({ kind: 'document' });
    },
    undo(d) {
      const m = asDoc(d).assets;
      if (before) m.set(asset.id, before); else m.delete(asset.id);
      d.emit({ kind: 'document' });
    },
  };
}

function removeAsset(doc: DocumentLike, id: string): Command {
  const refuse = (d: DocumentLike) => {
    const n = referencedAssets(d).get(id) ?? 0;
    if (n > 0) throw new Error(`This asset is still used ${n === 1 ? 'once' : `${n} times`}; remove those effects or fills first`);
  };
  refuse(doc);
  let order: Array<[string, Asset]> | null = null;
  return {
    label: 'Delete asset',
    do(d) {
      refuse(d);
      const m = asDoc(d).assets;
      order = [...m.entries()];
      m.delete(id);
      d.emit({ kind: 'document' });
    },
    undo(d) {
      if (!order) return;
      // Rebuild in the original order so a save after undo writes the same file.
      const m = asDoc(d).assets;
      m.clear();
      for (const [k, v] of order) m.set(k, v);
      d.emit({ kind: 'document' });
    },
  };
}

class GlobalLightCommand implements Command {
  readonly label = 'Global light';
  private before: GlobalLight | null = null;
  constructor(private light: GlobalLight) {}
  do(d: DocumentLike): void {
    const doc = asDoc(d);
    if (!this.before) this.before = { ...doc.globalLight };
    doc.globalLight = { ...this.light };
    d.emit({ kind: 'document' });
  }
  undo(d: DocumentLike): void {
    asDoc(d).globalLight = { ...(this.before ?? DEFAULT_GLOBAL_LIGHT) };
    d.emit({ kind: 'document' });
  }
  merge(next: Command): boolean {
    if (!(next instanceof GlobalLightCommand)) return false;
    this.light = next.light;
    return true;
  }
}

function setGlobalLight(_doc: DocumentLike, light: GlobalLight): Command {
  const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
  const angle = Number.isFinite(light.angle) ? wrap(light.angle) : DEFAULT_GLOBAL_LIGHT.angle;
  const altitude = Number.isFinite(light.altitude) ? Math.max(0, Math.min(90, light.altitude)) : DEFAULT_GLOBAL_LIGHT.altitude;
  return new GlobalLightCommand({ angle, altitude });
}

export const effectCommands: Pick<
  CommandFactory,
  | 'addEffect' | 'removeEffect' | 'moveEffect' | 'updateEffect' | 'setEffects' | 'flattenEffects' | 'applyAdjustment'
  | 'putAsset' | 'removeAsset' | 'setGlobalLight'
> = {
  addEffect, removeEffect, moveEffect, updateEffect, setEffects, flattenEffects, applyAdjustment, putAsset, removeAsset, setGlobalLight,
};
