// Image menu operations (canvas rotate / flip, trim, reveal all, crop to selection, the Image
// size and Canvas size results) and Move-tool align and distribute. Every one is a single undo
// step and keeps every layer, mask, text and shape (the engine's document commands).
import { commands as cmds, type AnyNode, type Command, type DocumentLike, type Interpolation, type NodeId, type Rect } from '@/engine';
import { endSessions } from './sessions';
import { activeTab, toast, type DocTab } from './state';
import { transformTargets } from './freeTransform';
import { errorText } from './util';

function tabOrNull(): DocTab | null {
  const t = activeTab.peek();
  if (!t) toast('Open or create a document first');
  return t;
}

/** Closes any transform or crop first, then pushes. */
export function pushDocCommand(make: (doc: DocumentLike) => Command | null, nothing?: string): boolean {
  const tab = tabOrNull();
  if (!tab) return false;
  endSessions();
  try {
    const c = make(tab.doc);
    if (!c) { if (nothing) toast(nothing); return false; }
    tab.doc.history.push(c);
    return true;
  } catch (e) { toast(errorText(e), 'error'); return false; }
}

export const rotateCanvas = (deg: number, expand = true, interp: Interpolation = 'bicubic') =>
  pushDocCommand((d) => cmds.rotateDocument(d, deg, { expand, interpolation: interp }));
export const flipCanvas = (axis: 'h' | 'v') => pushDocCommand((d) => cmds.flipDocument(d, axis));
export const trimCanvas = (mode: 'transparent' | 'top-left' | 'bottom-right') =>
  pushDocCommand((d) => cmds.trimDocument(d, mode), mode === 'transparent' ? 'There is no transparent border to trim' : 'There is no border of that colour to trim');
export const revealAll = () => pushDocCommand((d) => cmds.revealAll(d), 'Nothing lies outside the canvas');

export function cropToSelection(): void {
  const sel = activeTab.peek()?.doc.selection;
  if (!sel) { toast('Make a selection first; the canvas is cropped to its bounds'); return; }
  const b = sel.bounds;
  if (pushDocCommand((d) => ({ ...cmds.resizeCanvas(d, b.w, b.h, -b.x, -b.y), label: 'Crop to selection' }))) toast(`Cropped to ${b.w} x ${b.h} px`);
}

export function applyImageSize(w: number, h: number, interp: Interpolation, dpi: number): void {
  const tab = tabOrNull();
  if (!tab) return;
  const doc = tab.doc;
  const steps: Array<(d: DocumentLike) => Command> = [];
  if (w !== doc.width || h !== doc.height) steps.push((d) => cmds.resizeImage(d, w, h, interp));
  if (dpi !== doc.dpi) steps.push((d) => cmds.setDocumentDpi(d, dpi));
  if (!steps.length) return;
  pushDocCommand((d) => (steps.length === 1 ? steps[0](d) : cmds.batch('Image size', steps.map((s) => s(d)))));
}

/** Canvas size with the old picture placed by an anchor (0, 0.5 or 1 per axis). */
export function applyCanvasSize(w: number, h: number, fx: number, fy: number, deletePixels: boolean): void {
  const tab = tabOrNull();
  if (!tab) return;
  const doc = tab.doc;
  if (w === doc.width && h === doc.height) return;
  const ox = Math.round((w - doc.width) * fx), oy = Math.round((h - doc.height) * fy);
  pushDocCommand((d) => cmds.resizeCanvas(d, w, h, ox, oy, { deletePixels }));
}

// ---- align and distribute ----------------------------------------------------------------------

export type AlignHow = 'left' | 'hcenter' | 'right' | 'top' | 'vmiddle' | 'bottom';

function leaves(n: AnyNode): AnyNode[] { return n.type === 'group' ? n.children.flatMap(leaves) : [n]; }

