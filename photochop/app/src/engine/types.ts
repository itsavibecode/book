// Data model shared by the engine, the tools and the UI. Pure types, no runtime code.
// Rule: everything here is serialisable except the live TileStore / Mask buffers, which
// serialize.ts turns into blobs. Keep this file framework-free.

export type NodeId = string;
export type DocId = string;

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
/** 0..255 per channel, straight (non-premultiplied) alpha. */
export type RGBA = [number, number, number, number];

export const TILE = 256;

/** Row-major 3x3 matrix mapping source space to document space. Affine when m[6] === 0 && m[7] === 0 && m[8] === 1. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];
export type Interpolation = 'nearest' | 'bilinear' | 'bicubic';

/** A ruler guide in document pixels. axis 'h' is a horizontal line at y = pos; 'v' a vertical line at x = pos. */
export interface Guide { id: string; axis: 'h' | 'v'; pos: number }

/** 4 x 4 bicubic Bezier patch, row-major (16 points), in document space. The undistorted grid spans the node's bounds. */
export interface WarpGrid { points: Point[] }
export type WarpPreset = 'none' | 'arc' | 'arch' | 'bulge' | 'flag' | 'wave' | 'fisheye' | 'squeeze';

/** The full Photoshop set. Every mode renders on both compositors since 0.3.0. */
export type BlendMode =
  | 'normal' | 'dissolve'
  | 'darken' | 'multiply' | 'color-burn' | 'linear-burn' | 'darker-color'
  | 'lighten' | 'screen' | 'color-dodge' | 'linear-dodge' | 'lighter-color'
  | 'overlay' | 'soft-light' | 'hard-light' | 'vivid-light' | 'linear-light' | 'pin-light' | 'hard-mix'
  | 'difference' | 'exclusion' | 'subtract' | 'divide'
  | 'hue' | 'saturation' | 'color' | 'luminosity';

/** Blend modes both compositors implement, in Photoshop's menu order (all 27 since 0.3.0). */
export const BLEND_MODES_IMPLEMENTED: readonly BlendMode[] = [
  'normal', 'dissolve',
  'darken', 'multiply', 'color-burn', 'linear-burn', 'darker-color',
  'lighten', 'screen', 'color-dodge', 'linear-dodge', 'lighter-color',
  'overlay', 'soft-light', 'hard-light', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix',
  'difference', 'exclusion', 'subtract', 'divide',
  'hue', 'saturation', 'color', 'luminosity',
];

/** What the UI shows for each mode: British spelling, sentence case. The single source for every blend list. */
export const BLEND_MODE_LABELS: Record<BlendMode, string> = {
  'normal': 'Normal', 'dissolve': 'Dissolve',
  'darken': 'Darken', 'multiply': 'Multiply', 'color-burn': 'Colour burn', 'linear-burn': 'Linear burn', 'darker-color': 'Darker colour',
  'lighten': 'Lighten', 'screen': 'Screen', 'color-dodge': 'Colour dodge', 'linear-dodge': 'Linear dodge (add)', 'lighter-color': 'Lighter colour',
  'overlay': 'Overlay', 'soft-light': 'Soft light', 'hard-light': 'Hard light', 'vivid-light': 'Vivid light', 'linear-light': 'Linear light', 'pin-light': 'Pin light', 'hard-mix': 'Hard mix',
  'difference': 'Difference', 'exclusion': 'Exclusion', 'subtract': 'Subtract', 'divide': 'Divide',
  'hue': 'Hue', 'saturation': 'Saturation', 'color': 'Colour', 'luminosity': 'Luminosity',
};

export type NodeType = 'raster' | 'text' | 'shape' | 'group' | 'adjustment' | 'fill';

// ----- live effects (0.3.0) -----

export type EffectKind = 'adjust' | 'filter' | 'style';

/** One entry in a layer's effect stack, or the single effect of an adjustment layer. */
export interface Effect {
  id: string;
  /** Registry key: 'levels', 'gaussianBlur', 'dropShadow', ... */
  type: string;
  enabled: boolean;
  /** 0..1. Adjust and filter: mix of the effect's output with its input. Style: the style's own opacity. */
  amount: number;
  params: Record<string, EffectValue>;
}

