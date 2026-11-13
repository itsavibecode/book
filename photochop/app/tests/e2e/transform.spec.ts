// 0.2.0 transform acceptance (spec section E) against the BUILT app: free transform, warp and
// distort, crop, Image menu, rulers and guides with snapping, the ruler tool, align and
// distribute, touch reordering of layers, and overflow with rulers on.
import { expect, test, type Page } from '@playwright/test';

type Rect = { x: number; y: number; w: number; h: number };
type Node = { id: string; type: string; name: string; text?: string; matrix?: number[]; x: number; y: number };
type Hook = {
  activeDoc(): {
    width: number; height: number; activeId: string | null; selectedIds: string[];
    contentBounds(id: string): Rect | null; getNode(id: string): Node | undefined; activeNode(): Node | undefined;
    guides: Array<{ id: string; axis: 'h' | 'v'; pos: number }>; flatten(): Array<{ node: Node }>;
    history: { labels: readonly string[]; cursor: number };
  } | null;
  samplePixel(x: number, y: number): [number, number, number, number] | null;
  docToScreen(x: number, y: number): { x: number; y: number } | null;
  run(id: string): void;
  flush(): Promise<void>;
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true, writable: true });
  });
});

const hook = <T>(page: Page, fn: (h: Hook, arg: unknown) => T, arg?: unknown) =>
  page.evaluate(({ src, a }) => (new Function('h', 'a', `return (${src})(h, a)`))((window as unknown as { __photochop: unknown }).__photochop, a), { src: fn.toString(), a: arg }) as Promise<T>;
const run = (page: Page, id: string) => hook(page, (h, a) => h.run(a as string), id);
const doc = (page: Page) => hook(page, (h) => { const d = h.activeDoc()!; return { w: d.width, h: d.height, active: d.activeId, guides: d.guides.map((g) => ({ ...g })), labels: [...d.history.labels], cursor: d.history.cursor }; });
const bounds = (page: Page, id?: string) => hook(page, (h, a) => { const d = h.activeDoc()!; return d.contentBounds((a as string) ?? d.activeId!); }, id);
const active = (page: Page) => hook(page, (h) => { const n = h.activeDoc()!.activeNode()!; return { id: n.id, type: n.type, text: n.text ?? null, matrix: n.matrix ?? null, x: n.x, y: n.y }; });
const sample = (page: Page, x: number, y: number) => hook(page, (h, a) => { const [x, y] = a as number[]; return h.samplePixel(x, y); }, [x, y]);

async function screenOf(page: Page, x: number, y: number) {
  const p = await hook(page, (h, a) => { const [x, y] = a as number[]; return h.docToScreen(x, y); }, [x, y]);
  if (!p) throw new Error('viewport not ready');
  return p;
}
async function drag(page: Page, from: [number, number], to: [number, number], opts: { steps?: number; mods?: string[] } = {}) {
  const a = await screenOf(page, from[0], from[1]);
  const b = await screenOf(page, to[0], to[1]);
  for (const m of opts.mods ?? []) await page.keyboard.down(m);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: opts.steps ?? 8 });
  await page.mouse.up();
  for (const m of opts.mods ?? []) await page.keyboard.up(m);
}
async function key(page: Page, k: string) {
  await page.getByTestId('canvas').focus();
  await page.keyboard.press(k);
}
async function useTool(page: Page, groupKey: string, group: string, name: string) {
  await key(page, groupKey);
  const btn = page.getByTestId(`tool-${group}`);
  for (let i = 0; i < 6 && (await btn.getAttribute('aria-label')) !== name; i++) await key(page, `Shift+${groupKey.toUpperCase()}`);
  await expect(btn).toHaveAttribute('aria-label', name);
}
async function poster(page: Page) {
  await page.goto('?test=1');
  await page.getByTestId('template-Poster').click();
  await expect(page.getByTestId('editor')).toBeVisible();
}
/** A new pixel layer with a black box on it (rect select, fill, deselect). */
async function box(page: Page, x: number, y: number, w: number, h: number) {
  await run(page, 'layer.new');
  await useTool(page, 'm', 'select', 'Rectangle select');
  await drag(page, [x, y], [x + w, y + h]);
  await run(page, 'edit.fill');
  await page.getByTestId('fill-apply').click();
  await key(page, 'Control+d');
  expect(await bounds(page)).toEqual({ x, y, w, h });
}
/** Types into a number field and commits it: Enter in the context bar, Tab inside dialogs (Enter there applies the dialog). */
async function fieldSet(page: Page, id: string, v: string, commit: 'Enter' | 'Tab' = 'Enter') {
  const f = page.getByTestId(id);
  await f.fill(v);
  await f.press(commit);
}
const near = (a: number, b: number, tol = 1.5) => Math.abs(a - b) <= tol;

