// Builds the auxiliary inputs effects declare (aux()): assets, gradient ramps and small tables,
// as CPU PassInputs or GL textures. GL textures are cached per source object (an asset object is
// replaced, never mutated, by putAsset), so a LUT uploads once.
import type { Asset } from '../types';
import type { GlRunner } from './gl-runner';
import type { GlInput } from './passes';
import { gradientRamp, rampKey, RAMP_SIZE } from './ramp';
import type { AuxDecl, EffectEnv, PassInput } from './types';

/** CPU input for one declaration, or null when its asset is missing (the effect is then skipped). */
export function auxCpu(d: AuxDecl, env: EffectEnv): PassInput | null {
  switch (d.kind) {
    case 'asset': {
      const a = env.assets.get(d.id);
      return a ? assetInput(a) : null;
    }
    case 'ramp':
      return { data: gradientRamp(d.gradient), x: 0, y: 0, w: RAMP_SIZE, h: 1, scale: 1 };
    case 'table':
      return { data: d.data, x: 0, y: 0, w: d.w, h: d.h, channels: d.channels, scale: 1 };
  }
}

function assetInput(a: Asset): PassInput {
  switch (a.kind) {
    case 'lut': return { size: a.size, data: a.data };
    case 'pattern': return { data: a.image.data, x: 0, y: 0, w: a.image.width, h: a.image.height, scale: 1 };
    case 'field': return { data: a.data, x: 0, y: 0, w: a.w, h: a.h, channels: 2, scale: 1 };
  }
}

/** All declarations as CPU inputs; null when any asset is missing. */
export function auxAllCpu(decls: AuxDecl[] | undefined, env: EffectEnv): Record<string, PassInput> | null {
  const out: Record<string, PassInput> = {};
  for (const d of decls ?? []) {
    const v = auxCpu(d, env);
    if (!v) return null;
    out[d.name] = v;
  }
  return out;
}

/** GL texture cache for aux sources, owned by one runner (one GL context). */
export class GlAux {
  private byObject = new WeakMap<object, GlInput>();
  private ramps = new Map<string, GlInput>();
  private owned: WebGLTexture[] = [];

  constructor(private r: GlRunner) {}

  private keep(tex: WebGLTexture): WebGLTexture {
    this.owned.push(tex);
    return tex;
  }

  input(d: AuxDecl, env: EffectEnv): GlInput | null {
    switch (d.kind) {
      case 'asset': {
        const a = env.assets.get(d.id);
        if (!a) return null;
        let hit = this.byObject.get(a);
        if (!hit) {
          hit = this.assetTex(a);
          this.byObject.set(a, hit);
        }
        return hit;
      }
      case 'ramp': {
        const k = rampKey(d.gradient);
        let hit = this.ramps.get(k);
        if (!hit) {
          if (this.ramps.size > 64) this.clearRamps();
          hit = { kind: 'img', tex: this.r.uploadRgba8(RAMP_SIZE, 1, gradientRamp(d.gradient)), w: RAMP_SIZE, h: 1, scale: 1 };
          this.ramps.set(k, hit);
        }
        return hit;
      }
      case 'table': {
        let hit = this.byObject.get(d.data);
        if (!hit) {
          hit = { kind: 'field', tex: this.keep(this.r.uploadFloat(d.w, d.h, d.channels, d.data)), w: d.w, h: d.h, channels: d.channels, scale: 1 };
          this.byObject.set(d.data, hit);
        }
        return hit;
      }
    }
  }

  private assetTex(a: Asset): GlInput {
    switch (a.kind) {
      case 'lut': return { kind: 'lut3', tex: this.keep(this.r.uploadLut3(a.size, a.data)), size: a.size };
      case 'pattern': return { kind: 'img', tex: this.keep(this.r.uploadRgba8(a.image.width, a.image.height, a.image.data)), w: a.image.width, h: a.image.height, scale: 1 };
      case 'field': return { kind: 'field', tex: this.keep(this.r.uploadFloat(a.w, a.h, 2, a.data)), w: a.w, h: a.h, channels: 2, scale: 1 };
    }
  }

  all(decls: AuxDecl[] | undefined, env: EffectEnv): Record<string, GlInput> | null {
    const out: Record<string, GlInput> = {};
    for (const d of decls ?? []) {
      const v = this.input(d, env);
      if (!v) return null;
      out[d.name] = v;
    }
    return out;
  }

  private clearRamps(): void {
    for (const v of this.ramps.values()) this.r.deleteTexture(v.tex);
    this.ramps.clear();
  }

  dispose(): void {
    this.clearRamps();
    for (const t of this.owned) this.r.deleteTexture(t);
    this.owned = [];
    this.byObject = new WeakMap();
  }
}