export type EffectValue =
  | number | boolean | string | RGBA | number[] | Point[]
  | GradientDef | { asset: string } | { [key: string]: number };

export interface GradientStop { pos: number; color: RGBA }          // pos 0..1
export interface GradientDef {
  type: 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond';
  stops: GradientStop[];
  angle: number;       // degrees
  scale: number;       // 0.1..1.5 of the layer bounds (document for fill layers)
  reverse: boolean;
  dither: boolean;
}

/** Binary data an effect or fill refers to by id; lives in the document and is serialised as a blob. */
export type Asset =
  | { id: string; kind: 'lut'; name: string; size: number; data: Float32Array }             // size^3 RGB triples, 0..1
  | { id: string; kind: 'pattern'; name: string; image: ImageData }
  | { id: string; kind: 'field'; name: string; w: number; h: number; data: Float32Array };  // liquify displacement, 2 floats per cell

/** Document-wide light for angle-based layer styles ("Use global light"). Degrees. */
export interface GlobalLight { angle: number; altitude: number }

/**
 * A document-sized 8-bit coverage buffer (0 = hidden, 255 = fully shown).
 * Used for layer masks and for the selection. Always exactly doc.width * doc.height bytes.
 */
export interface Mask {
  w: number;
  h: number;
  data: Uint8Array;
}

/** A selection stored inside the document (survives save, reload and .photochop round trips). */
export interface SavedSelection { id: string; name: string; mask: Mask }

/** Selection = mask + cached bounds of its non-zero area (null bounds when empty). */
export interface Selection {
  mask: Mask;
  bounds: Rect;
}

export interface NodeBase {
  id: NodeId;
  type: NodeType;
  name: string;
  visible: boolean;
  locked: boolean;
  /** 0..1 */
  opacity: number;
  blend: BlendMode;
  /** Offset of the node's own coordinate space from document space, in document pixels. Integers for raster nodes. */
  x: number;
  y: number;
  /** Layer mask in document space (not node space). null = no mask. */
  mask: Mask | null;
  /** When false the mask exists but is ignored (Shift-click on the mask thumbnail). */
  maskEnabled: boolean;
  /** Live effect stack, index 0 first (the UI shows index 0 at the top). Adjust and filter effects run in order; styles draw in Photoshop's fixed order. */
  effects: Effect[];
  /** Clipping mask: this layer is clipped to the alpha of the nearest layer below it that is not itself clipped. */
  clip: boolean;
  /** 0..1. Scales the layer's own pixels but not its layer styles (Photoshop's Fill). */
  fillOpacity: number;
}

export interface RasterNode extends NodeBase {
  type: 'raster';
  /** Sparse 256 px RGBA8 tiles in node space (tile (0,0) covers node pixels 0..255). */
  tiles: TileStore;
}

export type TextAlign = 'left' | 'center' | 'right';

export interface TextNode extends NodeBase {
  type: 'text';
  /** Raw text; '\n' separates lines. */
  text: string;
  /** CSS font-family string, e.g. 'system-ui' or '"Georgia", serif'. */
  font: string;
  /** px */
  size: number;
  /** 100..900 */
  weight: number;
  italic: boolean;
  color: RGBA;
  align: TextAlign;
  /** multiplier, 1.2 = 120% */
  lineHeight: number;
  /** px, may be negative */
  letterSpacing: number;
  /** Box width for wrapping; null = point text (no wrap). */
  width: number | null;
  /** Linear part of the node's transform in canvas order [a, b, c, d]: docX = a*nx + c*ny + x, docY = b*nx + d*ny + y. Identity is [1, 0, 0, 1]. */
  matrix: [number, number, number, number];
}

export type ShapeKind = 'rect' | 'ellipse';

