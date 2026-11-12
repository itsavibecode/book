// Marching-ants paths, rebuilt off the pointer path. Small masks are traced right away; masks
// over a million pixels go to a worker and the previous outline stays on screen until the new
// one arrives, so a pointer gesture never waits for an outline.
import { signal } from '@preact/signals';
import type { Mask } from '@/engine';
import { computeOutline, type OutlineResult } from './outline';
import AntsWorker from './antsWorker?worker&inline';

export interface Ants { path: Path2D; soft: boolean; softCount: number; core: boolean; bounds: OutlineResult['bounds'] }

interface Slot {
  mask: Mask | null;
  version: unknown;
  ready: Ants | null;
  /** Request in flight (id) and the newest one wanted after it. */
  pending: number;
  want: { mask: Mask; version: unknown } | null;
}

const SYNC_LIMIT = 1_000_000;
/** Bumped whenever a new outline is ready (the status bar reads the facts that come with it). */
export const antsReady = signal(0);
const slots = new Map<string, Slot>();
let worker: Worker | null = null;
let workerFailed = false;
let nextId = 1;
const waiting = new Map<number, { slot: string; mask: Mask; version: unknown; onReady(): void }>();

function toAnts(r: OutlineResult): Ants {
  const p = new Path2D();
  const s = r.seg;
  for (let i = 0; i + 3 < s.length; i += 4) { p.moveTo(s[i], s[i + 1]); p.lineTo(s[i + 2], s[i + 3]); }
  return { path: p, soft: r.soft, softCount: r.softCount, core: r.core, bounds: r.bounds };
}

function getWorker(): Worker | null {
  if (worker || workerFailed) return worker;
  try {
    worker = new AntsWorker();
    worker.onmessage = (e: MessageEvent<OutlineResult & { id: number }>) => {
      const job = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (!job) return;
      const slot = slots.get(job.slot);
      if (!slot) return;
      slot.pending = 0;
      slot.mask = job.mask;
      slot.version = job.version;
      slot.ready = toAnts(e.data);
      antsReady.value++;
      job.onReady();
      if (slot.want && (slot.want.mask !== job.mask || slot.want.version !== job.version)) {
        const w = slot.want;
        slot.want = null;
        request(job.slot, slot, w.mask, w.version, job.onReady);
      }
    };
    worker.onerror = () => { workerFailed = true; worker = null; };
  } catch {
    workerFailed = true;
  }
  return worker;
}

function request(name: string, slot: Slot, mask: Mask, version: unknown, onReady: () => void): void {
  const w = mask.w * mask.h > SYNC_LIMIT ? getWorker() : null;
  if (!w) {
    slot.mask = mask;
    slot.version = version;
    slot.ready = toAnts(computeOutline(mask.w, mask.h, mask.data));
    queueMicrotask(() => { antsReady.value++; });
    return;
  }
  const id = nextId++;
  slot.pending = id;
  waiting.set(id, { slot: name, mask, version, onReady });
  const copy = mask.data.slice();
  w.postMessage({ id, w: mask.w, h: mask.h, data: copy }, [copy.buffer]);
}

/**
 * The outline for `mask` in a named slot ('doc', 'preview'). Returns the newest outline that is
 * ready, which may still belong to the previous mask while a big one is being traced.
 */
export function antsFor(name: string, mask: Mask, version: unknown, onReady: () => void): Ants | null {
  let slot = slots.get(name);
  if (!slot) { slot = { mask: null, version: undefined, ready: null, pending: 0, want: null }; slots.set(name, slot); }
  if (slot.mask === mask && slot.version === version) return slot.ready;
  if (slot.pending) {
    slot.want = { mask, version };
    return slot.ready;
  }
  request(name, slot, mask, version, onReady);
  return slot.ready && slot.mask === mask ? slot.ready : slot.ready;
}

/** Facts about a selection for the status bar, from the 'doc' slot when it matches. */
export function antsInfo(name: string, mask: Mask): Ants | null {
  const slot = slots.get(name);
  return slot && slot.mask === mask ? slot.ready : null;
}
