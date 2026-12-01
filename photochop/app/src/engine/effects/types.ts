// The executable half of an effect: the engine-internal shapes every adjust, filter and style
// implements beside its EffectDefinition (contract.ts). The UI never sees these.
//
// Pixel conventions (both paths, see effects-foundation-0.3.0-notes.md):
//  - Coordinates are DOCUMENT pixels (scaled by the pass's `scale` for reduced-resolution passes).
//    GL passes render the whole document; CPU passes render only the region that can be non-empty,
//    so an input read outside its own region is transparent on both paths.
//  - Img buffers are RGBA8. Filter inputs and outputs are PREMULTIPLIED. Style outputs are STRAIGHT
//    (colour plus coverage). Adjusts see straight floats 0..1 with alpha passed through.
import type { Asset, BlendMode, EffectValue, GlobalLight, GradientDef, Rect } from '../types';
import type { EffectDefinition } from '../contract';

export type Params = Record<string, EffectValue>;

/** What every effect may know about its document. */
export interface EffectEnv {
  /** Document size in pixels. */
  docW: number;
  docH: number;
  assets: ReadonlyMap<string, Asset>;
  globalLight: Readonly<GlobalLight>;
  /**
   * Styles only, in passes() and aux(): bounds (document px, or half-document px in interactive
   * mode) of the pixels with alpha > 0 of 'src', clipped to the document; (0, 0, 1, 1) when there
   * are none. Set when the style's usesBounds() is true; computed once per alpha change and shared
   * by every style on the layer, identical on both paths.
   */
  layerBounds?: Rect;
}

/** An RGBA8 buffer covering [x, x + w) x [y, y + h) in (scaled) document pixels. */
export interface Img {
  data: Uint8ClampedArray;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 1 = full resolution; 2 = half (pixel i covers document pixels 2i and 2i + 1), ... */
  scale: number;
}

/** Float data (distance fields, displacement fields) with `channels` floats per pixel, same placement rules as Img. */
export interface FieldImg {
  data: Float32Array;
  x: number;
  y: number;
  w: number;
  h: number;
  channels: 1 | 2 | 3 | 4;
  scale: number;
  /** What a read outside [x, x + w) x [y, y + h) returns per channel (default 0). */
  fill?: ArrayLike<number>;
}

/** A 3D colour lookup table: size^3 RGB triples, red fastest, values 0..1. */
export interface Lut3 { size: number; data: Float32Array }

export type PassInput = Img | FieldImg | Lut3;
export type PassInputs = Record<string, PassInput>;

/**
 * Uniform setter. GL: sets the named uniform of the current program (unknown names are ignored, so
 * a uniform the compiler optimised away is harmless). The CPU half of a pass reads the same values
 * from its closure, so there is no CPU counterpart.
 */
export interface Uniforms {
  f(name: string, v: number): void;
  i(name: string, v: number): void;
  /** uint uniform (hash seeds: `uniform uint u_seed;`). */
  ui(name: string, v: number): void;
  v2(name: string, a: number, b: number): void;
  v3(name: string, a: number, b: number, c: number): void;
  v4(name: string, a: number, b: number, c: number, d: number): void;
  /** float array uniform (declare `uniform float name[N];`). */
  fv(name: string, v: Float32Array): void;
  /** vec4 array uniform (declare `uniform vec4 name[N];`). */
  v4v(name: string, v: Float32Array): void;
  mat3(name: string, rowMajor: ArrayLike<number>): void;
}

/**
 * One full-screen pass. The runner generates, for each input name N:
 *   GLSL: `vec4 N(ivec2 p)` (texelFetch, vec4(0) outside), `vec4 N_bl(vec2 q)` (bilinear, pixel
 *         centres at i + 0.5, transparent outside), `ivec2 N_size`; for Lut3 inputs `vec3 N(vec3 c)`
 *         (trilinear); for FieldImg the same accessors returning the floats in .xyzw.
 *   CPU:  inputs[N] is the Img / FieldImg / Lut3 (use the helpers in img.ts: at, bilinear, lut3).
 * The GLSL must define `vec4 run(ivec2 p)`; p is the output pixel in this pass's (scaled) space.
 * Shared helpers available in every pass and adjust snippet: see glsl.ts (lum, hash, premul ...).
 */
