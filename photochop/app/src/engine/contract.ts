// THE CONTRACT between the engine (src/engine, src/io) and the UI (src/app, src/ui, src/tools).
//
// The engine implements every interface and function signature below and re-exports the
// concrete implementations from src/engine/index.ts and src/io/index.ts under EXACTLY these
// names. The UI imports only from '@/engine' and '@/io' and never reaches into engine files.
// If something here turns out to be wrong, change this file first and say so in the hand-over
// note; both sides are built against it in parallel.
//
// Coordinate spaces:
//   document space  : pixels of the document, origin top-left, y down.
//   node space      : document space minus (node.x, node.y). Raster tiles, shape w/h and text
//                     layout live in node space.
//   screen space    : CSS pixels of the viewport canvas; the UI owns the view transform.

import type {
  AdjustmentNode, AnyNode, Asset, BlendMode, ChangeEvent, DocId, DocumentMeta, Effect, EffectKind, EffectValue,
  FillDef, FillNode, GlobalLight, GradientDef, GradientStop, GroupNode, Guide, Interpolation, Mask, Mat3,
  NodeId, Point, RGBA, RasterNode, Rect, SavedSelection, Selection, ShapeNode, TextNode, TileStore,
  WarpGrid, WarpPreset,
} from './types';
import type {
  BrushParams, BrushStrokeLike, ColorRangeOptions, EffectDefinition, EffectParamSpec, LiquifyLike,
  MagneticLassoLike, MaskEditSession, QuickSelectLike, RefineOptions, StrokePoint, WandOptions,
} from './contract-tools';
import type {
  AutosaveLike, ExportFormat, ExportOptions, ExportResult, ImportedImage, IoApi, LossItem, SaveState,
  SerializedAsset, SerializedDocument, SerializedDocumentJson, SerializedNode, StoreLike,
} from './contract-io';

// Split for size; every name below is part of the contract and exported from here.
export type {
  BrushParams, BrushStrokeLike, ColorRangeOptions, EffectDefinition, EffectParamSpec, LiquifyLike,
  MagneticLassoLike, MaskEditSession, ParamScalar, QuickSelectLike, RefineOptions, StrokePoint, WandOptions,
} from './contract-tools';
export type {
  AutosaveLike, ExportFormat, ExportOptions, ExportResult, ImportedImage, IoApi, LossItem, SaveState,
  SerializedAsset, SerializedDocument, SerializedDocumentJson, SerializedNode, StoreLike,
} from './contract-io';

// ---------------------------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------------------------

export interface DocumentLike {
  readonly id: DocId;
  name: string;
  /** Readonly for the UI; changes only through the document commands (resizeCanvas, resizeImage, rotateDocument, ...). */
  readonly width: number;
  readonly height: number;
  /** Invisible root group; its children are the top-level layers, bottom to top. */
  readonly root: GroupNode;
  selection: Selection | null;
  /** The layer that tools paint on / the Inspector shows. */
  activeId: NodeId | null;
  /** Multi-selection in the Layers panel; always contains activeId when non-empty. */
  selectedIds: NodeId[];
  readonly history: HistoryLike;
  /** Increments on every change; cheap to compare in the UI. */
  readonly version: number;
  readonly createdAt: number;
  updatedAt: number;
  /** Pixels per inch, metadata only (Image size dialog, ruler units). Default 72. */
  dpi: number;
  /** Ruler guides, document space. Mutated only through commands. */
  readonly guides: readonly Guide[];
  /** Selections saved in the document. Mutated only through commands. */
  readonly savedSelections: readonly SavedSelection[];
  /** LUTs, patterns and liquify fields that effects and fill layers refer to by id. Mutated through putAsset / removeAsset. */
  readonly assets: ReadonlyMap<string, Asset>;
  /** Shared light for "Use global light" layer styles. Default angle 120, altitude 30. Changed through setGlobalLight. */
  readonly globalLight: Readonly<GlobalLight>;

