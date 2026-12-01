// Effect result caching, shared by both compositors.
//
// ContentVersions follows a document's events and gives every node a content key that changes
// exactly when the node's own pixels (before its effects) change:
//   raster      tile store identity + a counter bumped on its 'pixels' events + its offset
//   text, shape the content signature (every pixel-affecting prop) + offset
//   fill        the fill definition
//   group       a counter bumped on any 'pixels' or 'node' event of a descendant, plus 'tree'
// A 'node' event on the node itself does NOT change its key: that is how an effect param change
// (which emits 'node') keeps the stages before the edited effect cached. 'document' events
// (size, assets, global light) bump the environment key, which every key includes.
//
// EffectCache keeps, per node, the output of each stage plus the style result, under an LRU with
// a byte budget. Bound: EFFECT_CACHE_BYTES (256 MB) and EFFECT_CACHE_NODES (32 nodes) per
// compositor; the node being drawn is never evicted while it is drawn.
import type { DocumentLike } from '../contract';
import type { AnyNode, ChangeEvent, NodeId, Rect, TileStore } from '../types';
import { contentSignature } from '../compositor/content';

export const EFFECT_CACHE_BYTES = 256 * 1024 * 1024;
export const EFFECT_CACHE_NODES = 32;

const storeIds = new WeakMap<TileStore, number>();
let nextStoreId = 1;

function storeId(t: TileStore): number {
  let id = storeIds.get(t);
  if (id === undefined) { id = nextStoreId++; storeIds.set(t, id); }
  return id;
}

export class ContentVersions {
  private ver = new Map<NodeId, number>();
  private tree = 0;
  private env = 0;
  private unsub: (() => void) | null = null;
  private doc: DocumentLike | null = null;

  /** Follows doc (no-op when it is already followed). Without a doc every key is static. */
  follow(doc: DocumentLike | null): void {
    if (doc === this.doc) return;
    this.unsub?.();
    this.unsub = null;
    this.doc = doc;
    this.ver.clear();
    this.env++;
    if (doc) this.unsub = doc.subscribe((ev) => this.onChange(doc, ev));
  }

  private bump(id: NodeId): void {
    this.ver.set(id, (this.ver.get(id) ?? 0) + 1);
  }

  private onChange(doc: DocumentLike, ev: ChangeEvent): void {
    if (ev.kind === 'pixels' || ev.kind === 'node') {
      if (ev.kind === 'pixels') this.bump(ev.nodeId);
      for (let p = doc.parentOf(ev.nodeId); p && p !== doc.root; p = doc.parentOf(p.id)) this.bump(p.id);
    } else if (ev.kind === 'tree') {
      this.tree++;
    } else if (ev.kind === 'document') {
      this.env++;
    }
  }

  get envKey(): string {
    return `e${this.env}`;
  }

  /** Key of the node's own content, or null when it must not be cached (adjustment layers). */
  contentKey(n: AnyNode): string | null {
    const v = this.ver.get(n.id) ?? 0;
    switch (n.type) {
      case 'raster': return `r${storeId(n.tiles)}.${v}@${Math.round(n.x)},${Math.round(n.y)}|${this.envKey}`;
      case 'text':
      case 'shape': return `${contentSignature(n)}@${Math.round(n.x)},${Math.round(n.y)}|${this.envKey}`;
      case 'fill': return `f${JSON.stringify(n.fill)}|${this.envKey}`;
      case 'group': return `g${n.id}.${v}.${this.tree}|${this.envKey}`;
      case 'adjustment': return null;
    }
  }

  dispose(): void {
    this.follow(null);
  }
}

export interface Stored<B> { key: string; buf: B; premul: boolean; bytes: number }

