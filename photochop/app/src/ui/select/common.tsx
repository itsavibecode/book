// Shared pieces for the selection dialogs: canvas lock, live mask preview with busy / error /
// empty states, a labelled slider row, a mask thumbnail, and Enter-to-apply.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { maskBounds, type Mask } from '@/engine';
import { canvasMode, LOCKED_MODE, previewSel, type CanvasMode, type Matte } from '@/app/selectionState';
import { closeModal, type DocTab } from '@/app/state';
import { cancelTransformSelection } from '@/app/transformSelection';
import { errorText } from '@/app/util';
import { NumberField, Slider } from '../primitives/controls';
import { tip } from '../primitives/Tooltip';

export function closeSel(): void {
  previewSel.value = null;
  closeModal('sel');
}

/** While the dialog is open the canvas belongs to it (pan and zoom still work). */
export function useCanvasMode(mode: CanvasMode = LOCKED_MODE): void {
  // Layout effect: the canvas belongs to the dialog before the first click can reach it.
  useLayoutEffect(() => {
    cancelTransformSelection();
    canvasMode.value = mode;
    return () => { if (canvasMode.peek() === mode) canvasMode.value = null; previewSel.value = null; };
  }, [mode]);
}

export type PreviewState =
  | { status: 'idle'; mask: null }
  | { status: 'busy'; mask: Mask | null }
  | { status: 'ready'; mask: Mask; empty: boolean }
  | { status: 'error'; mask: null; error: string };

/**
 * Recomputes a mask a moment after its inputs settle and shows it on the canvas. `compute`
 * returning null means "nothing to show yet" (the idle / empty state).
 */
export function useMaskPreview(tab: DocTab, compute: () => Mask | null, deps: unknown[], matte: Matte = 'ants', delay = 140): PreviewState {
  const [state, setState] = useState<PreviewState>({ status: 'idle', mask: null });
  const latest = useRef<Mask | null>(null);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ status: 'busy', mask: s.mask }));
    const t = setTimeout(() => {
      try {
        const m = compute();
        if (!alive) return;
        latest.current = m;
        if (!m) { setState({ status: 'idle', mask: null }); previewSel.value = { tabKey: tab.key, mask: null, matte }; return; }
        const empty = !maskBounds(m);
        setState({ status: 'ready', mask: m, empty });
        previewSel.value = { tabKey: tab.key, mask: empty ? null : m, matte, version: performance.now() };
      } catch (e) {
        if (!alive) return;
        latest.current = null;
        setState({ status: 'error', mask: null, error: errorText(e) });
        previewSel.value = null;
      }
    }, delay);
    return () => { alive = false; clearTimeout(t); };
  }, deps);
  // Switching the view only changes how the same mask is drawn.
  useEffect(() => {
    const p = previewSel.peek();
    if (p && p.tabKey === tab.key) previewSel.value = { ...p, matte };
  }, [matte]);
  useEffect(() => () => { previewSel.value = null; }, []);
  return state;
}

/** One line under the controls: what the preview is doing, or why Apply cannot run. */
export function PreviewStatus({ state, idle, empty }: { state: PreviewState; idle?: string; empty?: string }) {
  let text = '';
  let cls = 'sel-status';
  if (state.status === 'busy') text = 'Working on the preview...';
  else if (state.status === 'error') { text = state.error; cls += ' error'; }
  else if (state.status === 'idle') text = idle ?? '';
  else if (state.empty) text = empty ?? 'Nothing would be left selected, so Apply keeps the current selection.';
  return <p class={cls} role="status" aria-live="polite" data-testid="sel-status">{text}</p>;
}

/** Label, slider and number field on one grid row. */
export function SliderRow({ label, why, value, min, max, step = 1, decimals = 0, unit, onChange, testid }: {
  label: string; why: string; value: number; min: number; max: number; step?: number; decimals?: number; unit?: string;
  onChange(v: number): void; testid?: string;
}) {
  return (
    <>
      <span class="fg-label" {...tip(label, why)}>{label}</span>
      <span class="ctl">
        <Slider value={value} min={min} max={max} step={step} onInput={onChange} label={label} width={140} testid={testid ? `${testid}-slider` : undefined} />
        <NumberField value={value} min={min} max={max} step={step} decimals={decimals} unit={unit} onChange={onChange} label={`${label} value`} testid={testid} />
      </span>
    </>
  );
}

/** Enter anywhere in the dialog (except on a button) runs `apply`. */
export function EnterApplies({ apply, children }: { apply(): void; children: ComponentChildren }) {
  // The newest apply (after the field's value re-rendered), not the one from this render.
  const ref = useRef(apply);
  ref.current = apply;
  return (
    <div
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.defaultPrevented) return;
        const t = e.target as HTMLElement;
        if (t.tagName === 'BUTTON' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return;
        e.preventDefault();
        // Let a number field commit its typed value first (it does so in its own keydown).
        setTimeout(() => ref.current(), 0);
      }}
    >
      {children}
    </div>
  );
}

/** Small greyscale picture of a mask (nearest-pixel downsample, cheap even for big masks). */
export function MaskThumb({ mask, w = 48, h = 36, label }: { mask: Mask; w?: number; h?: number; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) drawMaskInto(ref.current, mask); }, [mask]);
  const ar = mask.w / Math.max(1, mask.h);
  const cw = ar >= w / h ? w : Math.max(1, Math.round(h * ar));
  const ch = ar >= w / h ? Math.max(1, Math.round(w / ar)) : h;
  return <canvas ref={ref} width={cw} height={ch} style={{ width: `${cw}px`, height: `${ch}px` }} aria-label={label} role={label ? 'img' : undefined} />;
}

export function drawMaskInto(c: HTMLCanvasElement, mask: Mask): void {
  const g = c.getContext('2d');
  if (!g) return;
  const img = g.createImageData(c.width, c.height);
  const sx = mask.w / c.width, sy = mask.h / c.height;
  for (let y = 0; y < c.height; y++) {
    const row = Math.min(mask.h - 1, Math.floor((y + 0.5) * sy)) * mask.w;
    for (let x = 0; x < c.width; x++) {
      const v = mask.data[row + Math.min(mask.w - 1, Math.floor((x + 0.5) * sx))];
      const j = (y * c.width + x) * 4;
      img.data[j] = img.data[j + 1] = img.data[j + 2] = v;
      img.data[j + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}