  getNode(id: NodeId): AnyNode | undefined;
  parentOf(id: NodeId): GroupNode | undefined;
  /** Index of id inside its parent's children. -1 when not found. */
  indexOf(id: NodeId): number;
  /** Depth-first, TOP to BOTTOM as the Layers panel shows them (last child first), with depth. */
  flatten(): Array<{ node: AnyNode; depth: number; parent: GroupNode }>;
  /** Bottom-to-top render order, visible or not, excluding groups themselves (groups are composited by the compositor). */
  activeNode(): AnyNode | undefined;
  /** Document-space bounds of a node's content (tiles bounds, text layout, shape rect). null when empty. */
  nodeBounds(id: NodeId): Rect | null;
  /**
   * Tight document-space bounds of what the node shows: rasters = box of pixels with alpha > 0
   * (integers); text and shape = the same transformed bounds as nodeBounds; groups = union of the
   * children's contentBounds. null when empty. Cached (per tile store), so it is cheap to call on
   * every pointer move. Use it for transform boxes and as the warp grid's source rect.
   */
  contentBounds(id: NodeId): Rect | null;

  /** Subscribe to changes. Returns an unsubscribe function. Every mutation (command do/undo/redo) emits. */
  subscribe(fn: (ev: ChangeEvent) => void): () => void;
  /** Used by commands and sessions to announce a change. The UI never calls this directly. */
  emit(ev: ChangeEvent): void;
}

export interface NewDocumentOptions {
  name: string;
  width: number;
  height: number;
  /** null = transparent background; otherwise a filled 'Background' raster layer is created. */
  background: RGBA | null;
}

// ---------------------------------------------------------------------------------------------
// History: command based, inverse tile patches
// ---------------------------------------------------------------------------------------------

export interface Command {
  /** Shown in the undo button tooltip and the History popover ('Brush', 'Add layer', ...). */
  label: string;
  do(doc: DocumentLike): void;
  undo(doc: DocumentLike): void;
  /**
   * Optional coalescing: when the history's top command is this one and `next` arrives within
   * MERGE_WINDOW_MS, merge returns true after folding next into this (used for slider scrubs,
   * typing, nudges). Default: no merge.
   */
  merge?(next: Command): boolean;
}

export interface HistoryLike {
  /** Executes cmd.do() then records it. Clears the redo stack. */
  push(cmd: Command): void;
  /** Records an already-applied command (raster sessions apply as they go). Clears the redo stack. */
  record(cmd: Command): void;
  undo(): boolean;
  redo(): boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Labels for the History popover, oldest first; `cursor` = how many are applied. */
  readonly labels: readonly string[];
  readonly cursor: number;
  /** Hard cap on retained steps (default 200). Oldest are dropped, their patches freed. */
  limit: number;
  subscribe(fn: () => void): () => void;
  clear(): void;
}

/** Commands are plain factories; the UI pushes them: doc.history.push(cmd.setProps(doc, id, { opacity: 0.5 })). */
export interface CommandFactory {
  /** Insert at parent.children[index] (index = children.length appends on top). */
  addNode(doc: DocumentLike, node: AnyNode, parentId: NodeId | null, index: number): Command;
  removeNodes(doc: DocumentLike, ids: NodeId[]): Command;
  /** Reorder / reparent. index refers to the new parent's children AFTER removal. */
  moveNode(doc: DocumentLike, id: NodeId, newParentId: NodeId | null, index: number): Command;
  /** Shallow prop patch on any node (name, visible, locked, opacity, blend, x, y, text props, shape props, expanded, maskEnabled, clip, fillOpacity, and fill on fill nodes). Mergeable when `mergeKey` is given and equal. */
  setProps(doc: DocumentLike, id: NodeId, patch: Partial<AnyNode>, mergeKey?: string): Command;
  /** Replace a node's mask (null removes). */
  setMask(doc: DocumentLike, id: NodeId, mask: Mask | null): Command;
  setSelection(doc: DocumentLike, sel: Selection | null): Command;
  /** Wraps ids (must share a parent) in a new group at the position of the topmost. */
  groupNodes(doc: DocumentLike, ids: NodeId[], name?: string): Command;
  /** Deep copy inserted directly above the source, named 'X copy'. */
  duplicateNode(doc: DocumentLike, id: NodeId): Command;
  /** Text/shape/group -> raster, preserving look, mask, opacity, blend. */
  rasterizeNode(doc: DocumentLike, id: NodeId): Command;
  /** Merge a raster/text/shape into the raster directly below it (both become one raster). */
  mergeDown(doc: DocumentLike, id: NodeId): Command;
  /** All visible layers -> one raster named 'Background'. */
  flatten(doc: DocumentLike): Command;
  /** Delete pixels inside the selection on a raster node (or clear the whole layer when no selection). */
  clearPixels(doc: DocumentLike, id: NodeId): Command;
  /** Rename document. */
  setDocumentName(doc: DocumentLike, name: string): Command;
  /** Group several commands into one undo step. */
  batch(label: string, cmds: Command[]): Command;

