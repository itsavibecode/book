// Live effects (0.3.0): every action on a layer's effect stack, adjustment and fill layers,
// clipping, auto corrections and the effects clipboard. The Inspector, the Layers panel, the
// menus and the palette all call these, so each action is one history step in one place.
import { signal } from '@preact/signals';
import {
  autoParams, builtinPatterns, commands as cmds, createAdjustmentNode, createEffect, createFillNode, defaultGradients,
  getEffect, listEffects, newId, type AnyNode, type Asset, type Effect, type EffectDefinition, type EffectValue, type FillDef,
  type NodeId, type RGBA,
} from '@/engine';
import { setActiveNode } from './docs';
import { repaint } from './guides';
import { activeNode, addNodeHere } from './layerOps';
import { activeTab, compact, foreground, openModal, sheetState, toast, type DocTab } from './state';
import { errorText } from './util';

/** The effect whose controls are open in the Inspector (one at a time). */
export const openEffectId = signal<string | null>(null);
/** Effects copied with Copy effects (deep copies; pasting gives them new ids). */
export const fxClipboard = signal<Effect[] | null>(null);

export function tabOrToast(): DocTab | null {
  const t = activeTab.peek();
  if (!t) toast('Open or create a document first');
  return t;
}

function run(fn: () => void): boolean {
  try { fn(); return true; } catch (e) { toast(errorText(e), 'error'); return false; }
}

/** The stack the UI shows: an adjustment layer's own effect first, then its extra effects. */
export function effectsOf(n: AnyNode): Effect[] {
  return n.type === 'adjustment' ? [n.effect, ...n.effects] : n.effects;
}

export function enabledCount(n: AnyNode): number {
  return effectsOf(n).filter((e) => e.enabled).length;
}

export function findEffect(n: AnyNode, id: string): Effect | undefined {
  return effectsOf(n).find((e) => e.id === id);
}

/** Effects an adjustment layer can hold: everything except layer styles. */
export function isStackKind(def: EffectDefinition | undefined, styles: boolean): boolean {
  return !!def && (styles ? def.kind === 'style' : def.kind !== 'style');
}

/** Opens the Inspector on compact screens so a freshly added effect is visible. */
function revealInspector(): void {
  if (compact.peek() && sheetState.peek() === 'collapsed') sheetState.value = 'half';
}

// ---- the stack ---------------------------------------------------------------------------------

/** Adds a new effect with default params to a layer (top of its section) and opens it. */
export function addEffect(tab: DocTab, nodeId: NodeId, type: string, params?: Record<string, EffectValue>): string | null {
  const doc = tab.doc;
  const n = doc.getNode(nodeId);
  const def = getEffect(type);
  if (!n || !def) return null;
  // Liquify has nothing to show until it is painted: open the workspace; Apply adds the effect.
  if (def.editor === 'liquify' && !params) { openLiquify(tab, nodeId, null); return null; }
  let e: Effect;
  try { e = createEffect(type); } catch (err) { toast(errorText(err), 'error'); return null; }
  if (params) e.params = { ...e.params, ...params };
  // New effects go to the end of the list, which the UI shows at the bottom of their section,
  // so they run last (adjust and filter) and the existing look is kept as the input.
  // addEffect keeps the id createEffect made, so the new row can be opened straight away.
  if (!run(() => doc.history.push(cmds.addEffect(doc, nodeId, e)))) return null;
  openEffectId.value = e.id;
  revealInspector();
  return e.id;
}

/** Opens the Liquify workspace for a layer (effectId null: a new liquify effect on Apply). */
export function openLiquify(tab: DocTab, nodeId: NodeId, effectId: string | null): void {
  const n = tab.doc.getNode(nodeId);
  if (!n) return;
  if (n.type === 'adjustment') { toast('Liquify works on a layer\'s own pixels; select a pixel, text, shape or fill layer'); return; }
  openModal({ kind: 'liquify', tabKey: tab.key, nodeId, effectId });
}