export interface Pass {
  /** Output name; later passes read it under this name. The last pass of an effect is its result. */
  name: string;
  /** 'src' (the effect input), names of earlier passes, aux names (aux()), 'dist' (styles). */
  inputs: string[];
  /** Output resolution divisor, 1 (default), 2, 4 ... The CPU region is scaled to match. */
  scale?: number;
  glsl: string;
  uniforms?(u: Uniforms): void;
  /** Same maths on the CPU: write every pixel of out (its region is already set, data is zeroed). */
  cpu(out: Img, inputs: PassInputs): void;
  /**
   * CPU only: this pass's output is its first input, unchanged (an earlier pass already did this
   * pass's work on the CPU, e.g. three box passes folded into one). GL still runs the pass.
   */
  cpuSkip?: boolean;
  /**
   * CPU only: compute this pass over the effect's region grown by this many pixels (at the pass's
   * scale, clipped to the document). For intermediate results that spread past the final region
   * and are read there by a later pass (multi-pass blurs); GL computes everywhere anyway.
   */
  grow?: number;
}

/** Auxiliary inputs the pipeline builds once (and caches) and hands to passes under `name`. */
export type AuxDecl =
  /**
   * An asset referenced by id: lut -> Lut3, pattern -> Img (straight RGBA8, at its own size,
   * x = y = 0), field -> FieldImg (2 channels, x = y = 0). The effect is skipped (drawn as nothing)
   * when the asset is missing, or is not `assetKind` when that is given.
   */
  | { name: string; kind: 'asset'; id: string; assetKind?: 'lut' | 'pattern' | 'field' }
  /** A GradientDef sampled into a 256 x 1 straight RGBA8 Img (x = y = 0); see ramp.ts. */
  | { name: string; kind: 'ramp'; gradient: GradientDef }
  /** Any small float table built by the effect (a curve, a kernel): FieldImg placed at x = y = 0. */
  | { name: string; kind: 'table'; data: Float32Array; w: number; h: number; channels: 1 | 2 | 3 | 4 };

// ---------------------------------------------------------------------------------------------
// Adjust: pure per-pixel functions on straight floats, fused with their neighbours.
// ---------------------------------------------------------------------------------------------

export interface AdjustCtx {
  /** Document coordinates of px[0] (one row segment is processed per call). */
  x: number;
  y: number;
  /** Pre-pass outputs and aux, by name. */
  inputs: PassInputs;
}

/** Entries per channel in a compiled adjust LUT (sampled at v = i / (LUT_SIZE - 1), linear in between). */
export const LUT_SIZE = 1024;

export interface AdjustImpl<S = unknown> {
  kind: 'adjust';
  /** Params -> whatever the hot loop needs. Called once per params change, never per pixel. */
  prepare(params: Params, env: EffectEnv): S;
  /** True when these params change nothing (the pipeline skips the effect). */
  identity?(s: S): boolean;
  /**
   * Separable-per-channel shortcut: return 3 * LUT_SIZE floats (r curve, g curve, b curve; output
   * 0..1 for input i / (LUT_SIZE - 1)). The pipeline then generates the CPU and GL code itself and
   * cpu / glsl are not needed. Use it for levels, curves, gamma, posterise, exposure ...
   */
  lut?(s: S): Float32Array;
  /**
   * CPU: transform n pixels in place. px holds straight RGBA floats 0..1, stride 4. Alpha (px[i+3])
   * is read-only. Output may leave 0..1; the pipeline clamps after every effect.
   */
  cpu?(px: Float32Array, n: number, s: S, ctx: AdjustCtx): void;
  /**
   * GLSL: define `vec3 $apply(vec3 c, float a, ivec2 p)`. Prefix every global name with `$`
   * (uniforms, helper functions, constants); the pipeline renames `$` per instance so the same
   * effect can appear twice in one fused pass. Inputs from pre()/aux() are read as `$name(p)`.
   */
  glsl?: string;
  /** Set this effect's uniforms; use the same `$`-prefixed names as the GLSL. */
  uniforms?(s: S, u: Uniforms): void;
  /** Neighbourhood inputs computed from this effect's own input before it runs (shadows and highlights: a blurred luminance). An adjust with pre() starts a new fused pass. Input 'src' is premultiplied. */
  pre?(s: S, env: EffectEnv): Pass[];
  /**
   * With pre(): what the pre passes depend on (e.g. the blur radii). Their outputs are cached per
   * node under (stage input + this key), so moving a slider that only the apply step reads (an
   * amount) reuses them. Optional: without it the engine keys on the passes' GLSL and uniform
   * values, which is also correct, just a little more work per frame.
   */
  preKey?(s: S): string;
  /** With pre(): how far (document px) the neighbourhood reaches, so a CPU dirty rect grows enough. */
  reach?(s: S): number;
  aux?(s: S, env: EffectEnv): AuxDecl[];
}