  // saved selections
  /** Stores a copy of doc.selection. */
  saveSelection(doc: DocumentLike, name: string): Command;
  deleteSavedSelection(doc: DocumentLike, id: string): Command;
  renameSavedSelection(doc: DocumentLike, id: string, name: string): Command;
  // guides (document space, undoable)
  addGuide(doc: DocumentLike, axis: 'h' | 'v', pos: number): Command;
  /** Mergeable per guide id. */
  moveGuide(doc: DocumentLike, id: string, pos: number): Command;
  removeGuide(doc: DocumentLike, id: string): Command;
  clearGuides(doc: DocumentLike): Command;
  // layer transforms
  /** Applies m (document space to document space) to each node. Raster: pixels and linked mask are resampled. Text and shape: affine m is composed into matrix/x/y (stays editable); a projective m throws Error('Rasterise this layer first'). Group: recurses. */
  transformNodes(doc: DocumentLike, ids: NodeId[], m: Mat3, interpolation: Interpolation): Command;
  /** Raster only. Bicubic patch warp of the node's pixels and linked mask. */
  warpNode(doc: DocumentLike, id: NodeId, grid: WarpGrid, interpolation: Interpolation): Command;
  /** Cuts the selected pixels of a raster node into a new raster node directly above it ('Layer via cut') or copies them ('Layer via copy'). The new node becomes active. */
  layerViaCut(doc: DocumentLike, id: NodeId): Command;
  layerViaCopy(doc: DocumentLike, id: NodeId): Command;
  /** Paints a band along the selection edge onto a raster node. */
  strokeSelection(doc: DocumentLike, id: NodeId, color: RGBA, width: number, position: 'inside' | 'center' | 'outside'): Command;
  // document transforms: all keep every layer, mask, text and shape (nothing flattens)
  /** New canvas size; (offsetX, offsetY) is where the old origin lands in the new canvas. deletePixels trims raster pixels that fall outside (crop with 'Delete cropped pixels'). Masks, selection, saved selections and guides follow. */
  resizeCanvas(doc: DocumentLike, width: number, height: number, offsetX: number, offsetY: number, opts?: { deletePixels?: boolean }): Command;
  /** Resamples the whole document to a new pixel size (every raster, mask, selection; text and shapes scale through their matrix; guides scale). */
  resizeImage(doc: DocumentLike, width: number, height: number, interpolation: Interpolation): Command;
  /** Rotates the whole document. Multiples of 90 are exact (no resampling loss). Other angles resample rasters; expand grows the canvas to fit. */
  rotateDocument(doc: DocumentLike, degrees: number, opts?: { interpolation?: Interpolation; expand?: boolean }): Command;
  flipDocument(doc: DocumentLike, axis: 'h' | 'v'): Command;
  /** Maps the quad (corners clockwise from top-left, document space) onto a new outW x outH canvas. Text and shape layers are rasterised by this command (the UI warns first). */
  perspectiveCrop(doc: DocumentLike, corners: [Point, Point, Point, Point], outW: number, outH: number, interpolation: Interpolation): Command;
  /** Crops to the bounds of non-transparent pixels ('transparent') or of pixels differing from the top-left / bottom-right colour. Returns null when nothing would change. */
  trimDocument(doc: DocumentLike, mode: 'transparent' | 'top-left' | 'bottom-right'): Command | null;
  /** Grows the canvas so that no layer content is clipped. Returns null when nothing is outside. */
  revealAll(doc: DocumentLike): Command | null;
  setDocumentDpi(doc: DocumentLike, dpi: number): Command;

