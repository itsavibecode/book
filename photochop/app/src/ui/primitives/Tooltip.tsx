// Shared tooltip: any element with data-tip gets a custom tooltip after a 500 ms hover or on
// keyboard focus. One host listens at the document level, so controls only spread `tip(...)`.
//   <button {...tip('Undo', 'Steps back through your changes', 'Ctrl Z')}>
import { useEffect, useState } from 'preact/hooks';

export type TipPlace = 'top' | 'bottom' | 'left' | 'right';

export function tip(title: string, why?: string, kbd?: string, place: TipPlace = 'bottom'): Record<string, string> {
  const out: Record<string, string> = { 'data-tip': title, 'data-tip-place': place };
  if (why) out['data-tip-why'] = why;
  if (kbd) out['data-tip-kbd'] = kbd;
  return out;
}

interface TipState { title: string; why?: string; kbd?: string; place: TipPlace; rect: DOMRect; el: HTMLElement }

/** Floating surfaces a tooltip must never cover unless it belongs to them. */
const OVERLAYS = '.main-menu, .menu, .more-pop, .modal, .colour-pop, .palette';

function openOverlays(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(OVERLAYS)).filter((o) => o.offsetParent !== null || getComputedStyle(o).position === 'fixed');
}

function hits(a: { x: number; y: number; w: number; h: number }, r: DOMRect): boolean {
  return a.x < r.right && a.x + a.w > r.left && a.y < r.bottom && a.y + a.h > r.top;
}

/**
 * Where the tooltip goes: the preferred side, then the others, skipping any spot that would
 * cover an open menu, popover or dialog it does not belong to. A control inside a menu gets its
 * tooltip beside the whole menu (left or right of it). null = nowhere fits, so it is not shown.
 */
function placeTip(state: TipState, tw: number, th: number): { x: number; y: number } | null {
  const gap = 8, W = window.innerWidth, Hh = window.innerHeight;
  const overlays = openOverlays();
  const found = overlays.find((o) => o.contains(state.el)) ?? null;
  // Only menus push their own tooltips outside; a dialog's controls may show over the dialog.
  const owner = found && found.matches('.main-menu, .menu') ? found : null;
  const blockers = overlays.filter((o) => o !== found && !o.contains(state.el) && !(found && found.contains(o))).map((o) => o.getBoundingClientRect());
  const anchor = owner ? owner.getBoundingClientRect() : state.rect;
  const r = state.rect;
  const cy = r.top + r.height / 2 - th / 2;
  const at = (p: TipPlace) => {
    if (p === 'top') return { x: r.left + r.width / 2 - tw / 2, y: r.top - th - gap };
    if (p === 'bottom') return { x: r.left + r.width / 2 - tw / 2, y: r.bottom + gap };
    if (p === 'right') return { x: anchor.right + gap, y: owner ? cy : r.top + r.height / 2 - th / 2 };
    return { x: anchor.left - tw - gap, y: owner ? cy : r.top + r.height / 2 - th / 2 };
  };
  const order: TipPlace[] = owner ? ['right', 'left'] : [state.place, 'bottom', 'top', 'right', 'left'];
  if (owner) blockers.push(anchor);
  for (const p of order) {
    const c = at(p);
    const x = Math.max(6, Math.min(c.x, W - tw - 6)), y = Math.max(4, Math.min(c.y, Hh - th - 4));
    const box = { x, y, w: tw, h: th };
    if (!owner && hits(box, r)) continue;
    if (blockers.some((b) => hits(box, b))) continue;
    return { x, y };
  }
  return null;
}

export function TooltipHost() {
  const [state, setState] = useState<TipState | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: HTMLElement | null = null;
    let lastPointer = 'mouse';
    const hide = () => { if (timer) clearTimeout(timer); timer = undefined; current = null; setState(null); };
    const show = (el: HTMLElement, delay: number) => {
      if (timer) clearTimeout(timer);
      current = el;
      timer = setTimeout(() => {
        if (!current || !document.contains(current)) return;
        setState({
          title: el.dataset.tip ?? '', why: el.dataset.tipWhy, kbd: el.dataset.tipKbd,
          place: (el.dataset.tipPlace as TipPlace) || 'bottom', rect: el.getBoundingClientRect(), el,
        });
      }, delay);
    };
    const over = (e: PointerEvent) => {
      lastPointer = e.pointerType;
      if (e.pointerType === 'touch') return;
      const el = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
      if (el === current) return;
      if (!el) { hide(); return; }
      show(el, 500);
    };
    const focusIn = (e: FocusEvent) => {
      const el = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
      if (!el || lastPointer === 'touch') return;
      if (!(el as HTMLElement).matches(':focus-visible')) return;
      show(el, 500);
    };
    const down = (e: PointerEvent) => { lastPointer = e.pointerType; hide(); };
    // A menu, popover or dialog opening dismisses a tooltip that does not belong to it.
    let known = new Set<Element>(openOverlays());
    const mo = new MutationObserver(() => {
      const now = openOverlays();
      const fresh = now.filter((o) => !known.has(o));
      known = new Set(now);
      const el = current;
      if (el && fresh.some((o) => !o.contains(el))) hide();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('pointerover', over);
    document.addEventListener('focusin', focusIn);
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      mo.disconnect();
      document.removeEventListener('pointerover', over);
      document.removeEventListener('focusin', focusIn);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  useEffect(() => {
    if (!state) { setPos(null); return; }
    const el = document.querySelector('.tooltip') as HTMLElement | null;
    if (!el) return;
    const p = placeTip(state, el.offsetWidth, el.offsetHeight);
    if (!p) { setState(null); return; }
    setPos(p);
  }, [state]);

  if (!state) return null;
  return (
    <div class={`tooltip${state.why ? ' stack' : ''}`} role="tooltip" style={{ left: `${pos?.x ?? -9999}px`, top: `${pos?.y ?? -9999}px` }}>
      {state.why ? (
        <>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'baseline' }}><b>{state.title}</b>{state.kbd && <kbd>{state.kbd}</kbd>}</div>
          <div class="why">{state.why}</div>
        </>
      ) : (
        <><b>{state.title}</b>{state.kbd && <kbd>{state.kbd}</kbd>}</>
      )}
    </div>
  );
}
