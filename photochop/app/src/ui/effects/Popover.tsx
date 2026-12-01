// Anchored popover for pickers and the effect search. It is a menu-like surface, not a form,
// so it closes on Escape and on a press outside; it flips above its anchor when there is no
// room below and never leaves the window (16 px gutter on phones).
import { createPortal, type ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

export function Popover({ anchor, onClose, label, width = 300, children, testid }: {
  anchor: DOMRect; onClose(): void; label: string; width?: number; children: ComponentChildren; testid?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxH: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const w = Math.min(width, vw - 16);
    const left = Math.max(8, Math.min(anchor.left, vw - w - 8));
    const below = vh - anchor.bottom - 12, above = anchor.top - 12;
    const h = el.scrollHeight;
    if (h <= below || below >= above) setPos({ left, top: anchor.bottom + 4, maxH: Math.max(160, below) });
    else setPos({ left, top: Math.max(8, anchor.top - 4 - Math.min(h, above)), maxH: above });
  }, [anchor.left, anchor.top, anchor.bottom, width]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t)) return;
      // The colour popover opened from inside us is part of the same task.
      if ((t as HTMLElement).closest?.('.colour-pop, .menu')) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    const t = setTimeout(() => document.addEventListener('pointerdown', down, true), 0);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', onClose);
    return () => { clearTimeout(t); document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', onClose); };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref} class="fx-pop" role="dialog" aria-label={label} data-testid={testid}
      style={{ width: `min(${width}px, calc(100vw - 16px))`, left: `${pos?.left ?? -9999}px`, top: `${pos?.top ?? 0}px`, maxHeight: pos ? `${pos.maxH}px` : undefined }}
    >
      {children}
    </div>,
    document.body,
  );
}