  // live effects (0.3.0)
  addEffect(doc: DocumentLike, nodeId: NodeId, effect: Effect, index?: number): Command;
  removeEffect(doc: DocumentLike, nodeId: NodeId, effectId: string): Command;
  moveEffect(doc: DocumentLike, nodeId: NodeId, effectId: string, index: number): Command;
  /** Shallow merge into the effect (enabled, amount, params). Mergeable when mergeKey is given and equal, so a slider drag is one undo step. Works for an adjustment node's effect too. */
  updateEffect(doc: DocumentLike, nodeId: NodeId, effectId: string, patch: Partial<Pick<Effect, 'enabled' | 'amount'>> & { params?: Record<string, EffectValue> }, mergeKey?: string): Command;
  /** Replaces the whole stack (paste effects, apply preset). */
  setEffects(doc: DocumentLike, nodeId: NodeId, effects: Effect[]): Command;
  /** Bakes the layer's effects (and styles) into its pixels and empties the stack. Text and shape layers become raster. */
  flattenEffects(doc: DocumentLike, nodeId: NodeId): Command;
  /** Bakes an adjustment layer into the single raster layer directly below it. */
  applyAdjustment(doc: DocumentLike, nodeId: NodeId): Command;
  putAsset(doc: DocumentLike, asset: Asset): Command;
  /** Refused (throws) while any effect or fill still refers to it. */
  removeAsset(doc: DocumentLike, id: string): Command;
  /** Foundation addition: the document's global light (angle and altitude in degrees). Mergeable, so a dial drag is one undo step. */
  setGlobalLight(doc: DocumentLike, light: GlobalLight): Command;
}

/**
 * A raster edit session: tools write into `tiles` freely, the session remembers each touched
 * tile's "before" copy on first write (via markTile / write helpers) and produces one
 * command with inverse patches on commit. Pixels are already applied when commit is called,
 * so the caller uses history.record(cmd), not push.
 */
export interface RasterEditSession {
  readonly node: RasterNode;
  readonly tiles: TileStore;
  /** Call before writing into a tile obtained from tiles.get/getOrCreate so its before-state is captured. Idempotent. */
  markTile(tx: number, ty: number): Uint8ClampedArray;
  /** Convenience: marks every tile the node-space rect touches and returns the rect clamped to integers. */
  markRect(rect: Rect): Rect;
  /** Document-space union of everything marked so far (null when nothing). */
  dirtyBounds(): Rect | null;
  /** Emits a 'pixels' change for the rect (document space) so the compositor refreshes during a gesture. */
  flush(rect?: Rect): void;
  /** Returns the undoable command (already applied). After commit the session is dead. */
  commit(label: string): Command;
  /** Restores every marked tile to its before state and emits. */
  cancel(): void;
}

// ---------------------------------------------------------------------------------------------
// Compositor
// ---------------------------------------------------------------------------------------------

export interface CompositeOptions {
  /** Document-space rect to re-render; omit for the whole document. Implementations may render more. */
  dirty?: Rect;
}