test('free transform: corner drag, typed angle, distort, warp, text stays text', async ({ page }) => {
  await poster(page);
  await box(page, 100, 100, 100, 100);

  await test.step('Ctrl Alt T, drag a corner, Enter: bounds change; one undo restores', async () => {
    await key(page, 'Control+Alt+t');
    await expect(page.getByTestId('tx-apply')).toBeVisible();
    await drag(page, [200, 200], [300, 300]);
    await key(page, 'Enter');
    await expect(page.getByTestId('tx-apply')).toHaveCount(0);
    const b = (await bounds(page))!;
    // Bicubic softens the hard edge by a pixel or two on each side when doubling.
    expect(near(b.w, 200, 5) && near(b.h, 200, 5) && near(b.x, 100, 3)).toBe(true);
    expect((await doc(page)).labels.at(-1)).toBe('Transform');
    await key(page, 'Control+z');
    expect(await bounds(page)).toEqual({ x: 100, y: 100, w: 100, h: 100 });
  });

  await test.step('with a selection only the selected pixels move, in one step, and the selection follows', async () => {
    await useTool(page, 'm', 'select', 'Rectangle select');
    await drag(page, [100, 100], [150, 200]);
    await key(page, 'Control+Alt+t');
    // Grab inside the box away from the reference point (the centre target moves that point instead).
    await drag(page, [110, 120], [310, 120]);
    await key(page, 'Enter');
    const d = await doc(page);
    expect(d.labels.at(-1)).toBe('Free transform');
    expect(await bounds(page)).toEqual({ x: 150, y: 100, w: 200, h: 100 });
    expect(await hook(page, (h) => h.activeDoc()!.flatten().length)).toBe(2);
    const sel = await hook(page, (h) => (h.activeDoc() as unknown as { selection: { bounds: Rect } | null }).selection?.bounds ?? null);
    expect(sel).toEqual({ x: 300, y: 100, w: 50, h: 100 });
    await key(page, 'Control+z');
    expect(await bounds(page)).toEqual({ x: 100, y: 100, w: 100, h: 100 });
    await key(page, 'Control+d');
  });

  await test.step('typing 90 in the angle field turns the layer about its centre', async () => {
    await run(page, 'layer.delete');
    await box(page, 100, 100, 200, 50);
    // Paint a 10 px marker at the top-left corner of the bar in another colour.
    await page.getByTestId('swatch-fg').click();
    await page.keyboard.type('ff0000');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await useTool(page, 'm', 'select', 'Rectangle select');
    await drag(page, [100, 100], [110, 110]);
    await run(page, 'edit.fill');
    await page.getByTestId('fill-apply').click();
    await key(page, 'Control+d');
    await run(page, 'edit.freeTransform');
    await fieldSet(page, 'tx-angle', '90');
    await page.getByTestId('tx-apply').click();
    const b = (await bounds(page))!;
    expect(b).toEqual({ x: 175, y: 25, w: 50, h: 200 });
    // (105, 105) relative to the centre (200, 125) is (-95, -20); a clockwise quarter turn sends it to (+20, -95).
    const px = (await sample(page, 220, 30))!;
    expect(px[0]).toBeGreaterThan(200);
    expect(px[1]).toBeLessThan(60);
  });

  await test.step('Ctrl-drag a corner distorts a pixel layer (projective)', async () => {
    await run(page, 'layer.delete');
    await box(page, 100, 100, 100, 100);
    await run(page, 'edit.freeTransform');
    await drag(page, [200, 200], [260, 240], { mods: ['Control'] });
    await page.getByTestId('tx-apply').click();
    const b = (await bounds(page))!;
    expect(near(b.x, 100, 2)).toBe(true);
    expect(near(b.w, 162, 4)).toBe(true);
    expect(near(b.h, 142, 4)).toBe(true);
    // The top-right corner did not move, so the top edge is still at y = 100 near x = 195.
    expect((await sample(page, 195, 102))![1]).toBeLessThan(40);
  });

  await test.step('Warp with the Arc style bends the layer', async () => {
    const before = (await bounds(page))!;
    await run(page, 'transform.warp');
    await expect(page.getByTestId('warp-preset')).toBeVisible();
    await page.getByTestId('warp-preset').selectOption('arc');
    await page.getByTestId('tx-apply').click();
    const after = (await bounds(page))!;
    expect(after.h).not.toBe(before.h);
    expect((await doc(page)).labels.at(-1)).toBe('Warp');
  });

  await test.step('text stays an editable text layer after scale and rotate', async () => {
    await useTool(page, 't', 'text', 'Text');
    const p = await screenOf(page, 400, 300);
    await page.mouse.click(p.x, p.y);
    await expect(page.getByTestId('text-editor')).toBeFocused();
    await page.keyboard.type('Hello');
    await page.keyboard.press('Escape');
    await run(page, 'edit.freeTransform');
    const b = (await bounds(page))!;
    await drag(page, [b.x + b.w, b.y + b.h], [b.x + b.w * 1.5, b.y + b.h * 1.5]);
    await fieldSet(page, 'tx-angle', '30');
    await page.getByTestId('tx-apply').click();
    const n = await active(page);
    expect(n.type).toBe('text');
    expect(Math.abs(n.matrix![1])).toBeGreaterThan(0.3);
    await useTool(page, 'v', 'move', 'Move');
    await key(page, 'Enter');
    await expect(page.getByTestId('text-editor')).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.type(' there');
    await page.keyboard.press('Escape');
    expect((await active(page)).text).toBe('Hello there');
    expect((await active(page)).type).toBe('text');
  });
});

