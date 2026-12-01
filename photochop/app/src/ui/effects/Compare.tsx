// Before button (top bar) and the split view drawn over the canvas.
import { useEffect, useRef } from 'preact/hooks';
import { beforeImage, closeSplit, compareHold, compareSplit, setHold, snapshotBefore, toggleSplit } from '@/app/compare';
import { activeTab, compact, docVersion, gestureActive, viewVersion } from '@/app/state';
import { clamp } from '@/app/util';
import { Icon } from '../icons';
import { tip } from '../primitives/Tooltip';

export function BeforeButton() {
  const tab = activeTab.value;
  const on = compareHold.value || compareSplit.value !== null;
  const release = () => { if (compareHold.peek()) setHold(false); };
  return (
    <button
      type="button" class={`${compact.value ? 'ib' : 'btn ghost before-btn'}${on ? ' on' : ''}`} aria-label="Before" aria-pressed={on} disabled={!tab} data-testid="before-button"
      onPointerDown={(e) => { if (e.button === 0) { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setHold(true); } }}
      onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
      onDblClick={() => toggleSplit()}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); setHold(true); } }}
      onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') release(); }}
      {...tip('Before', 'Hold to see the picture without effects, styles or adjustment layers. Double-click for a split view you can drag', 'Hold Y')}
    >
      {compact.value ? <Icon name="compare" /> : <><Icon name="compare" size={16} /><span>Before</span></>}
    </button>
  );
}

/** The before picture left of a draggable line; sits between the canvas and the overlay. */
export function SplitOverlay() {
  void viewVersion.value;
  const ver = docVersion.value;
  const tab = activeTab.value;
  const split = compareSplit.value;
  const img = beforeImage.value;
  const hold = compareHold.value;
  const host = useRef<HTMLDivElement>(null);

  // Refresh the before picture after edits settle (never during a stroke or drag).
  useEffect(() => {
    if (split === null || !tab) return;
    let t = setTimeout(function tick() {
      if (gestureActive.peek()) { t = setTimeout(tick, 250); return; }
      snapshotBefore(tab);
    }, 300);
    return () => clearTimeout(t);
  }, [ver, split === null, tab]);

  useEffect(() => {
    const el = host.current;
    if (!el || !img) return;
    el.querySelector('canvas')?.remove();
    img.canvas.classList.add('split-canvas');
    el.prepend(img.canvas);
  }, [img]);

  useEffect(() => () => closeSplit(), [tab]);

  if (!tab) return null;
  if (split === null) return hold ? <div class="compare-label hold" aria-live="polite">Before</div> : null;
  const { zoom, panX, panY } = tab.view;
  const w = tab.doc.width * zoom, h = tab.doc.height * zoom;
  const x = panX + split * w;
  const drag = (e: PointerEvent) => {
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const vr = handle.parentElement!.getBoundingClientRect();
      compareSplit.value = clamp((ev.clientX - vr.left - tab.view.panX) / (tab.doc.width * tab.view.zoom), 0, 1);
    };
    const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };
  return (
    <div class="split-layer" data-testid="split-view">
      <div
        ref={host} class={`split-before${zoom >= 2 ? ' pixelated' : ''}`}
        style={{ left: `${panX}px`, top: `${panY}px`, width: `${w}px`, height: `${h}px`, clipPath: `inset(0 ${(1 - split) * 100}% 0 0)` }}
      />
      <div
        class="split-handle-v" role="slider" tabIndex={0} aria-label="Before and after split" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(split * 100)}
        style={{ left: `${x}px`, top: `${Math.max(0, panY)}px`, height: `${h}px` }} data-testid="split-handle"
        onPointerDown={drag}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); compareSplit.value = clamp(split + (e.key === 'ArrowLeft' ? -0.02 : 0.02) * (e.shiftKey ? 5 : 1), 0, 1); }
        }}
      >
        <span class="split-knob" aria-hidden="true"><Icon name="compare" size={16} /></span>
      </div>
      <div class="compare-label left" style={{ left: `${Math.max(8, panX + 8)}px` }}>Before</div>
      <div class="compare-label right" style={{ left: `${Math.min(x + 8, panX + w - 64)}px` }}>After</div>
      <button type="button" class="btn small split-close" onClick={closeSplit} {...tip('Close split view', 'Back to the normal view', 'Esc')}>Close split</button>
    </div>
  );
}