export interface CompositorLike {
  readonly kind: 'gl' | 'cpu';
  /** Document-sized canvas holding the latest composite (straight alpha, transparent where nothing is painted). */
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  /** Resizes internal buffers when the document size changes. */
  resize(width: number, height: number): void;
  /** Composites doc.root bottom-to-top honouring visible, opacity, blend, mask, maskEnabled, group nesting (groups composite their children into a buffer, then blend that buffer with the group's own opacity/blend/mask). */
  composite(doc: DocumentLike, opts?: CompositeOptions): void;
  /** Reads back the composite (whole document when rect omitted). */
  readImageData(rect?: Rect): ImageData;
  /** Flat render of one node alone at document size (for thumbnails, eyedropper on a layer, rasterize). */
  renderNode(doc: DocumentLike, id: NodeId): ImageData;
  /** Live preview for transform gestures: the node (or group, or 'root') is drawn through the matrix or warp instead of in place. null clears. Nothing in the document changes. Must look the same as the committed result for affine matrices within resampling tolerance. */
  setPreview(preview: null | { nodeId: NodeId; matrix?: Mat3; warp?: WarpGrid; interpolation?: Interpolation }): void;
  /** Compare mode: 'off' = normal; 'noEffects' = every live effect, layer style and adjustment layer skipped (the picture before any of them). Applies at the next composite. */
  setCompare(mode: 'off' | 'noEffects'): void;
  /** One layer's result after its effects and styles, before mask/opacity/blend (thumbnails with effects, histogram of a layer). Always full quality. */
  renderNodeWithEffects(doc: DocumentLike, id: NodeId): ImageData;
  /**
   * Interactive quality for slider drags: while on, the CPU path may run filter and style stages
   * at half resolution and upscale them (adjust stages stay full resolution). Turning it off makes
   * the next composite full quality again. GL ignores it (always full quality). Turn it on at the
   * start of a drag and off at the end, then composite once more.
   */
  setInteractive(on: boolean): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------------------------
// Module-level functions the engine exports from '@/engine'
// ---------------------------------------------------------------------------------------------

export interface EngineApi {
  // document
  createDocument(opts: NewDocumentOptions): DocumentLike;
  /** Creates a Document from a bitmap: one raster layer named after the file. */
  documentFromBitmap(bitmap: ImageBitmap, name: string): DocumentLike;
  newId(): string;
  // nodes
  createRasterNode(name: string): RasterNode;
  createTextNode(name: string, props?: Partial<TextNode>): TextNode;
  createShapeNode(name: string, props?: Partial<ShapeNode>): ShapeNode;
  createGroupNode(name: string): GroupNode;
  createTileStore(): TileStore;
  // history
  commands: CommandFactory;
  beginRasterEdit(doc: DocumentLike, nodeId: NodeId): RasterEditSession;
  // compositor
  createCompositor(prefer?: 'auto' | 'gl' | 'cpu'): CompositorLike;
  // text & shape rasterisation (Canvas2D), node space
  measureText(node: TextNode): Rect;            // node-space bounds of the laid-out text
  rasterizeText(node: TextNode): ImageData | null;  // node space, null when empty
  rasterizeShape(node: ShapeNode): ImageData | null;
  // brush
  createBrushStroke(session: RasterEditSession, params: BrushParams, selection: Selection | null): BrushStrokeLike;
  // selection & masks (document space)
  createMask(w: number, h: number, fill?: number): Mask;
  rectMask(w: number, h: number, rect: Rect): Mask;
  ellipseMask(w: number, h: number, rect: Rect): Mask;
  combineMasks(a: Mask | null, b: Mask, op: 'replace' | 'add' | 'subtract' | 'intersect'): Mask;
  invertMask(m: Mask): Mask;
  maskBounds(m: Mask): Rect | null;
  /** Selection from mask, or null when the mask is empty. */
  selectionFromMask(m: Mask): Selection | null;
  selectAll(doc: DocumentLike): Selection;
  /** Pixel-edge outline of the mask for marching ants: flat array of segments [x1,y1,x2,y2,...] in document pixels. */
  maskOutline(m: Mask): Float32Array;
  /** Mask from a raster node's alpha (for 'mask from layer' and magic-select later). */
  maskFromAlpha(doc: DocumentLike, id: NodeId): Mask;
  // fill
  /** Contiguous or global flood fill at a document point on a raster node, tolerance 0..255, respecting the selection. Writes into the session. Returns dirty document rect. */
  floodFill(session: RasterEditSession, doc: DocumentLike, at: Point, color: RGBA, tolerance: number, contiguous: boolean): Rect | null;
  /** Fills the selection (or the whole document when none) with a colour on a raster node. */
  fillSelection(session: RasterEditSession, doc: DocumentLike, color: RGBA): Rect | null;
  // sampling
  /** Reads one pixel of the composite (or one node when nodeId given). Returns null outside the document. */
  samplePixel(compositor: CompositorLike, doc: DocumentLike, at: Point, nodeId?: NodeId): RGBA | null;
  // raster helpers used by tools and io
  /** New raster node from a bitmap placed at (x, y), named `name`. */
  rasterFromBitmap(bitmap: ImageBitmap | HTMLCanvasElement | ImageData, name: string, x?: number, y?: number): RasterNode;
  // persistence
  store: StoreLike;
  createAutosave(): AutosaveLike;
  // serialisation shared by IndexedDB and .photochop
  serializeDocument(doc: DocumentLike): Promise<SerializedDocument>;
  deserializeDocument(s: SerializedDocument): Promise<DocumentLike>;
  // utility
  colorToCss(c: RGBA): string;
  cssToColor(css: string): RGBA | null;