test('crop, canvas size, image size, rotate and flip canvas', async ({ page }) => {
  await poster(page);
  await box(page, 100, 100, 100, 100);

  await test.step('crop with a 1:1 ratio, then undo', async () => {
    await useTool(page, 'c', 'crop', 'Crop');
    await page.getByTestId('crop-ratio').selectOption('1:1');
    await key(page, 'Enter');
    expect(await doc(page)).toMatchObject({ w: 450, h: 450 });
    await key(page, 'Control+z');
    expect(await doc(page)).toMatchObject({ w: 720, h: 450 });
  });

  await test.step('a crop box dragged past the edge grows the canvas', async () => {
    await page.getByTestId('crop-ratio').selectOption('free');
    await drag(page, [0, 0], [-50, -40]);
    await page.getByTestId('crop-apply').click();
    expect(await doc(page)).toMatchObject({ w: 770, h: 490 });
    expect(await bounds(page)).toEqual({ x: 150, y: 140, w: 100, h: 100 });
    await key(page, 'Control+z');
  });

  await test.step('canvas size with the bottom-right anchor', async () => {
    await run(page, 'image.canvasSize');
    await fieldSet(page, 'cs-w', '800', 'Tab');
    await fieldSet(page, 'cs-h', '500', 'Tab');
    await page.getByTestId('ref-22').click();
    await expect(page.getByTestId('cs-note')).toContainText('80 px added on the left');
    await page.getByTestId('canvas-size-apply').click();
    expect(await doc(page)).toMatchObject({ w: 800, h: 500 });
    expect(await bounds(page)).toEqual({ x: 180, y: 150, w: 100, h: 100 });
    await key(page, 'Control+z');
  });

  await test.step('image size to 50 percent halves the layer bounds', async () => {
    await run(page, 'image.size');
    await page.getByTestId('is-unit').selectOption('percent');
    await fieldSet(page, 'is-w', '50', 'Tab');
    await expect(page.getByTestId('is-facts')).toContainText('360 x 225 px');
    await page.getByTestId('image-size-apply').click();
    expect(await doc(page)).toMatchObject({ w: 360, h: 225 });
    // Bicubic leaves a one-pixel soft rim around a hard-edged box.
    const b = (await bounds(page))!;
    expect(near(b.x, 50, 1) && near(b.y, 50, 1) && near(b.w, 50, 2) && near(b.h, 50, 2)).toBe(true);
    await key(page, 'Control+z');
  });

  await test.step('rotate canvas 90 swaps the size; flip canvas moves a marker', async () => {
    await run(page, 'image.rot90cw');
    expect(await doc(page)).toMatchObject({ w: 450, h: 720 });
    await key(page, 'Control+z');
    await run(page, 'image.flipH');
    expect(await bounds(page)).toEqual({ x: 520, y: 100, w: 100, h: 100 });
    expect((await sample(page, 570, 150))![0]).toBeLessThan(40);
    expect((await sample(page, 150, 150))![0]).toBeGreaterThan(200);
  });
});

