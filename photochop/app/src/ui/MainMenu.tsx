// The Menu button's popover: six groups (File, Edit, Image, Layer, Select, View) on the left,
// that group's commands on the right. Built from the command registry, so every item shows
// the shortcut that actually works. Commands that share a `submenu` name sit under one
// expandable item that opens in place (Right or a tap opens it, Left closes it). When a group is
// taller than the window, the list scrolls and fades at the edge that has more.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isEnabled, registry, runCommand, shortcutOf, type AppCommand, type Category } from '@/app/commands';
import { docVersion } from '@/app/state';
import { Icon } from './icons';

const GROUPS: Category[] = ['File', 'Edit', 'Image', 'Layer', 'Select', 'Filter', 'View'];

/** Extra commands listed under a menu group although their category differs. */
const EXTRA: Partial<Record<Category, string[]>> = {
  View: ['settings.open', 'help.about'],
};

type Row = { kind: 'cmd'; c: AppCommand; child?: string } | { kind: 'sub'; name: string; items: AppCommand[] };

function rowsOf(cmds: AppCommand[]): Row[] {
  const out: Row[] = [];
  const seen = new Set<string>();
  for (const c of cmds) {
    if (!c.submenu) { out.push({ kind: 'cmd', c }); continue; }
    if (seen.has(c.submenu)) continue;
    seen.add(c.submenu);
    out.push({ kind: 'sub', name: c.submenu, items: cmds.filter((x) => x.submenu === c.submenu) });
  }
  return out;
}

export function MainMenu({ anchor, onClose }: { anchor: DOMRect; onClose(): void }) {
  const [group, setGroup] = useState<Category>('File');
  const [openSub, setOpenSub] = useState<string | null>(null);
  const [fade, setFade] = useState({ top: false, bottom: false });
  const ref = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: anchor.right - 460, y: anchor.bottom + 6 });
  void docVersion.value;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    setPos({ x: Math.max(8, Math.min(anchor.right - w, window.innerWidth - w - 8)), y: anchor.bottom + 6 });
    el.querySelector<HTMLElement>('.mm-group.on')?.focus();
  }, [anchor]);

  useEffect(() => {
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    const t = setTimeout(() => document.addEventListener('pointerdown', down, true), 0);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', onClose);
    return () => { clearTimeout(t); document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', onClose); };
  }, [onClose]);

  useEffect(() => { setOpenSub(null); }, [group]);

  // Scroll cue: fade the edge that has more items beyond it.
  const updateFade = () => {
    const el = list.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setFade((f) => (f.top === top && f.bottom === bottom ? f : { top, bottom }));
  };
  useLayoutEffect(updateFade, [group, openSub, pos]);

  const cmds = registry.value.filter((c) => !c.hidden && (c.category === group || EXTRA[group]?.includes(c.id)));
  const rows = rowsOf(cmds);

  const focusIn = (sel: string) => setTimeout(() => ref.current?.querySelector<HTMLElement>(sel)?.focus(), 0);

  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const col = t.closest('.mm-col');
      if (!col) return;
      const items = Array.from(col.querySelectorAll<HTMLElement>('button:not([disabled])'));
      const i = items.indexOf(t);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === 'ArrowRight' && t.classList.contains('mm-group')) {
      e.preventDefault();
      ref.current?.querySelector<HTMLElement>('.mm-items button:not([disabled])')?.focus();
    } else if (e.key === 'ArrowRight' && t.dataset.sub) {
      e.preventDefault();
      const name = t.dataset.sub;
      setOpenSub(name);
      focusIn(`[data-parent="${name}"]:not([disabled])`);
    } else if (e.key === 'ArrowLeft' && t.dataset.parent) {
      e.preventDefault();
      const name = t.dataset.parent;
      setOpenSub(null);
      focusIn(`[data-sub="${name}"]`);
    } else if (e.key === 'ArrowLeft' && t.closest('.mm-items')) {
      e.preventDefault();
      ref.current?.querySelector<HTMLElement>('.mm-group.on')?.focus();
    }
  };

  const item = (c: AppCommand, parent?: string) => (
    <button
      key={c.id} type="button" role={c.checked ? 'menuitemcheckbox' : 'menuitem'} aria-checked={c.checked ? c.checked() : undefined}
      class={`menu-item${parent ? ' mm-child' : ''}${c.checked ? ' has-check' : ''}`} disabled={!isEnabled(c)} data-testid={`menu-${c.id}`}
      data-parent={parent} onClick={() => { onClose(); runCommand(c.id); }}
    >
      {c.checked && <span class="mm-check" aria-hidden="true">{c.checked() && <Icon name="check" size={16} />}</span>}
      <span>{c.title}</span>
      {shortcutOf(c.id) && <span class="k">{shortcutOf(c.id)}</span>}
    </button>
  );

  return (
    <div ref={ref} class="main-menu" role="menu" aria-label="Menu" style={{ left: `${pos.x}px`, top: `${pos.y}px` }} onKeyDown={onKeyDown} data-testid="main-menu">
      <div class="mm-col mm-groups">
        {GROUPS.map((g) => (
          <button
            key={g} type="button" class={`mm-group${g === group ? ' on' : ''}`} role="menuitem" aria-haspopup="true" aria-expanded={g === group}
            onPointerEnter={() => setGroup(g)} onFocus={() => setGroup(g)} onClick={() => setGroup(g)}
          >
            {g}
          </button>
        ))}
      </div>
      <div
        ref={list} class={`mm-col mm-items${fade.top ? ' fade-top' : ''}${fade.bottom ? ' fade-bottom' : ''}`} role="group" aria-label={group}
        onScroll={updateFade} data-testid="menu-items"
      >
        {rows.map((r) => r.kind === 'cmd' ? item(r.c) : (
          <div key={`sub-${r.name}`} class="mm-sub" role="none">
            <button
              type="button" role="menuitem" class={`menu-item mm-parent${openSub === r.name ? ' open' : ''}`} aria-haspopup="true" aria-expanded={openSub === r.name}
              data-sub={r.name} data-testid={`menu-sub-${r.name}`} disabled={!r.items.some(isEnabled)}
              onClick={() => setOpenSub(openSub === r.name ? null : r.name)}
            >
              <span>{r.name}</span>
              <Icon name={openSub === r.name ? 'chevronDown' : 'chevronRight'} size={16} />
            </button>
            {openSub === r.name && r.items.map((c) => item(c, r.name))}
          </div>
        ))}
      </div>
    </div>
  );
}