export function removeEffect(tab: DocTab, nodeId: NodeId, effectId: string): void {
  const n = tab.doc.getNode(nodeId);
  if (n?.type === 'adjustment' && n.effect.id === effectId) { toast('This is the adjustment layer itself; delete the layer to remove it'); return; }
  run(() => tab.doc.history.push(cmds.removeEffect(tab.doc, nodeId, effectId)));
}

export function duplicateEffect(tab: DocTab, nodeId: NodeId, effectId: string): void {
  const n = tab.doc.getNode(nodeId);
  const e = n ? findEffect(n, effectId) : undefined;
  if (!n || !e) return;
  const at = n.effects.findIndex((x) => x.id === effectId);
  run(() => tab.doc.history.push(cmds.addEffect(tab.doc, nodeId, { ...e, id: newId(), params: structuredClone(e.params) }, at < 0 ? 0 : at)));
}

/** Back to the defaults of a new effect (amount included), as one step. */
export function resetEffect(tab: DocTab, nodeId: NodeId, effectId: string): void {
  const n = tab.doc.getNode(nodeId);
  const e = n ? findEffect(n, effectId) : undefined;
  if (!n || !e) return;
  const fresh = createEffect(e.type);
  run(() => tab.doc.history.push(cmds.updateEffect(tab.doc, nodeId, effectId, { amount: fresh.amount, params: fresh.params })));
}

let keySeq = 0;
/** A merge key for one gesture: every patch sent with it becomes one undo step. */
export function newMergeKey(prefix = 'fx'): string {
  return `${prefix}:${++keySeq}`;
}

export function updateEffect(tab: DocTab, nodeId: NodeId, effectId: string, patch: { enabled?: boolean; amount?: number; params?: Record<string, EffectValue> }, mergeKey?: string): void {
  run(() => tab.doc.history.push(cmds.updateEffect(tab.doc, nodeId, effectId, patch, mergeKey)));
}

/** Moves an effect to `index` in the node's own effects list. */
export function moveEffect(tab: DocTab, nodeId: NodeId, effectId: string, index: number): void {
  const n = tab.doc.getNode(nodeId);
  if (!n || n.effects.findIndex((e) => e.id === effectId) === index) return;
  run(() => tab.doc.history.push(cmds.moveEffect(tab.doc, nodeId, effectId, index)));
}

// ---- interactive drags -------------------------------------------------------------------------

let dragDepth = 0;
/** Slider drags: lower CPU quality while the pointer is down so the picture keeps up. */
export function beginInteractive(tab: DocTab | null = activeTab.peek()): void {
  if (!tab) return;
  if (dragDepth++ === 0) { try { tab.compositor.setInteractive(true); } catch { /* GL ignores it */ } }
}

export function endInteractive(tab: DocTab | null = activeTab.peek()): void {
  if (!tab || dragDepth === 0) return;
  if (--dragDepth === 0) {
    try { tab.compositor.setInteractive(false); } catch { /* ignore */ }
    repaint.value++;
  }
}

// ---- whole stacks ------------------------------------------------------------------------------

function cloneList(list: Effect[]): Effect[] {
  return list.map((e) => ({ ...e, params: structuredClone(e.params) }));
}

export function copyEffects(id?: NodeId): void {
  const tab = tabOrToast();
  const n = id && tab ? tab.doc.getNode(id) : activeNode(tab);
  if (!tab || !n) return;
  // An adjustment layer's own effect is the layer; only its extra effects are copied.
  const list = n.effects;
  if (!list.length) { toast('This layer has no effects to copy'); return; }
  fxClipboard.value = cloneList(list);
  toast(`Copied ${list.length} ${list.length === 1 ? 'effect' : 'effects'}`);
}