  // matrices
  mat3Identity(): Mat3;
  /** a after b: result maps p -> a(b(p)). */
  mat3Multiply(a: Mat3, b: Mat3): Mat3;
  mat3Translate(tx: number, ty: number): Mat3;
  mat3Scale(sx: number, sy: number, cx?: number, cy?: number): Mat3;
  mat3Rotate(degrees: number, cx?: number, cy?: number): Mat3;
  mat3Skew(degX: number, degY: number, cx?: number, cy?: number): Mat3;
  /** Projective matrix taking the rect's corners to the four destination points (clockwise from top-left). */
  mat3FromQuad(rect: Rect, to: [Point, Point, Point, Point]): Mat3;
  mat3Invert(m: Mat3): Mat3 | null;
  mat3Apply(m: Mat3, p: Point): Point;
  mat3IsAffine(m: Mat3): boolean;
  // selection building
  polygonMask(w: number, h: number, points: Point[], antialias: boolean): Mask;
  magicWand(compositor: CompositorLike, doc: DocumentLike, at: Point, opts: WandOptions): Mask;
  createQuickSelect(compositor: CompositorLike, doc: DocumentLike, opts: { sampleAllLayers: boolean; nodeId?: NodeId; tolerance: number }): QuickSelectLike;
  createMagneticLasso(compositor: CompositorLike, doc: DocumentLike, opts: { width: number; contrast: number; frequency: number }): MagneticLassoLike;
  colorRange(compositor: CompositorLike, doc: DocumentLike, opts: ColorRangeOptions): Mask;
  // selection modification (all return a new mask; soft coverage is preserved, never thresholded unless stated)
  /** True Gaussian, any radius up to 250. */
  featherMask(m: Mask, radius: number): Mask;
  /** Round structuring element. */
  expandMask(m: Mask, px: number): Mask;
  /** Image edges do not count as unselected. */
  contractMask(m: Mask, px: number): Mask;
  smoothMask(m: Mask, radius: number): Mask;
  /** Straddles the edge, width px in total. */
  borderMask(m: Mask, width: number): Mask;
  /** Contiguous, until stable. */
  growSelection(compositor: CompositorLike, doc: DocumentLike, m: Mask, tolerance: number): Mask;
  /** Whole document, against the set of selected colours. */
  similarSelection(compositor: CompositorLike, doc: DocumentLike, m: Mask, tolerance: number): Mask;
  refineMask(compositor: CompositorLike, doc: DocumentLike, m: Mask, opts: RefineOptions): Mask;
  transformMask(m: Mask, mat: Mat3, interpolation: Interpolation): Mask;
  // masks as paint targets
  beginMaskEdit(doc: DocumentLike, nodeId: NodeId): MaskEditSession;
  /** Brush or eraser into a mask: value 255 reveals, 0 hides, greys in between; honours size, hardness, opacity, flow, spacing, pressure and the selection. */
  createMaskStroke(session: MaskEditSession, params: BrushParams, value: number, selection: Selection | null): BrushStrokeLike;
  /** Bucket into a mask (at = null fills the selection or the whole mask). */
  fillMask(session: MaskEditSession, doc: DocumentLike, at: Point | null, value: number, tolerance: number, contiguous: boolean): Rect | null;
  // pixels
  /** Selection-clipped pixels of one node, or of the composite when nodeId is null (Copy merged). null when nothing is there. */
  copyPixels(compositor: CompositorLike, doc: DocumentLike, nodeId: NodeId | null): { image: ImageData; x: number; y: number } | null;
  // warp
  /** bend -100..100 */
  warpGridFor(bounds: Rect, preset: WarpPreset, bend: number): WarpGrid;