export interface NodeEntry<B> {
  stages: Array<Stored<B>>;
  /** Distance field of the styled content, by content key. */
  dist: { key: string; value: unknown; bytes: number; release?: () => void } | null;
  /** Under-style pictures and the body, by style key. */
  styled: { key: string; value: unknown; bytes: number; release?: () => void } | null;
  /** Auxiliary results (adjust pre() outputs) by key; at most AUX_PER_NODE, oldest dropped first. */
  aux: Map<string, { value: unknown; bytes: number; release?: () => void }>;
  /** Alpha bounds of the styled content (EffectEnv.layerBounds), by content key. A few bytes. */
  bounds?: { key: string; value: Rect } | null;
}

export const AUX_PER_NODE = 6;

export class EffectCache<B> {
  private map = new Map<NodeId, NodeEntry<B>>();
  private pinned = new Set<NodeId>();

  constructor(private release: (b: B) => void, readonly budget = EFFECT_CACHE_BYTES, readonly maxNodes = EFFECT_CACHE_NODES) {}

  /** The node's entry (created on demand), marked most recently used and pinned until unpin. */
  use(id: NodeId): NodeEntry<B> {
    let e = this.map.get(id);
    if (e) this.map.delete(id);
    else e = { stages: [], dist: null, styled: null, aux: new Map() };
    this.map.set(id, e);
    this.pinned.add(id);
    return e;
  }

  unpin(id: NodeId): void {
    this.pinned.delete(id);
    this.evict();
  }

  /** Drops stages from index i on. */
  truncate(e: NodeEntry<B>, i: number): void {
    for (let k = i; k < e.stages.length; k++) this.release(e.stages[k].buf);
    e.stages.length = Math.min(e.stages.length, i);
  }

  setDist(e: NodeEntry<B>, v: NodeEntry<B>['dist']): void {
    e.dist?.release?.();
    e.dist = v;
  }

  setStyled(e: NodeEntry<B>, v: NodeEntry<B>['styled']): void {
    e.styled?.release?.();
    e.styled = v;
  }

  getAux(e: NodeEntry<B>, key: string): unknown {
    const v = e.aux.get(key);
    if (!v) return undefined;
    e.aux.delete(key);
    e.aux.set(key, v);
    return v.value;
  }

  setAux(e: NodeEntry<B>, key: string, v: { value: unknown; bytes: number; release?: () => void }): void {
    e.aux.get(key)?.release?.();
    e.aux.delete(key);
    e.aux.set(key, v);
    while (e.aux.size > AUX_PER_NODE) {
      const [k, old] = e.aux.entries().next().value as [string, { release?: () => void }];
      old.release?.();
      e.aux.delete(k);
    }
  }

  private bytesOf(e: NodeEntry<B>): number {
    let b = (e.dist?.bytes ?? 0) + (e.styled?.bytes ?? 0);
    for (const a of e.aux.values()) b += a.bytes;
    for (const s of e.stages) b += s.bytes;
    return b;
  }

  get bytes(): number {
    let b = 0;
    for (const e of this.map.values()) b += this.bytesOf(e);
    return b;
  }

  get size(): number {
    return this.map.size;
  }

  private evict(): void {
    let total = this.bytes;
    // The most recently used node stays even when it alone exceeds the budget: it is on screen.
    let last: NodeId | undefined;
    for (const id of this.map.keys()) last = id;
    for (const [id, e] of this.map) {
      if (total <= this.budget && this.map.size <= this.maxNodes) break;
      if (this.pinned.has(id) || id === last) continue;
      total -= this.bytesOf(e);
      this.dropEntry(id, e);
    }
  }

  private dropEntry(id: NodeId, e: NodeEntry<B>): void {
    this.truncate(e, 0);
    this.setDist(e, null);
    this.setStyled(e, null);
    e.bounds = null;
    for (const a of e.aux.values()) a.release?.();
    e.aux.clear();
    this.map.delete(id);
  }

  /** Forgets nodes that are not in `live`. */
  sweep(live: ReadonlySet<NodeId>): void {
    for (const [id, e] of this.map) if (!live.has(id)) this.dropEntry(id, e);
  }

  clear(): void {
    for (const [id, e] of this.map) this.dropEntry(id, e);
    this.pinned.clear();
  }
}