/** Replaces the layer's whole stack with the copied effects (setEffects), as one undo step. */
export function pasteEffects(id?: NodeId): void {
  const tab = tabOrToast();
  const n = id && tab ? tab.doc.getNode(id) : activeNode(tab);
  const clip = fxClipboard.peek();
  if (!tab || !n) return;
  if (!clip?.length) { toast('Copy effects from a layer first'); return; }
  const list = cloneList(clip).map((e) => ({ ...e, id: newId() }));
  run(() => tab.doc.history.push(cmds.setEffects(tab.doc, n.id, list)));
}

export function clearEffects(id?: NodeId): void {
  const tab = tabOrToast();
  const n = id && tab ? tab.doc.getNode(id) : activeNode(tab);
  if (!tab || !n) return;
  if (!n.effects.length) { toast('This layer has no effects'); return; }
  run(() => tab.doc.history.push(cmds.setEffects(tab.doc, n.id, [])));
}

/** The fx chip: turns every effect off, or back on when all are off (a quick before / after). */
export function toggleAllEffects(tab: DocTab, nodeId: NodeId): void {
  const n = tab.doc.getNode(nodeId);
  if (!n) return;
  const list = effectsOf(n);
  if (!list.length) return;
  const on = !list.some((e) => e.enabled);
  const steps = list.filter((e) => e.enabled !== on).map((e) => cmds.updateEffect(tab.doc, nodeId, e.id, { enabled: on }));
  run(() => tab.doc.history.push(cmds.batch(on ? 'Effects on' : 'Effects off', steps)));
}

export function flattenEffects(): void {
  const tab = tabOrToast();
  const n = activeNode(tab);
  if (!tab || !n) { toast('Select a layer first'); return; }
  if (n.type === 'adjustment') { toast('Use Apply adjustment layer to bake an adjustment layer'); return; }
  if (!n.effects.length) { toast('This layer has no effects to flatten'); return; }
  run(() => tab.doc.history.push(cmds.flattenEffects(tab.doc, n.id)));
}

export function applyAdjustmentLayer(): void {
  const tab = tabOrToast();
  const n = activeNode(tab);
  if (!tab || !n) return;
  if (n.type !== 'adjustment') { toast('Select an adjustment layer first'); return; }
  const parent = tab.doc.parentOf(n.id);
  const i = tab.doc.indexOf(n.id);
  const below = parent && i > 0 ? parent.children[i - 1] : undefined;
  if (!below || below.type !== 'raster') { toast('Apply adjustment layer needs a pixel layer directly below'); return; }
  if (run(() => tab.doc.history.push(cmds.applyAdjustment(tab.doc, n.id)))) setActiveNode(tab, below.id);
}

// ---- adjustment and fill layers ----------------------------------------------------------------

export function addAdjustmentLayer(type: string): void {
  const tab = tabOrToast();
  const def = getEffect(type);
  if (!tab || !def) return;
  let node: AnyNode;
  try { node = createAdjustmentNode(def.name, type); } catch (e) { toast(errorText(e), 'error'); return; }
  if (addNodeHere(tab, node) && node.type === 'adjustment') { openEffectId.value = node.effect.id; revealInspector(); }
}

/** Finds or creates the pattern asset for a built-in pattern; returns the command to add it (if new) and its id. */
export function patternAsset(tab: DocTab, name: string, image: ImageData): { id: string; put: ReturnType<typeof cmds.putAsset> | null } {
  for (const a of tab.doc.assets.values()) if (a.kind === 'pattern' && a.name === name) return { id: a.id, put: null };
  const asset: Asset = { id: newId(), kind: 'pattern', name, image };
  return { id: asset.id, put: cmds.putAsset(tab.doc, asset) };
}

