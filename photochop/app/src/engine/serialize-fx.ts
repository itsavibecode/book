// Format 3 pieces of serialisation: assets as blobs and the JSON of effects, adjustment and fill
// nodes. Effects are written as plain JSON copies, so fields this version does not know (from a
// newer file) survive a load and save unchanged; known effect types are validated on read.
import type { SerializedAsset } from './contract';
import type { Asset, Effect, FillDef, RGBA } from './types';
import { decodePng } from './png';
import { makeImageData } from './util';
import { structuredCloneish, validateEffect, validateEffects } from './effects/registry';
import type { PngJob } from './workers/job';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47];

export function isPngBytes(b: Uint8Array): boolean {
  return b.length > 4 && PNG_SIG.every((v, i) => b[i] === v);
}

const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** LUT / field blob: uint32 LE header length, JSON header, zero padding to 4, Float32 LE data. */
export function encodeFloatAsset(header: object, data: Float32Array): Uint8Array {
  const h = new TextEncoder().encode(JSON.stringify(header));
  const start = Math.ceil((4 + h.length) / 4) * 4;
  const out = new Uint8Array(start + data.length * 4);
  new DataView(out.buffer).setUint32(0, h.length, true);
  out.set(h, 4);
  if (littleEndian) out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), start);
  else { const v = new DataView(out.buffer); for (let i = 0; i < data.length; i++) v.setFloat32(start + i * 4, data[i], true); }
  return out;
}

export function decodeFloatAsset(b: Uint8Array): { header: Record<string, unknown>; data: Float32Array } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = v.getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))) as Record<string, unknown>;
  const start = Math.ceil((4 + n) / 4) * 4;
  const count = Math.floor((b.length - start) / 4);
  const data = new Float32Array(count);
  for (let i = 0; i < count; i++) data[i] = v.getFloat32(start + i * 4, true);
  return { header, data };
}

/** JSON metadata only (for assets whose blob is already stored). */
export function assetMeta(a: Asset): SerializedAsset {
  switch (a.kind) {
    case 'lut': return { id: a.id, kind: 'lut', name: a.name, size: a.size };
    case 'field': return { id: a.id, kind: 'field', name: a.name, w: a.w, h: a.h };
    case 'pattern': return { id: a.id, kind: 'pattern', name: a.name, w: a.image.width, h: a.image.height };
  }
}

/** JSON metadata, plus either raw bytes (LUT, field) or a PNG job (pattern). */
export function assetParts(a: Asset): { meta: SerializedAsset; raw?: Uint8Array; job?: PngJob } {
  const key = `asset/${a.id}`;
  switch (a.kind) {
    case 'lut':
      return { meta: { id: a.id, kind: 'lut', name: a.name, size: a.size }, raw: encodeFloatAsset({ kind: 'lut', size: a.size }, a.data) };
    case 'field':
      return { meta: { id: a.id, kind: 'field', name: a.name, w: a.w, h: a.h }, raw: encodeFloatAsset({ kind: 'field', w: a.w, h: a.h }, a.data) };
    case 'pattern': {
      const im = a.image;
      return {
        meta: { id: a.id, kind: 'pattern', name: a.name, w: im.width, h: im.height },
        job: { key, pixels: new Uint8Array(im.data.slice().buffer), w: im.width, h: im.height, channels: 4 },
      };
    }
  }
}

/** Rebuilds an asset; null when its blob is missing or damaged (the reference then draws nothing). */
export function decodeAsset(meta: SerializedAsset, bytes: Uint8Array | undefined): Asset | null {
  if (!bytes) return null;
  try {
    if (meta.kind === 'pattern') {
      const png = decodePng(bytes);
      if (png.channels !== 4) return null;
      const data = new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length);
      return { id: meta.id, kind: 'pattern', name: meta.name, image: makeImageData(png.w, png.h, data) };
    }
    const { data } = decodeFloatAsset(bytes);
    if (meta.kind === 'lut') {
      if (data.length !== meta.size ** 3 * 3) return null;
      return { id: meta.id, kind: 'lut', name: meta.name, size: meta.size, data };
    }
    if (data.length !== meta.w * meta.h * 2) return null;
    return { id: meta.id, kind: 'field', name: meta.name, w: meta.w, h: meta.h, data };
  } catch {
    return null;
  }
}

/** Plain JSON copy of a stack for writing (unknown fields included). */
export function writeEffects(list: readonly Effect[]): Effect[] {
  return list.map((e) => structuredCloneish(e));
}

export function readEffects(raw: unknown): Effect[] {
  return validateEffects(raw);
}

/** An adjustment layer's effect; a damaged one becomes a disabled unknown effect rather than being lost. */
export function readAdjustmentEffect(raw: unknown): Effect {
  return validateEffect(raw) ?? { id: 'missing', type: 'missing', enabled: false, amount: 1, params: {} };
}

const GREY: RGBA = [128, 128, 128, 255];

export function readFill(raw: unknown): FillDef {
  const f = raw as FillDef | undefined;
  if (f && f.kind === 'solid' && Array.isArray(f.color) && f.color.length === 4) return { kind: 'solid', color: [...f.color] as RGBA };
  if (f && f.kind === 'gradient' && f.gradient && Array.isArray(f.gradient.stops)) return structuredCloneish(f);
  if (f && f.kind === 'pattern' && typeof f.asset === 'string') {
    return { kind: 'pattern', asset: f.asset, scale: Number.isFinite(f.scale) ? f.scale : 1, angle: Number.isFinite(f.angle) ? f.angle : 0 };
  }
  return { kind: 'solid', color: GREY };
}

/** Node props format 1 and 2 lack. */
export function nodeDefaults(s: { clip?: unknown; fillOpacity?: unknown }): { clip: boolean; fillOpacity: number } {
  const fo = typeof s.fillOpacity === 'number' && Number.isFinite(s.fillOpacity) ? Math.max(0, Math.min(1, s.fillOpacity)) : 1;
  return { clip: s.clip === true, fillOpacity: fo };
}