export interface ShapeNode extends NodeBase {
  type: 'shape';
  shape: ShapeKind;
  /** Size in node space; the shape occupies (x, y, w, h) in document space. */
  w: number;
  h: number;
  /** Corner radius for rect, ignored for ellipse. */
  radius: number;
  fill: RGBA | null;
  stroke: RGBA | null;
  strokeWidth: number;
  /** Linear part of the node's transform in canvas order [a, b, c, d]: docX = a*nx + c*ny + x, docY = b*nx + d*ny + y. Identity is [1, 0, 0, 1]. */
  matrix: [number, number, number, number];
}

export interface GroupNode extends NodeBase {
  type: 'group';
  /** Bottom to top (index 0 renders first). Same convention everywhere in the engine. */
  children: AnyNode[];
  /** Layers panel disclosure state; persisted. */
  expanded: boolean;
}

export interface AdjustmentNode extends NodeBase {
  type: 'adjustment';
  /** Applied to the composite of everything below it in its group (or to the clipping base when clip is true), through the node's mask, opacity and blend mode. Must be an 'adjust' or 'filter' effect. */
  effect: Effect;
}

export type FillDef =
  | { kind: 'solid'; color: RGBA }
  | { kind: 'gradient'; gradient: GradientDef }
  | { kind: 'pattern'; asset: string; scale: number; angle: number };

export interface FillNode extends NodeBase { type: 'fill'; fill: FillDef }

export type AnyNode = RasterNode | TextNode | ShapeNode | GroupNode | AdjustmentNode | FillNode;

/**
 * Sparse tile storage for one raster node. Keys are `${tx},${ty}` with tx, ty integer tile
 * indices (may be negative). A missing tile is fully transparent. Tile buffers are
 * Uint8ClampedArray of length TILE*TILE*4, RGBA, straight alpha, row-major.
 */
export interface TileStore {
  /** Returns the tile buffer or undefined when the tile does not exist. Never allocates. */
  get(tx: number, ty: number): Uint8ClampedArray | undefined;
  /** Returns the tile, allocating a transparent one if needed. */
  getOrCreate(tx: number, ty: number): Uint8ClampedArray;
  /** Replaces or removes (buf = undefined) a tile. */
  set(tx: number, ty: number, buf: Uint8ClampedArray | undefined): void;
  has(tx: number, ty: number): boolean;
  /** Iterates existing tiles. */
  forEach(fn: (buf: Uint8ClampedArray, tx: number, ty: number) => void): void;
  keys(): string[];
  /** Number of allocated tiles. */
  readonly size: number;
  /** Bounding rect in node pixels of all allocated tiles (null when empty). Not trimmed to non-transparent pixels. */
  bounds(): Rect | null;
  /** Copies a node-space rect into a fresh ImageData (transparent where tiles are missing). */
  read(rect: Rect): ImageData;
  /** Writes an ImageData into node space at (x, y), replacing pixels (no blending). Creates tiles as needed. */
  write(img: ImageData, x: number, y: number): void;
  /** Deep copy. */
  clone(): TileStore;
  /** Drops tiles that are entirely transparent. Returns the number removed. */
  prune(): number;
}

/** Everything the history needs to undo a raster edit: the tiles as they were before and after. */
export interface TilePatch {
  nodeId: NodeId;
  tx: number;
  ty: number;
  /** undefined = tile did not exist */
  before: Uint8ClampedArray | undefined;
  after: Uint8ClampedArray | undefined;
}

export interface DocumentMeta {
  id: DocId;
  name: string;
  width: number;
  height: number;
  /** ms since epoch */
  createdAt: number;
  updatedAt: number;
  /** Small PNG data URL for the start screen's Recent grid, generated on save. */
  thumbnail?: string;
}

/** What changed, so the UI can re-render selectively. */
export type ChangeEvent =
  | { kind: 'pixels'; nodeId: NodeId; rect: Rect }          // rect in document space
  | { kind: 'node'; nodeId: NodeId }                        // props or mask of one node
  | { kind: 'tree' }                                        // add / remove / move / reparent
  | { kind: 'selection' }
  | { kind: 'document' }                                    // name, size, dpi, saved selections, assets, global light
  | { kind: 'active' }                                      // active or selected layer ids
  | { kind: 'guides' };                                     // ruler guides added, moved or removed