export function addFillLayer(kind: FillDef['kind']): void {
  const tab = tabOrToast();
  if (!tab) return;
  const doc = tab.doc;
  if (kind === 'pattern') {
    const p = builtinPatterns()[0];
    if (!p) { toast('No pattern is available'); return; }
    const { id, put } = patternAsset(tab, p.name, p.image);
    const node = createFillNode('Pattern fill', { kind: 'pattern', asset: id, scale: 1, angle: 0 });
    const at = insertion(tab);
    run(() => doc.history.push(cmds.batch('New pattern fill', [...(put ? [put] : []), cmds.addNode(doc, node, at.parentId, at.index)])));
    setActiveNode(tab, node.id);
    return;
  }
  const fill: FillDef = kind === 'solid'
    ? { kind: 'solid', color: [...foreground.peek()] as RGBA }
    : { kind: 'gradient', gradient: structuredClone(defaultGradients()[0]?.gradient ?? { type: 'linear', stops: [{ pos: 0, color: [0, 0, 0, 255] }, { pos: 1, color: [255, 255, 255, 255] }], angle: 90, scale: 1, reverse: false, dither: false }) };
  addNodeHere(tab, createFillNode(kind === 'solid' ? 'Colour fill' : 'Gradient fill', fill));
}

function insertion(tab: DocTab): { parentId: NodeId | null; index: number } {
  const doc = tab.doc;
  const a = doc.activeId ? doc.getNode(doc.activeId) : undefined;
  if (!a) return { parentId: null, index: doc.root.children.length };
  const parent = doc.parentOf(a.id);
  return { parentId: !parent || parent === doc.root ? null : parent.id, index: doc.indexOf(a.id) + 1 };
}

// ---- clipping ----------------------------------------------------------------------------------

export function toggleClip(id?: NodeId): void {
  const tab = tabOrToast();
  const n = id && tab ? tab.doc.getNode(id) : activeNode(tab);
  if (!tab || !n) return;
  const parent = tab.doc.parentOf(n.id);
  if (!n.clip && (!parent || tab.doc.indexOf(n.id) === 0)) { toast('Clipping needs a layer below this one'); return; }
  run(() => tab.doc.history.push(cmds.setProps(tab.doc, n.id, { clip: !n.clip } as Partial<AnyNode>)));
}

// ---- auto corrections --------------------------------------------------------------------------

const AUTO_NAMES = { levels: 'Auto levels', contrast: 'Auto contrast', colour: 'Auto colour', enhance: 'Auto enhance' } as const;

/** Adds the editable effects that perform an auto correction on the active layer (never bakes). */
export function autoCorrect(kind: keyof typeof AUTO_NAMES): void {
  const tab = tabOrToast();
  const n = activeNode(tab);
  if (!tab) return;
  if (!n || n.type === 'adjustment' || n.type === 'group') { toast('Select a pixel, text, shape or fill layer first'); return; }
  let list: Effect[];
  try { list = autoParams(tab.compositor, tab.doc, kind, n.id); } catch (e) { toast(errorText(e), 'error'); return; }
  if (!list.length) { toast('This layer already uses the full range; nothing to correct'); return; }
  if (run(() => tab.doc.history.push(cmds.batch(AUTO_NAMES[kind], list.map((e) => cmds.addEffect(tab.doc, n.id, e)))))) {
    openEffectId.value = list[0].id;
    revealInspector();
  }
}

// ---- menus ---------------------------------------------------------------------------------------

/** Alt held on the last pointer press or key: Image > Adjustments then adds an adjustment layer. */
export const altHeld = { value: false };
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => { altHeld.value = e.altKey; }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Enter') altHeld.value = e.altKey; }, true);
}

/** Image > Adjustments item: a live effect on the active layer, or an adjustment layer with Alt or when no ordinary layer is active. */
export function adjustFromMenu(type: string): void {
  const tab = tabOrToast();
  if (!tab) return;
  const n = activeNode(tab);
  if (altHeld.value || !n || n.type === 'adjustment') { addAdjustmentLayer(type); return; }
  addEffect(tab, n.id, type);
}

export function filterFromMenu(type: string): void {
  const tab = tabOrToast();
  const n = activeNode(tab);
  if (!tab) return;
  if (!n) { toast('Select a layer to filter'); return; }
  addEffect(tab, n.id, type);
}

export function definitions(kinds: Array<EffectDefinition['kind']>): EffectDefinition[] {
  return listEffects().filter((d) => kinds.includes(d.kind));
}
