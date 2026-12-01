// The seam for custom effect editors and asset pickers.
//
// An effect whose definition names an `editor` ('curves', 'levels', 'hueSat', ...) gets the
// generated controls until a component is registered under that key. A gradient param and an
// asset param (pattern, LUT) get a chip that opens a registered picker, or a simple menu of the
// presets when none is registered.
//
// To add one: create a file `src/ui/effects/editors/<anything>.editor.tsx` that calls
// `registerEditor` or `registerPicker` at module level. `./index.ts` loads every such file with
// import.meta.glob, so nothing else has to be edited.
import type { ComponentType } from 'preact';
import type { Asset, Command, Effect, EffectDefinition, EffectValue, GradientDef, NodeId } from '@/engine';
import type { DocTab } from '@/app/state';

/** What every effect editor receives. */
export interface EffectEditorProps {
  tab: DocTab;
  /** The layer (or adjustment layer) the effect sits on. */
  nodeId: NodeId;
  /** Current effect, fresh on every document change (read params from here, never cache them). */
  effect: Effect;
  def: EffectDefinition;
  /**
   * Shallow-merges params into the effect. Every call with the same mergeKey inside one gesture
   * becomes ONE undo step; without a key each call is its own step.
   */
  patch(params: Record<string, EffectValue>, mergeKey?: string): void;
  /**
   * Call on pointerdown of any continuous drag (a curve point, a levels handle): returns the merge
   * key to pass to every patch of that drag and switches the compositor to interactive quality.
   */
  beginDrag(): string;
  /** Call on pointerup / pointercancel; restores full quality and repaints once. */
  endDrag(): void;
  /**
   * The generated controls, for the params the editor does not draw itself. Render it with
   * `only` (keys to show) or `skip` (keys to leave out); without either it renders every param.
   */
  Generated: ComponentType<{ only?: string[]; skip?: string[] }>;
}

export interface EditorEntry {
  component: ComponentType<EffectEditorProps>;
  /** 'replace': the editor is the whole panel. 'above': the generated controls follow it. */
  placement?: 'replace' | 'above';
}

const editors = new Map<string, EditorEntry>();

export function registerEditor(key: string, entry: EditorEntry): void {
  editors.set(key, entry);
}

export function getEditor(key: string | undefined): EditorEntry | undefined {
  return key ? editors.get(key) : undefined;
}

// ---- pickers -------------------------------------------------------------------------------------

/** A gradient picker (the gradient editor). Rendered inside a popover the chip owns. */
export interface GradientPickerProps {
  tab: DocTab;
  value: GradientDef;
  /** Same merge-key contract as EffectEditorProps.patch. */
  onChange(next: GradientDef, mergeKey?: string): void;
  beginDrag(): string;
  endDrag(): void;
  /** Closes the popover (Done / Escape are handled by the chip as well). */
  onClose(): void;
  /** What is being edited, e.g. "Gradient of Gradient overlay". */
  label: string;
}

export type AssetKind = Asset['kind'];

/** A pattern or LUT picker. It may add assets with commands.putAsset before calling onChange. */
export interface AssetPickerProps {
  tab: DocTab;
  kind: AssetKind;
  /** Current asset id ('' when none). */
  value: string;
  onChange(assetId: string): void;
  onClose(): void;
  label: string;
  /**
   * Builds the command that points the param at an asset id without running it, so a picker that
   * creates an asset can push putAsset and the change as ONE undo step (cmds.batch).
   */
  setVia?(assetId: string): Command | null;
}

const gradientPickers: Array<ComponentType<GradientPickerProps>> = [];
const assetPickers = new Map<AssetKind, ComponentType<AssetPickerProps>>();

export function registerPicker(kind: 'gradient', component: ComponentType<GradientPickerProps>): void;
export function registerPicker(kind: AssetKind, component: ComponentType<AssetPickerProps>): void;
export function registerPicker(kind: 'gradient' | AssetKind, component: ComponentType<GradientPickerProps> | ComponentType<AssetPickerProps>): void {
  if (kind === 'gradient') gradientPickers.splice(0, gradientPickers.length, component as ComponentType<GradientPickerProps>);
  else assetPickers.set(kind, component as ComponentType<AssetPickerProps>);
}

export function getGradientPicker(): ComponentType<GradientPickerProps> | undefined {
  return gradientPickers[0];
}

export function getAssetPicker(kind: AssetKind): ComponentType<AssetPickerProps> | undefined {
  return assetPickers.get(kind);
}