  // live effects (0.3.0): registry
  listEffects(): EffectDefinition[];
  getEffect(type: string): EffectDefinition | undefined;
  /** New effect with default params. */
  createEffect(type: string): Effect;
  // nodes
  createAdjustmentNode(name: string, effectType: string): AdjustmentNode;
  createFillNode(name: string, fill: FillDef): FillNode;
  // gradients and patterns
  defaultGradients(): Array<{ name: string; gradient: GradientDef }>;
  builtinPatterns(): Array<{ name: string; image: ImageData }>;
  // gradient and pattern previews for pickers and editors (straight RGBA: draw over a checkerboard)
  /** The gradient with its own type, angle and scale over a w x h box (picker thumbnails). */
  renderGradientChip(def: GradientDef, w: number, h: number): ImageData;
  /** The colours only, left to right, honouring reverse (the gradient editor's bar). */
  renderGradientStrip(def: GradientDef, w: number, h: number): ImageData;
  /** CSS linear-gradient(...) of the stops, for cheap menu chips (ignores type and dither). */
  gradientCss(def: GradientDef, angleDeg?: number): string;
  /** Copy with stops clamped to 0..1 and sorted, colours clamped, scale clamped to 0.1..1.5, at most 64 stops. */
  normaliseGradient(def: GradientDef): GradientDef;
  /** Straight colour (0..255, may be fractional) at t = 0..1 along the gradient, honouring reverse. */
  gradientColourAt(def: GradientDef, t: number): RGBA;
  /** A pattern tiled from the swatch corner at a scale factor (1 = one texel per pixel) and angle in degrees. */
  renderPatternSwatch(image: ImageData, w: number, h: number, scale?: number, angle?: number): ImageData;
  /** Parses an Adobe/Resolve .cube LUT file (1D or 3D). Throws a readable Error on anything else. */
  parseCubeLut(text: string, name: string): Asset;
  // analysis
  /** Histogram of the composite (nodeId omitted) or of one layer after its effects, inside the selection when there is one. */
  histogram(compositor: CompositorLike, doc: DocumentLike, nodeId?: NodeId): { r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array; count: number };
  /** Params for a levels / curves effect that performs the named auto correction on the given layer or composite (0.1 percent clip by default). */
  autoParams(compositor: CompositorLike, doc: DocumentLike, kind: 'levels' | 'contrast' | 'colour' | 'enhance', nodeId?: NodeId): Effect[];
  // liquify
  createLiquify(doc: DocumentLike, nodeId: NodeId, existing?: Asset): LiquifyLike;
}

// Re-export the types the UI needs most, so '@/engine' is the only import.
export type {
  AdjustmentNode, AnyNode, Asset, BlendMode, ChangeEvent, DocId, DocumentMeta, Effect, EffectKind, EffectValue,
  FillDef, FillNode, GlobalLight, GradientDef, GradientStop, GroupNode, Guide, Interpolation, Mask, Mat3,
  NodeId, Point, RGBA, RasterNode, Rect, SavedSelection, Selection, ShapeNode, TextNode, TileStore,
  WarpGrid, WarpPreset,
};
