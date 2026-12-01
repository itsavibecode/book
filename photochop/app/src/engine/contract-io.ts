// Part of THE CONTRACT (see contract.ts, which re-exports every name here): persistence,
// autosave, import and export, the project file and the serialised document. Type-only.
import type { CompositorLike, DocumentLike } from './contract';
import type {
  AdjustmentNode, DocId, DocumentMeta, FillNode, GlobalLight, GroupNode, Guide, Mask, NodeId, RasterNode, Rect,
  ShapeNode, TextNode,
} from './types';

// ---------------------------------------------------------------------------------------------
// Persistence (IndexedDB) and autosave
// ---------------------------------------------------------------------------------------------

export type SaveState = 'saved' | 'saving' | 'dirty' | 'error';

export interface AutosaveLike {
  /** Starts watching doc.history and node changes; writes dirty nodes/tiles after the debounce. */
  attach(doc: DocumentLike): void;
  detach(): void;
  /** Immediately writes everything pending (used before close / on pagehide). */
  flush(): Promise<void>;
  readonly state: SaveState;
  /** ms since epoch of the last successful write, 0 if never. */
  readonly savedAt: number;
  subscribe(fn: () => void): () => void;
}

export interface StoreLike {
  listDocuments(): Promise<DocumentMeta[]>;
  loadDocument(id: DocId): Promise<DocumentLike | null>;
  /** Full write of a document (meta, tree, every tile, masks, selection, thumbnail). */
  saveDocument(doc: DocumentLike): Promise<void>;
  deleteDocument(id: DocId): Promise<void>;
  /** Ids of documents that were open in the editor when the page was last unloaded, in tab order. */
  getOpenDocuments(): Promise<DocId[]>;
  setOpenDocuments(ids: DocId[]): Promise<void>;
  /** Generic small key/value for settings (theme, surround, last tool, recent commands). */
  getSetting<T>(key: string, fallback: T): Promise<T>;
  setSetting<T>(key: string, value: T): Promise<void>;
}

// ---------------------------------------------------------------------------------------------
// IO
// ---------------------------------------------------------------------------------------------

export type ExportFormat = 'png' | 'jpeg' | 'webp';

export interface ExportOptions {
  format: ExportFormat;
  /** 0.1..4; 1 = document size. */
  scale: number;
  /** 0..1, used by jpeg/webp only. */
  quality: number;
}

export interface ExportResult {
  blob: Blob;
  width: number;
  height: number;
  /** Suggested filename, e.g. 'Poster.png'. */
  filename: string;
}

export interface ImportedImage {
  bitmap: ImageBitmap;
  name: string;
  width: number;
  height: number;
  /** Human notes about what was lost, e.g. 'GIF: first frame only'. */
  notes: string[];
}

export interface LossItem {
  /** Sentence case, e.g. '3 text layers will be rasterised'. */
  text: string;
}

/** Framework-neutral serialized form. Blobs are PNG-encoded per raster node (lossless) plus masks. */
export interface SerializedDocument {
  json: SerializedDocumentJson;
  /** Keyed as in json: 'layer/<nodeId>' (RGBA PNG of the node's tile bounds), 'mask/<nodeId>' (grey PNG, document size), 'selection' (grey PNG), 'saved/<savedSelectionId>' (grey PNG, document size; format 2), 'asset/<assetId>' (format 3: RGBA PNG for patterns; for LUTs and fields a little-endian uint32 header length, a JSON header, zero padding to 4 bytes, then raw little-endian Float32 data). */
  blobs: Record<string, Blob>;
}

/**
 * Format 1: 0.1.0 files and autosaves (no dpi, guides, saved selections or node matrices).
 * Format 2: 0.2.0 (dpi, guides, saved selections, matrices).
 * Format 3: 0.3.0 and later (effects on every node, clip, fillOpacity, adjustment and fill nodes,
 * assets, global light). Readers accept 1, 2 and 3 and default what older formats lack
 * (dpi 72, no guides, no saved selections, identity matrices, no effects, clip false,
 * fillOpacity 1, global light 120 / 30); anything higher is rejected.
 */
