// Part of THE CONTRACT (see contract.ts, which re-exports every name here): building blocks the
// tools and panels drive (selection building, mask painting, the brush) and the effect registry
// shapes the UI reads to build effect controls. Type-only.
import type { Command } from './contract';
import type { Asset, EffectKind, EffectValue, Mask, NodeId, Point, RGBA, Rect } from './types';

// ---------------------------------------------------------------------------------------------
// Selection building and mask painting (0.2.0)
// ---------------------------------------------------------------------------------------------

export interface QuickSelectLike {
  /** Grows the selection from a brush dab at p (document space) with the given radius. Call for every pointer sample. */
  stroke(p: Point, radius: number): void;
  /** Mask accumulated so far (document sized). Same object across calls. */
  readonly mask: Mask;
}

export interface MagneticLassoLike {
  /** First anchor. */
  start(p: Point): void;
  /** Edge-following path from the last anchor to p, for live display. Does not commit. */
  trace(p: Point): Point[];
  /** Commits the traced path up to p as fixed points (also called automatically every `frequency` pixels). */
  anchor(p: Point): void;
  /** Removes the last anchor (Backspace). */
  undoAnchor(): void;
  /** All committed points so far. */
  readonly points: readonly Point[];
  /** Closes the path back to the start along edges and returns the full polygon. */
  close(): Point[];
}

/** Painting into a layer mask. Mirrors RasterEditSession: mark, write, flush, commit one undoable command. */
export interface MaskEditSession {
  readonly nodeId: NodeId;
  readonly mask: Mask;
  /** Call before writing into mask.data inside the rect so the before-state is captured. */
  markRect(rect: Rect): Rect;
  flush(rect?: Rect): void;
  commit(label: string): Command;
  cancel(): void;
}

export interface WandOptions { tolerance: number; contiguous: boolean; antialias: boolean; sampleAllLayers: boolean; nodeId?: NodeId }

export interface ColorRangeOptions {
  /** 'sampled' uses `samples`; the others are fixed ranges. */
  range: 'sampled' | 'reds' | 'yellows' | 'greens' | 'cyans' | 'blues' | 'magentas' | 'highlights' | 'midtones' | 'shadows';
  samples: RGBA[];
  /** 0..200, how far from the samples a colour may be and still be partly selected. */
  fuzziness: number;
  invert: boolean;
  /** Restrict to this selection when given. */
  within: Mask | null;
}

export interface RefineOptions {
  /** Edge detection band in pixels (0 = off): inside the band, coverage is recomputed from colour so hair and soft edges are kept. */
  radius: number;
  /** 0..100 */
  smooth: number;
  /** px, 0..250 */
  feather: number;
  /** 0..100 percent */
  contrast: number;
  /** -100..100 percent */
  shiftEdge: number;
}

// ---------------------------------------------------------------------------------------------
// Brush engine (stamp based), used by Brush and Eraser
// ---------------------------------------------------------------------------------------------

export interface BrushParams {
  /** Diameter in document pixels, 1..1000. */
  size: number;
  /** 0..1 (0 = fully soft, 1 = hard edge with 1 px antialiasing). */
  hardness: number;
  /** 0..1 maximum coverage a single stroke can reach. */
  opacity: number;
  /** 0..1 coverage each dab adds. */
  flow: number;
  /** Dab spacing as a fraction of size, 0.01..2 (default 0.1). */
  spacing: number;
  color: RGBA;
  pressureSize: boolean;
  pressureOpacity: boolean;
  mode: 'paint' | 'erase';
}

export interface StrokePoint {
  /** Document space. */
  x: number;
  y: number;
  /** 0..1; mouse reports 0.5. */
  pressure: number;
}

export interface BrushStrokeLike {
  begin(p: StrokePoint): void;
  move(p: StrokePoint): void;
  /** Finishes the stroke; the session now holds the final pixels. Returns the document-space dirty rect (null if nothing painted). */
  end(): Rect | null;
}

// ---------------------------------------------------------------------------------------------
// Effect registry (0.3.0): what the UI reads to build effect controls
// ---------------------------------------------------------------------------------------------

export interface EffectParamSpec {
  key: string;
  label: string;                       // sentence case
  kind: 'number' | 'angle' | 'bool' | 'select' | 'color' | 'gradient' | 'asset' | 'custom';
  min?: number; max?: number; step?: number; unit?: string;
  default: EffectValue;
  options?: Array<[string, string]>;   // select: value, label
  /** Tooltip: why you would move this control. Required. */
  why: string;
  /** Optional sub-heading inside the effect's panel. */
  group?: string;
  /** Foundation addition: a length in document pixels. resizeImage and transformNodes scale it with the content (number params only). */
  scalesWithSize?: boolean;
  /**
   * 0.3.0: the control only matters while param `key` has one of `is` (its default counts when
   * the param is missing), e.g. Stroke's gradient only when Fill is 'gradient'. The UI hides it
   * otherwise. The value is still stored and kept.
   */
  showWhen?: { key: string; is: ParamScalar | readonly ParamScalar[] };
  /** 0.3.0, kind 'asset' only (required there): which kind of asset the id must point at. */
  assetKind?: 'lut' | 'pattern' | 'field';
}

/** A select, toggle or number value a showWhen condition compares with. */
export type ParamScalar = string | number | boolean;

export interface EffectDefinition {
  type: string;
  kind: EffectKind;
  name: string;                        // 'Levels', 'Gaussian blur', 'Drop shadow'
  /** Menu and search grouping: 'Tone' | 'Colour' | 'Blur' | 'Sharpen' | 'Noise' | 'Pixelate' | 'Stylise' | 'Distort' | 'Lens' | 'Layer style'. */
  category: string;
  /** One line for the search result and the tooltip: when to reach for it. */
  summary: string;
  params: EffectParamSpec[];
  /** Custom editor the UI shows instead of (or above) the generated controls: 'curves' | 'levels' | 'hueSat' | 'colourBalance' | 'blackWhite' | 'channelMixer' | 'selectiveColour' | 'gradientMap' | 'liquify' | 'lut'. */
  editor?: string;
  /** Styles only: whether several instances may sit on one layer (drop shadow, stroke ...). */
  multiple?: boolean;
  /** Foundation addition: the amount a new instance starts with (default 1). Drop shadow uses 0.75 as Photoshop does. */
  defaultAmount?: number;
  /** Short text for the stack row from the current params, e.g. '12 px, 40%'. */
  describe(params: Record<string, EffectValue>): string;
}

export interface LiquifyLike {
  /** One brush dab; called for every pointer sample while the button is down. from is the previous point (push uses the movement). */
  dab(tool: 'push' | 'bloat' | 'pucker' | 'twirlCw' | 'twirlCcw' | 'reconstruct' | 'smooth', at: Point, from: Point, size: number, pressure: number, density: number): void;
  reset(): void;
  /** Displacement field so far, to store as an asset and reference from a 'liquify' effect. */
  toAsset(name: string): Asset;
}