// ---------------------------------------------------------------------------------------------
// Filter: one or more passes over premultiplied RGBA8.
// ---------------------------------------------------------------------------------------------

export interface FilterImpl<S = unknown> {
  kind: 'filter';
  prepare(params: Params, env: EffectEnv): S;
  identity?(s: S): boolean;
  /** How far (document px) an output pixel reads or spreads. Infinity = the whole document. */
  reach(s: S): number;
  /** True when transparent pixels can become visible (blurs, distortions). Grows the CPU region by reach. */
  expandsAlpha(s: S): boolean;
  /** Passes in order. Input 'src' is the effect input (premultiplied); the last pass's output (premultiplied) is the result. */
  passes(s: S, env: EffectEnv): Pass[];
  aux?(s: S, env: EffectEnv): AuxDecl[];
}

// ---------------------------------------------------------------------------------------------
// Style: picture drawn under or over the content, with its own blend mode and opacity (amount).
// ---------------------------------------------------------------------------------------------

/**
 * Photoshop's fixed drawing order, bottom to top. Several instances of one style (drop shadows,
 * strokes ...) draw in REVERSE list order: the instance at index 0, which the UI shows at the top
 * of the list, is drawn last, on top of the others (as in Photoshop's Layer Style dialog).
 */
export const STYLE_ORDER = {
  dropShadow: 10, outerGlow: 20,
  patternOverlay: 30, gradientOverlay: 40, colourOverlay: 50, satin: 60, innerGlow: 70, innerShadow: 80,
  stroke: 90, bevel: 100,
} as const;

export interface StyleImpl<S = unknown> {
  kind: 'style';
  /** 'under' draws into the backdrop before the content (drop shadow, outer glow); 'over' draws onto the content inside the layer. */
  placement: 'under' | 'over';
  /** STYLE_ORDER value. */
  order: number;
  prepare(params: Params, env: EffectEnv): S;
  identity?(s: S): boolean;
  /** How far outside the content's alpha the style can draw (document px). */
  reach(s: S): number;
  /** True when the passes read 'dist': a FieldImg with .x = inside distance, .y = outside distance (px), computed once per layer alpha and shared by every style on the layer. */
  usesDistance?(s: S): boolean;
  /** Passes. Inputs: 'src' = the content after the layer's adjust and filter effects (premultiplied, before fill opacity), 'dist', aux names. The last pass's output is the style picture, STRAIGHT RGBA8. */
  passes(s: S, env: EffectEnv): Pass[];
  aux?(s: S, env: EffectEnv): AuxDecl[];
  /** Blend mode for this instance (usually a 'mode' param). Used when pictures() is absent. */
  blend(s: S): BlendMode;
  /**
   * Optional: the style draws several pictures, each the output of a named pass (STRAIGHT RGBA8),
   * each with its own blend mode, in this order (bevel: shadow, then highlight). All share the
   * style's placement and opacity (amount). Without it, the last pass is the one picture, drawn
   * with blend(s). Return undefined (or an empty list) to fall back to the single picture.
   */
  pictures?(s: S): StylePicture[] | undefined;
  /** True when the passes read env.layerBounds (gradient alignment): the stack then computes it. */
  usesBounds?(s: S): boolean;
}

/** One picture of a multi-picture style (StyleImpl.pictures). */
export interface StylePicture {
  /** Name of the pass whose output is this picture. */
  pass: string;
  blend: BlendMode;
}

// Members are declared with method syntax on purpose: method parameters are bivariant, so an
// AdjustImpl<MyState> is assignable to AdjustImpl<unknown> without `any`.
export type EffectImpl = AdjustImpl | FilterImpl | StyleImpl;

/** What each effect file exports and its folder's index.ts lists. */
export interface EffectModule {
  def: EffectDefinition;
  impl: EffectImpl;
}