test('rulers, guides, snapping, the ruler tool, align and distribute', async ({ page }) => {
  await poster(page);
  await box(page, 100, 100, 60, 60);

  await test.step('a guide dragged from the top ruler lands at the right document position', async () => {
    await key(page, 'Control+r');
    await expect(page.getByTestId('ruler-top')).toBeVisible();
    const r = (await page.getByTestId('ruler-top').boundingBox())!;
    const target = await screenOf(page, 300, 150);
    await page.mouse.move(target.x, r.y + 10);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 8 });
    await page.mouse.up();
    const g = (await doc(page)).guides;
    expect(g).toHaveLength(1);
    expect(g[0].axis).toBe('h');
    expect(near(g[0].pos, 150, 1)).toBe(true);
  });

  await test.step('guides survive a reload', async () => {
    await hook(page, (h) => h.flush());
    await page.waitForTimeout(700); // the rulers switch is a setting, saved 400 ms after it changes
    await page.reload();
    await expect(page.getByTestId('editor')).toBeVisible();
    await expect.poll(async () => (await doc(page)).guides.length).toBe(1);
    await expect(page.getByTestId('ruler-top')).toBeVisible();
  });

  await test.step('a moved layer snaps its top edge to the guide; Alt suspends it', async () => {
    const g = (await doc(page)).guides[0].pos;
    await useTool(page, 'v', 'move', 'Move');
    await drag(page, [130, 130], [130, 130 + (g - 100) - 4]);
    expect((await bounds(page))!.y).toBe(g);
    await key(page, 'Control+z');
    await drag(page, [130, 130], [130, 130 + (g - 100) - 4], { mods: ['Alt'] });
    expect((await bounds(page))!.y).toBe(g - 4);
    await key(page, 'Control+z');
  });

  await test.step('the ruler tool reports a known distance', async () => {
    await key(page, 'Shift+I');
    await expect(page.getByTestId('tool-view')).toHaveAttribute('aria-label', 'Ruler');
    await drag(page, [100, 50], [400, 450]);
    await expect(page.getByTestId('ruler-dist')).toContainText('500.0 px');
  });

  await test.step('align top and distribute three shapes', async () => {
    await useTool(page, 'u', 'shape', 'Rectangle');
    await drag(page, [400, 50], [440, 90]);
    await drag(page, [470, 120], [530, 160]);
    await drag(page, [620, 80], [660, 140]);
    const rows = page.locator('[data-testid="layer-row"][data-layer-type="shape"]');
    await rows.nth(0).click();
    await rows.nth(1).click({ modifiers: ['Control'] });
    await rows.nth(2).click({ modifiers: ['Control'] });
    await useTool(page, 'v', 'move', 'Move');
    await page.getByTestId('align-top').click();
    const ids = await hook(page, (h) => h.activeDoc()!.selectedIds.slice());
    expect(ids).toHaveLength(3);
    const tops = await Promise.all(ids.map((id) => bounds(page, id)));
    expect(new Set(tops.map((b) => b!.y)).size).toBe(1);
    expect(tops[0]!.y).toBe(50);
    await page.getByTestId('distribute-h').click();
    const after = (await Promise.all(ids.map((id) => bounds(page, id)))).map((b) => b!).sort((a, b) => a.x - b.x);
    const gap1 = after[1].x - (after[0].x + after[0].w), gap2 = after[2].x - (after[1].x + after[1].w);
    expect(Math.abs(gap1 - gap2)).toBeLessThanOrEqual(1);
    expect(after[0].x).toBe(400);
    expect(after[2].x + after[2].w).toBe(660);
  });

  await test.step('no horizontal overflow at 1280 with rulers on, and the transform bar fits', async () => {
    await run(page, 'edit.freeTransform');
    const fits = await page.getByTestId('context-bar').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(fits).toBe(true);
    await key(page, 'Escape');
    for (const t of [['c', 'crop'], ['i', 'view']]) { await key(page, t[0]); expect(await page.getByTestId('context-bar').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});

test('tooltips never cover the open main menu', async ({ page }) => {
  await poster(page);
  // Arm a tooltip on Export (next to Menu), then open the menu: it must be dismissed or kept clear.
  await page.getByRole('button', { name: 'Export' }).hover();
  await expect(page.locator('.tooltip')).toHaveCount(1);
  await page.getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByTestId('main-menu');
  await expect(menu).toBeVisible();
  const clash = async () => {
    const m = (await menu.boundingBox())!;
    const tips = await page.locator('.tooltip, [role="tooltip"]').all();
    for (const t of tips) {
      const b = await t.boundingBox();
      if (b && b.x < m.x + m.width && b.x + b.width > m.x && b.y < m.y + m.height && b.y + b.height > m.y) return true;
    }
    return false;
  };
  expect(await clash()).toBe(false);
  for (const g of ['File', 'Edit', 'Image', 'Layer', 'Select', 'View']) {
    const btn = page.locator('.mm-group', { hasText: g });
    await btn.hover();
    await page.waitForTimeout(650);
    expect(await clash(), `tooltip over the menu while on ${g}`).toBe(false);
    const first = page.locator('.mm-items .menu-item').first();
    await first.hover();
    await page.waitForTimeout(650);
    expect(await clash(), `tooltip over the menu on the first ${g} item`).toBe(false);
  }
});

test.describe('phone layout at 390 x 800', () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

  test('touch reorder of layers, floating Apply, no overflow with rulers on', async ({ page }) => {
    await poster(page);
    await expect(page.getByTestId('dock')).toBeVisible();
    await run(page, 'layer.new');
    await run(page, 'layer.new');
    const names = () => page.locator('[data-testid="layer-row"]').evaluateAll((r) => r.map((x) => x.getAttribute('data-layer-name')));
    // Open the sheet fully so the rows are reachable.
    const handle = page.locator('.sheet-handle');
    for (let i = 0; i < 3 && (await page.getByTestId('sheet').getAttribute('data-state')) !== 'full'; i++) await handle.click();
    await page.waitForTimeout(400); // let the sheet finish opening before measuring rows
    // A fully open sheet owns the screen: the context pill steps aside (and comes back below).
    await expect(page.getByTestId('context-bar')).toBeHidden();
    const start = await names();
    expect(start.length).toBeGreaterThanOrEqual(3);
    const rows = page.locator('[data-testid="layer-row"]');
    const a = (await rows.nth(0).boundingBox())!, c = (await rows.nth(2).boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const pt = (x: number, y: number) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(a.x + 120, a.y + a.height / 2) });
    await page.waitForTimeout(650);
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(a.x + 120, a.y + a.height / 2 + ((c.y + c.height * 0.8) - (a.y + a.height / 2)) * (i / 8)) });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // The top row, dropped on the lower half of the third row, lands just below it.
    await expect.poll(names).toEqual([start[1], start[2], start[0], ...start.slice(3)]);
    await handle.click();
    await expect(page.getByTestId('sheet')).not.toHaveAttribute('data-state', 'full');
    await expect(page.getByTestId('context-bar')).toBeVisible();
    for (const w of [360, 390]) {
      await page.setViewportSize({ width: w, height: 800 });
      for (let i = 0; i < 3 && (await page.getByTestId('sheet').getAttribute('data-state')) !== 'full'; i++) await handle.click();
      await expect(page.getByTestId('context-bar')).toBeHidden();
      const topBar = (await page.locator('.topbar').boundingBox())!;
      expect(topBar.height).toBeGreaterThan(40);
      while ((await page.getByTestId('sheet').getAttribute('data-state')) !== 'collapsed') await handle.click();
      await expect(page.getByTestId('context-bar')).toBeVisible();
      const pill = (await page.getByTestId('context-bar').boundingBox())!;
      expect(pill.y, `pill clear of the top bar at ${w}`).toBeGreaterThanOrEqual(topBar.y + topBar.height);
    }

    await key(page, 'Control+r');
    for (const w of [390, 360]) {
      await page.setViewportSize({ width: w, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `overflow at ${w}`).toBe(true);
    }
    await page.setViewportSize({ width: 390, height: 800 });
    // Make the Background (the only layer with pixels) the active layer.
    await hook(page, (h) => { const d = h.activeDoc()!; const bg = d.flatten().find((r) => r.node.name === 'Background')!.node; d.activeId = bg.id; d.selectedIds = [bg.id]; });
    await run(page, 'edit.freeTransform');
    const apply = page.getByTestId('tx-chip-apply');
    await expect(apply).toBeVisible();
    expect((await apply.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByTestId('tx-chip-cancel').click();
    await expect(apply).toHaveCount(0);
  });
});