export interface SerializedDocumentJson {
  app: string;          // APP_NAME
  version: string;      // APP_VERSION that wrote the file
  format: 1 | 2 | 3;    // file format revision
  id: DocId;
  name: string;
  width: number;
  height: number;
  createdAt: number;
  updatedAt: number;
  activeId: NodeId | null;
  root: SerializedNode;
  selectionBounds: Rect | null;
  /** Format 2. Missing on read means 72. */
  dpi?: number;
  /** Format 2. Missing on read means none. */
  guides?: Guide[];
  /** Format 2. Mask bytes live in blobs under 'saved/<id>'. Missing on read means none. */
  savedSelections?: Array<{ id: string; name: string }>;
  /** Format 3. Data lives in blobs under 'asset/<id>'. Missing on read means none. */
  assets?: SerializedAsset[];
  /** Format 3. Missing on read means { angle: 120, altitude: 30 }. */
  globalLight?: GlobalLight;
}

/** Asset metadata in document.json (format 3); the pixels or floats are the 'asset/<id>' blob. */
export type SerializedAsset =
  | { id: string; kind: 'lut'; name: string; size: number }
  | { id: string; kind: 'pattern'; name: string; w: number; h: number }
  | { id: string; kind: 'field'; name: string; w: number; h: number };

/** Text and shape nodes carry `matrix` (format 2); format 1 files lack it and readers default it to identity. */
export type SerializedNode =
  | (Omit<RasterNode, 'tiles' | 'mask'> & { mask: boolean; bounds: Rect | null })
  | (Omit<TextNode, 'mask'> & { mask: boolean })
  | (Omit<ShapeNode, 'mask'> & { mask: boolean })
  | (Omit<GroupNode, 'children' | 'mask'> & { mask: boolean; children: SerializedNode[] })
  | (Omit<AdjustmentNode, 'mask'> & { mask: boolean })
  | (Omit<FillNode, 'mask'> & { mask: boolean });

/** Functions '@/io' exports. */
export interface IoApi {
  /** Accepts PNG, JPEG, WebP, GIF (first frame), BMP, SVG. Rejects anything else with a readable Error. */
  importImageFile(file: File | Blob, name?: string): Promise<ImportedImage>;
  /** Which of these files look like images or .photochop projects (by extension or MIME). */
  classifyFiles(files: FileList | File[]): { images: File[]; projects: File[]; other: File[] };
  /** Renders the composite at scale and encodes. */
  exportImage(doc: DocumentLike, compositor: CompositorLike, opts: ExportOptions): Promise<ExportResult>;
  /** What the user loses with this format, in display order: transparency (jpeg), text layers rasterised, shape layers rasterised, N layers flattened, masks baked, N live effects flattened, N adjustment layers merged, selection not saved. Empty for the project format. */
  lossList(doc: DocumentLike, format: ExportFormat | 'photochop'): LossItem[];
  /** Rough encoded size in bytes for the status line ('about 1.2 MB'); may encode once at a smaller scale. */
  estimateSize(doc: DocumentLike, compositor: CompositorLike, opts: ExportOptions): Promise<number>;
  /** .photochop = ZIP (fflate) with document.json + layers/*.png + masks/*.png + thumbnail.png. */
  saveProject(doc: DocumentLike, compositor: CompositorLike): Promise<Blob>;
  openProject(blob: Blob): Promise<DocumentLike>;
  /** Triggers a browser download. */
  downloadBlob(blob: Blob, filename: string): void;
  /** File System Access API when present (showSaveFilePicker), else downloadBlob. Resolves to the handle or null. */
  saveAs(blob: Blob, filename: string, description: string, accept: Record<string, string[]>): Promise<FileSystemFileHandle | null>;
  /** The selection as a greyscale PNG at document size. */
  exportSelection(doc: DocumentLike): Promise<Blob>;
  /** Any image as a selection mask (luminance times alpha), scaled to the document when sizes differ. */
  importSelection(file: File | Blob, doc: DocumentLike): Promise<Mask>;
  /** Writes an image to the system clipboard as PNG. false when the browser refuses. */
  copyImageToClipboard(image: ImageData): Promise<boolean>;
}