/** Moves one top-level target by whole pixels (groups move each unlocked leaf). */
function moveCmds(doc: DocumentLike, id: NodeId, dx: number, dy: number): Command[] {
  const n = doc.getNode(id);
  if (!n || (!dx && !dy)) return [];
  return leaves(n).filter((l) => !l.locked).map((l) => cmds.setProps(doc, l.id, { x: l.x + dx, y: l.y + dy }));
}

function targetsWithBounds(doc: DocumentLike): Array<{ id: NodeId; b: Rect }> {
  return transformTargets(doc).flatMap((id) => { const b = doc.contentBounds(id); return b ? [{ id, b }] : []; });
}

function union(list: Rect[]): Rect {
  const x = Math.min(...list.map((r) => r.x)), y = Math.min(...list.map((r) => r.y));
  return { x, y, w: Math.max(...list.map((r) => r.x + r.w)) - x, h: Math.max(...list.map((r) => r.y + r.h)) - y };
}

/** What align lines up against: the selection when there is one, the layers' joint bounds for two or more, else the document. */
export function alignReference(doc: DocumentLike): 'selection' | 'layers' | 'document' {
  if (doc.selection) return 'selection';
  return transformTargets(doc).length > 1 ? 'layers' : 'document';
}

export function align(how: AlignHow): void {
  const tab = tabOrNull();
  if (!tab) return;
  const doc = tab.doc;
  const list = targetsWithBounds(doc);
  if (!list.length) { toast('Select a layer with something on it to align'); return; }
  if (list.some((t) => doc.getNode(t.id)?.locked)) { toast('A locked layer cannot be moved'); return; }
  const kind = alignReference(doc);
  const ref = kind === 'selection' ? doc.selection!.bounds : kind === 'layers' ? union(list.map((t) => t.b)) : { x: 0, y: 0, w: doc.width, h: doc.height };
  const steps: Command[] = [];
  for (const { id, b } of list) {
    let dx = 0, dy = 0;
    if (how === 'left') dx = ref.x - b.x;
    if (how === 'hcenter') dx = ref.x + ref.w / 2 - (b.x + b.w / 2);
    if (how === 'right') dx = ref.x + ref.w - (b.x + b.w);
    if (how === 'top') dy = ref.y - b.y;
    if (how === 'vmiddle') dy = ref.y + ref.h / 2 - (b.y + b.h / 2);
    if (how === 'bottom') dy = ref.y + ref.h - (b.y + b.h);
    steps.push(...moveCmds(doc, id, Math.round(dx), Math.round(dy)));
  }
  if (!steps.length) return;
  endSessions();
  try { doc.history.push(cmds.batch('Align', steps)); } catch (e) { toast(errorText(e), 'error'); }
}

/** Equal gaps between three or more layers, keeping the outer two where they are. */
export function distribute(axis: 'h' | 'v'): void {
  const tab = tabOrNull();
  if (!tab) return;
  const doc = tab.doc;
  const list = targetsWithBounds(doc);
  if (list.length < 3) { toast('Select three or more layers to distribute'); return; }
  if (list.some((t) => doc.getNode(t.id)?.locked)) { toast('A locked layer cannot be moved'); return; }
  const lo = (r: Rect) => (axis === 'h' ? r.x : r.y), size = (r: Rect) => (axis === 'h' ? r.w : r.h);
  list.sort((a, b) => lo(a.b) - lo(b.b));
  const first = list[0].b, lastB = list[list.length - 1].b;
  const span = lo(lastB) + size(lastB) - lo(first);
  const total = list.reduce((s, t) => s + size(t.b), 0);
  const gap = (span - total) / (list.length - 1);
  let at = lo(first);
  const steps: Command[] = [];
  for (const { id, b } of list) {
    const d = Math.round(at - lo(b));
    steps.push(...moveCmds(doc, id, axis === 'h' ? d : 0, axis === 'v' ? d : 0));
    at += size(b) + gap;
  }
  if (!steps.length) return;
  endSessions();
  try { doc.history.push(cmds.batch('Distribute', steps)); } catch (e) { toast(errorText(e), 'error'); }
}
