// 0.2.0 selection acceptance (spec section D) against the BUILT app: selection tools, the Select
// menu, saved selections, mask painting, copy and paste in place, refine edge, and the touch
// critical paths at 390 x 800. Selections are read through window.__photochop.
import { expect, test, type Page } from '@playwright/test';

type RGBA = [number, number, number, number];
interface Stats { count: number; soft: number; sum: number; bounds: { x: number; y: number; w: number; h: number }; hash: number }
type Hook = {
  activeDoc(): {
    activeId: string | null;
    nodeBounds(id: string): { x: number; y: number; w: number; h: number } | null;
    activeNode(): { type: string; name: string; mask: unknown } | undefined;
    savedSelections: Array<{ id: string; name: string }>;
    flatten(): unknown[];
    history: { labels: readonly string[]; cursor: number };
  } | null;
  samplePixel(x: number, y: number): RGBA | null;
  docToScreen(x: number, y: number): { x: number; y: number } | null;
  run(id: string): void;
  selectionStats(): Stats | null;
  preview(): { matte: string; hasImage: boolean; hasMask: boolean } | null;
};

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true, writable: true });
  });
});

async function screenOf(page: Page, x: number, y: number) {
  const p = await page.evaluate(([dx, dy]) => (window as unknown as { __photochop: Hook }).__photochop.docToScreen(dx, dy), [x, y] as const);
  if (!p) throw new Error('viewport not ready');
  return p;
}
const sample = (page: Page, x: number, y: number) => page.evaluate(([dx, dy]) => (window as unknown as { __photochop: Hook }).__photochop.samplePixel(dx, dy), [x, y] as const);
const stats = (page: Page) => page.evaluate(() => (window as unknown as { __photochop: Hook }).__photochop.selectionStats());
const run = (page: Page, id: string) => page.evaluate((c) => (window as unknown as { __photochop: Hook }).__photochop.run(c), id);
const layerCount = (page: Page) => page.locator('[data-testid="layer-row"]').count();

async function drag(page: Page, pts: Array<[number, number]>, steps = 4) {
  const first = await screenOf(page, pts[0][0], pts[0][1]);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const [x, y] of pts.slice(1)) {
    const s = await screenOf(page, x, y);
    await page.mouse.move(s.x, s.y, { steps });
  }
  await page.mouse.up();
}
async function click(page: Page, x: number, y: number, modifiers: Array<'Shift' | 'Alt'> = []) {
  const s = await screenOf(page, x, y);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.click(s.x, s.y);
  for (const m of modifiers) await page.keyboard.up(m);
}
async function key(page: Page, k: string) {
  await page.getByTestId('canvas').focus();
  await page.keyboard.press(k);
}
async function deselect(page: Page) {
  await key(page, 'Control+d');
  expect(await stats(page)).toBeNull();
}
/** Picks a tool by its group key, cycling with Shift+key until the member's name matches. */
async function useTool(page: Page, groupKey: string, group: string, name: string) {
  await key(page, groupKey);
  const btn = page.getByTestId(`tool-${group}`);
  for (let i = 0; i < 6 && (await btn.getAttribute('aria-label')) !== name; i++) await key(page, `Shift+${groupKey.toUpperCase()}`);
  await expect(btn).toHaveAttribute('aria-label', name);
}
async function rectSelect(page: Page, x0: number, y0: number, x1: number, y1: number) {
  await useTool(page, 'm', 'select', 'Rectangle select');
  await drag(page, [[x0, y0], [x1, y1]]);
}
async function modify(page: Page, cmd: string, value: number) {
  await run(page, cmd);
  const field = page.getByTestId('modify-value');
  await expect(field).toBeVisible();
  await field.fill(String(value));
  await field.press('Enter');
  await expect(page.getByTestId('modify-dialog')).toHaveCount(0);
}

/** Poster (720 x 450, white) with the left half filled black. */
async function twoColourDoc(page: Page) {
  await page.goto('?test=1');
  await page.getByTestId('template-Poster').click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await rectSelect(page, 0, 0, 360, 450);
  await run(page, 'edit.fill');
  await page.getByTestId('fill-apply').click();
  await deselect(page);
  expect((await sample(page, 100, 100))![0]).toBeLessThan(20);
  expect((await sample(page, 600, 100))![0]).toBeGreaterThan(235);
}

test('selection tools and the Select menu on the desktop layout', async ({ page }) => {
  await twoColourDoc(page);

  await test.step('every selection tool bar fits at 1280 px with the panel open', async () => {
    for (const [k, id] of [['m', 'selectRect'], ['l', 'lassoFree'], ['w', 'wand']] as const) {
      await key(page, k);
      const fits = await page.getByTestId('context-bar').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      expect(fits, `${id} context bar overflows`).toBe(true);
    }
    for (const cycle of ['Shift+M', 'Shift+M', 'Shift+M', 'Shift+L', 'Shift+L', 'Shift+W']) {
      await key(page, cycle);
      const fits = await page.getByTestId('context-bar').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      expect(fits, `context bar after ${cycle} overflows`).toBe(true);
    }
  });

  await test.step('magic wand selects one colour; Shift-click adds the other', async () => {
    await useTool(page, 'w', 'magic', 'Magic wand');
    await click(page, 100, 100);
    let s = (await stats(page))!;
    expect(s.bounds).toEqual({ x: 0, y: 0, w: 360, h: 450 });
    await click(page, 600, 100, ['Shift']);
    s = (await stats(page))!;
    expect(s.count).toBe(720 * 450);
    await deselect(page);
  });

  await test.step('lasso a triangle and delete its pixels', async () => {
    await useTool(page, 'l', 'lasso', 'Lasso');
    await drag(page, [[420, 100], [620, 100], [520, 300], [421, 101]], 8);
    const s = (await stats(page))!;
    expect(s.count).toBeGreaterThan(15000);
    expect(s.count).toBeLessThan(25000);
    await key(page, 'Delete');
    expect((await sample(page, 520, 160))![3]).toBeLessThan(10);
    expect((await sample(page, 450, 280))![3]).toBe(255);
    await key(page, 'Control+z');
    expect((await sample(page, 520, 160))![3]).toBe(255);
    await deselect(page);
  });

  await test.step('polygonal lasso closes with Enter', async () => {
    await useTool(page, 'l', 'lasso', 'Polygonal lasso');
    await click(page, 100, 50);
    await click(page, 300, 50);
    await click(page, 300, 250);
    await click(page, 100, 250);
    await expect(page.getByTestId('lasso-close')).toBeEnabled();
    await key(page, 'Enter');
    const s = (await stats(page))!;
    expect(Math.abs(s.bounds.w - 200)).toBeLessThanOrEqual(2);
    expect(Math.abs(s.bounds.h - 200)).toBeLessThanOrEqual(2);
    expect(Math.abs(s.count - 40000)).toBeLessThan(800);
    await deselect(page);
  });

  await test.step('feather softens the edge', async () => {
    await rectSelect(page, 200, 100, 400, 300);
    expect((await stats(page))!.soft).toBe(0);
    await modify(page, 'select.feather', 10);
    const s = (await stats(page))!;
    expect(s.soft).toBeGreaterThan(2000);
    await expect(page.getByTestId('status-selection')).toContainText('Feathered selection');
    await deselect(page);
  });

  await test.step('expand, contract, border and smooth change the mask', async () => {
    await rectSelect(page, 200, 100, 400, 300);
    await modify(page, 'select.expand', 10);
    let s = (await stats(page))!;
    expect(s.bounds).toEqual({ x: 190, y: 90, w: 220, h: 220 });
    await modify(page, 'select.contract', 20);
    s = (await stats(page))!;
    expect(Math.abs(s.bounds.x - 210)).toBeLessThanOrEqual(1);
    expect(Math.abs(s.bounds.w - 180)).toBeLessThanOrEqual(2);
    await modify(page, 'select.border', 8);
    s = (await stats(page))!;
    expect(s.count).toBeLessThan(180 * 180 / 3);
    const inner = await page.evaluate(() => {
      const d = (window as unknown as { __photochop: Hook }).__photochop.activeDoc() as unknown as { selection: { mask: { w: number; data: Uint8Array } } };
      return d.selection.mask.data[300 * d.selection.mask.w + 300];
    });
    expect(inner).toBe(0);
    await deselect(page);
    // A 4 x 4 speck next to a big square disappears with Smooth.
    await rectSelect(page, 200, 100, 400, 300);
    await page.keyboard.down('Shift');
    await drag(page, [[500, 100], [504, 104]], 1);
    await page.keyboard.up('Shift');
    const before = (await stats(page))!;
    expect(before.bounds.w).toBeGreaterThan(290);
    await modify(page, 'select.smooth', 6);
    const after = (await stats(page))!;
    expect(after.bounds.x + after.bounds.w).toBeLessThan(410);
    await deselect(page);
  });

  await test.step('an operation that would empty the selection is refused', async () => {
    await rectSelect(page, 10, 10, 30, 30);
    const before = (await stats(page))!;
    await run(page, 'select.contract');
    const field = page.getByTestId('modify-value');
    await field.fill('50');
    await field.press('Enter');
    await expect(page.getByTestId('sel-status')).toContainText('Nothing would be left selected');
    await expect(page.locator('.toast')).toContainText('was kept');
    await expect(page.getByTestId('modify-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('modify-dialog')).toHaveCount(0);
    expect((await stats(page))!.hash).toBe(before.hash);
    await deselect(page);
  });

  await test.step('save, deselect, load restores the same mask', async () => {
    await useTool(page, 'm', 'select', 'Ellipse select');
    await drag(page, [[100, 100], [260, 220]]);
    const saved = (await stats(page))!;
    expect(saved.bounds).toEqual({ x: 100, y: 100, w: 160, h: 120 });
    await run(page, 'select.save');
    await page.getByTestId('save-selection-name').fill('Head');
    await page.getByTestId('save-selection-ok').click();
    await deselect(page);
    await run(page, 'select.load');
    await expect(page.getByTestId('saved-item')).toHaveCount(1);
    await page.getByTestId('load-selection-ok').click();
    expect((await stats(page))!.hash).toBe(saved.hash);
    await deselect(page);
  });

  await test.step('transform selection by typing a width', async () => {
    await rectSelect(page, 100, 100, 200, 200);
    await run(page, 'select.transform');
    const w = page.getByTestId('ts-w');
    await w.fill('200');
    await w.press('Enter');
    const a = page.getByTestId('ts-angle');
    await a.fill('90');
    await a.press('Enter');
    await page.getByTestId('ts-apply').click();
    await expect(page.getByTestId('ts-apply')).toHaveCount(0);
    // 200 x 100 turned a quarter: 100 wide, 200 tall, same centre (150, 150).
    const s = (await stats(page))!;
    expect(Math.abs(s.bounds.w - 100)).toBeLessThanOrEqual(2);
    expect(Math.abs(s.bounds.h - 200)).toBeLessThanOrEqual(2);
    expect(Math.abs(s.bounds.x - 100)).toBeLessThanOrEqual(2);
    await deselect(page);
  });

  await test.step('copy and paste in place makes an identical layer', async () => {
    await rectSelect(page, 330, 50, 390, 110);
    const layers = await layerCount(page);
    await key(page, 'Control+c');
    await deselect(page);
    await run(page, 'edit.paste');
    await expect(page.locator('[data-testid="layer-row"]')).toHaveCount(layers + 1);
    await expect(page.locator('[data-testid="layer-row"][data-layer-name="Pasted"]')).toHaveCount(1);
    // With the Background hidden, only the pasted pixels show, exactly where they were copied.
    await page.getByRole('button', { name: 'Hide Background' }).click();
    const inBlack = (await sample(page, 340, 60))!, inWhite = (await sample(page, 380, 60))!;
    expect(inBlack[3]).toBe(255);
    expect(inBlack[0]).toBeLessThan(20);
    expect(inWhite[3]).toBe(255);
    expect(inWhite[0]).toBeGreaterThan(235);
    expect((await sample(page, 325, 60))![3]).toBe(0);
    expect((await sample(page, 340, 115))![3]).toBe(0);
    await page.getByRole('button', { name: 'Show Background' }).click();
    await key(page, 'Control+z');
    await key(page, 'Control+z');
    await key(page, 'Control+z');
    await expect(page.locator('[data-testid="layer-row"]')).toHaveCount(layers);
  });

  await test.step('selection to mask, then the brush on the mask hides pixels and undo restores them', async () => {
    await page.locator('[data-testid="layer-row"][data-layer-name="Background"]').click();
    await rectSelect(page, 0, 0, 720, 450);
    await run(page, 'select.toMask');
    await deselect(page);
    await page.getByTestId('mask-thumb').click();
    await expect(page.getByTestId('status-mask')).toBeVisible();
    await key(page, 'd');
    await key(page, 'b');
    await drag(page, [[550, 200], [650, 200]], 8);
    expect((await sample(page, 600, 200))![3]).toBeLessThan(30);
    await key(page, 'Control+z');
    expect((await sample(page, 600, 200))![3]).toBe(255);
    await page.locator('[data-testid="layer-row"][data-layer-name="Background"] .thumb-wrap').click();
    await expect(page.getByTestId('status-mask')).toHaveCount(0);
  });

  await test.step('refine edge outputs a layer mask', async () => {
    await run(page, 'layer.new');
    await rectSelect(page, 100, 100, 300, 300);
    await run(page, 'select.fill');
    await key(page, 'Control+Alt+r');
    await expect(page.getByTestId('refine-edge')).toBeVisible();
    await page.getByTestId('refine-feather').fill('4');
    await page.getByTestId('refine-feather').press('Tab');
    await page.getByTestId('refine-output').selectOption('mask');
    await expect(page.getByTestId('refine-apply')).toBeEnabled();
    await page.getByTestId('refine-apply').click();
    await expect(page.getByTestId('refine-edge')).toHaveCount(0);
    const hasMask = await page.evaluate(() => !!(window as unknown as { __photochop: Hook }).__photochop.activeDoc()!.activeNode()!.mask);
    expect(hasMask).toBe(true);
  });
});

test('the rest of the Select, Edit and mask commands', async ({ page }) => {
  await twoColourDoc(page);

  await test.step('single row, moving the outline, reselect and inverse', async () => {
    await useTool(page, 'm', 'select', 'Single row');
    await click(page, 100, 40);
    expect((await stats(page))!.bounds).toEqual({ x: 0, y: 40, w: 720, h: 1 });
    await rectSelect(page, 100, 100, 200, 200);
    await drag(page, [[150, 150], [200, 170]]);
    expect((await stats(page))!.bounds).toEqual({ x: 150, y: 120, w: 100, h: 100 });
    const moved = (await stats(page))!;
    await deselect(page);
    await key(page, 'Control+Shift+d');
    expect((await stats(page))!.hash).toBe(moved.hash);
    await key(page, 'Control+Shift+i');
    expect((await stats(page))!.count).toBe(720 * 450 - 100 * 100);
    await deselect(page);
  });

  await test.step('grow and similar', async () => {
    await rectSelect(page, 10, 10, 20, 20);
    await run(page, 'select.grow');
    expect((await stats(page))!.bounds).toEqual({ x: 0, y: 0, w: 360, h: 450 });
    await deselect(page);
    await rectSelect(page, 400, 10, 410, 20);
    await run(page, 'select.similar');
    expect((await stats(page))!.bounds).toEqual({ x: 360, y: 0, w: 360, h: 450 });
    await deselect(page);
  });

  await test.step('colour range picks a colour on the canvas', async () => {
    await run(page, 'select.colourRange');
    await expect(page.getByTestId('colour-range')).toBeVisible();
    await expect(page.getByTestId('colour-range-ok')).toBeDisabled();
    await click(page, 100, 100);
    await expect(page.getByTestId('colour-range-ok')).toBeEnabled();
    await page.getByTestId('colour-range-ok').click();
    const s = (await stats(page))!;
    expect(s.bounds).toEqual({ x: 0, y: 0, w: 360, h: 450 });
    await deselect(page);
  });

  await test.step('magnetic lasso follows the black and white edge', async () => {
    await useTool(page, 'l', 'lasso', 'Magnetic lasso');
    await click(page, 355, 60);
    await click(page, 357, 380);
    await click(page, 250, 380);
    await click(page, 250, 60);
    await key(page, 'Enter');
    const s = (await stats(page))!;
    expect(Math.abs(s.bounds.x + s.bounds.w - 360)).toBeLessThanOrEqual(3);
    await deselect(page);
  });

  await test.step('stroke, layer via copy and cut, paste into', async () => {
    await run(page, 'layer.new');
    await rectSelect(page, 450, 100, 550, 200);
    await run(page, 'select.stroke');
    await page.getByTestId('stroke-width').fill('6');
    await page.getByTestId('stroke-width').press('Enter');
    await expect(page.getByTestId('stroke-dialog')).toHaveCount(0);
    expect((await sample(page, 450, 150))![0]).toBeLessThan(40);
    expect((await sample(page, 500, 150))![0]).toBeGreaterThan(235);
    await page.locator('[data-testid="layer-row"][data-layer-name="Background"]').click();
    const layers = await layerCount(page);
    await rectSelect(page, 300, 100, 420, 200);
    await key(page, 'Control+j');
    await expect(page.locator('[data-testid="layer-row"]')).toHaveCount(layers + 1);
    await expect(page.locator('[data-testid="layer-row"][data-layer-name="Layer via copy"]')).toHaveCount(1);
    await page.locator('[data-testid="layer-row"][data-layer-name="Background"]').click();
    await key(page, 'Control+Shift+j');
    await expect(page.locator('[data-testid="layer-row"][data-layer-name="Layer via cut"]')).toHaveCount(1);
    await key(page, 'Control+c');
    await rectSelect(page, 100, 300, 160, 360);
    await run(page, 'edit.pasteInto');
    await expect(page.locator('[data-testid="layer-row"][data-layer-name="Pasted into selection"]')).toHaveCount(1);
    expect(await page.evaluate(() => !!(window as unknown as { __photochop: Hook }).__photochop.activeDoc()!.activeNode()!.mask)).toBe(true);
    await deselect(page);
  });

  await test.step('Ctrl-click a layer thumbnail selects its pixels; mask views toggle', async () => {
    const row = page.locator('[data-testid="layer-row"][data-layer-name="Pasted into selection"]');
    await row.locator('.thumb-wrap').click({ modifiers: ['Control'] });
    // The pasted 120 x 100 block was centred on the 60 x 60 selection at (100, 300); Ctrl-click
    // loads the layer's own pixels (its mask is not part of them), as Photoshop does.
    expect((await stats(page))!.bounds).toEqual({ x: 70, y: 280, w: 120, h: 100 });
    await row.getByTestId('mask-thumb').click({ modifiers: ['Alt'] });
    await row.getByTestId('mask-thumb').click({ modifiers: ['Alt'] });
    await key(page, '\\');
    await key(page, '\\');
    await deselect(page);
  });

  await test.step('delete a saved selection and export one as PNG', async () => {
    await rectSelect(page, 10, 10, 60, 60);
    await run(page, 'select.save');
    await page.getByTestId('save-selection-ok').click();
    const [download] = await Promise.all([page.waitForEvent('download'), run(page, 'select.export')]);
    expect(download.suggestedFilename()).toMatch(/selection\.png$/);
    await run(page, 'select.deleteSaved');
    await page.getByTestId('saved-delete').click();
    await expect(page.getByTestId('saved-empty')).toBeVisible();
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => (window as unknown as { __photochop: Hook }).__photochop.activeDoc()!.savedSelections.length)).toBe(0);
  });
});

test('quick selection fills a flat disc without leaking', async ({ page }) => {
  await page.goto('?test=1');
  await page.getByTestId('template-Poster').click();
  await useTool(page, 'm', 'select', 'Ellipse select');
  await drag(page, [[260, 125], [460, 325]]);
  await run(page, 'select.fill');
  await deselect(page);
  await useTool(page, 'w', 'magic', 'Quick selection');
  await drag(page, [[300, 225], [360, 210], [420, 225], [360, 280]], 6);
  const s = (await stats(page))!;
  expect(s.bounds.w).toBeGreaterThan(150);
  expect(s.bounds.w).toBeLessThanOrEqual(204);
  expect(s.bounds.x).toBeGreaterThanOrEqual(256);
});

test.describe('touch-critical paths at 390 x 800', () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

  test('lasso, wand and a modify sheet on a phone layout', async ({ page }) => {
    await page.goto('?test=1');
    await page.getByTestId('template-Poster').click();
    await expect(page.getByTestId('dock')).toBeVisible();
    await rectSelect(page, 0, 0, 360, 450);
    await run(page, 'select.fill');
    await deselect(page);

    await page.getByTestId('tool-lasso').click();
    await drag(page, [[420, 100], [620, 100], [520, 300], [421, 101]], 8);
    expect((await stats(page))!.count).toBeGreaterThan(15000);
    await deselect(page);

    await page.getByTestId('tool-magic').click();
    const p = await screenOf(page, 100, 200);
    await page.touchscreen.tap(p.x, p.y);
    expect((await stats(page))!.bounds).toEqual({ x: 0, y: 0, w: 360, h: 450 });

    await run(page, 'select.feather');
    const sheet = page.getByTestId('modify-dialog');
    await expect(sheet).toBeVisible();
    await expect.poll(async () => (await sheet.boundingBox())!.width).toBeGreaterThan(380);
    await expect.poll(async () => { const b = (await sheet.boundingBox())!; return b.y + b.height; }).toBeGreaterThan(790);
    const apply = page.getByTestId('modify-apply');
    await expect.poll(async () => (await apply.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    for (const w of [390, 360]) {
      await page.setViewportSize({ width: w, height: 800 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow, `horizontal overflow at ${w}`).toBe(false);
    }
    await apply.click();
    expect((await stats(page))!.soft).toBeGreaterThan(500);
  });

  test('polygonal lasso finishes from the floating chips', async ({ page }) => {
    await page.goto('?test=1');
    await page.getByTestId('template-Poster').click();
    await useTool(page, 'l', 'lasso', 'Polygonal lasso');
    await expect(page.getByTestId('lasso-chips')).toHaveCount(0);
    for (const [x, y] of [[100, 100], [300, 100], [200, 300]] as const) {
      const p = await screenOf(page, x, y);
      await page.touchscreen.tap(p.x, p.y);
    }
    const close = page.getByTestId('lasso-chip-close');
    await expect(close).toBeVisible();
    await expect(close).toBeInViewport({ ratio: 1 });
    expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByTestId('lasso-chip-undo')).toBeVisible();
    await expect(page.getByTestId('lasso-chip-cancel')).toBeVisible();
    await close.tap();
    await expect(page.getByTestId('lasso-chips')).toHaveCount(0);
    const s = (await stats(page))!;
    expect(s.count).toBeGreaterThan(15000);
    expect(Math.abs(s.bounds.w - 200)).toBeLessThanOrEqual(3);
  });
});

test('menu: Modify submenu, and every group fits or shows a scroll cue at 1280 x 800', async ({ page }) => {
  await twoColourDoc(page);
  await rectSelect(page, 100, 100, 200, 200);
  await page.getByRole('button', { name: 'Menu' }).click();
  const menu = page.getByTestId('main-menu');
  const items = page.getByTestId('menu-items');
  for (const g of ['File', 'Edit', 'Image', 'Layer', 'Select', 'View']) {
    await menu.getByRole('menuitem', { name: g, exact: true }).click();
    const fits = await items.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 || el.classList.contains('fade-bottom'));
    expect(fits, `${g} is clipped without a cue`).toBe(true);
    const box = (await items.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(800);
  }
  // Select: the five modify commands live under Modify.
  await menu.getByRole('menuitem', { name: 'Select', exact: true }).click();
  await expect(page.getByTestId('menu-select.feather')).toHaveCount(0);
  const last = page.getByTestId('menu-select.fill');
  await expect(last).toBeInViewport({ ratio: 1 });
  const modify = page.getByTestId('menu-sub-Modify');
  await modify.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('menu-select.feather')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('menu-select.expand')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('menu-select.feather')).toHaveCount(0);
  await expect(modify).toBeFocused();
  await modify.click();
  await page.getByTestId('menu-select.expand').click();
  await expect(page.getByTestId('modify-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('colour range combines with the selection; refine edge previews on layers without touching the document', async ({ page }) => {
  await twoColourDoc(page);
  await test.step('colour range Result: subtract from the current selection', async () => {
    await run(page, 'select.colourRange');
    await expect(page.getByTestId('colour-range-result').getByRole('radio').first()).toBeDisabled();
    await page.keyboard.press('Escape');
    await rectSelect(page, 300, 100, 420, 200);
    await run(page, 'select.colourRange');
    await page.getByTestId('colour-range-result').getByRole('radio', { name: 'Subtract from' }).click();
    await page.getByText('Within current selection').click();
    await expect(page.getByLabel('Within current selection')).not.toBeChecked();
    await click(page, 100, 100);
    await expect(page.getByTestId('colour-range-ok')).toBeEnabled();
    await page.getByTestId('colour-range-ok').click();
    // The black half is removed: 60 px of the 120 px box are left, on the white side.
    expect((await stats(page))!.bounds).toEqual({ x: 360, y: 100, w: 60, h: 100 });
    await deselect(page);
  });

  await test.step('refine edge On layers shows a rendered result and leaves history alone', async () => {
    await run(page, 'layer.new');
    await rectSelect(page, 100, 100, 300, 300);
    await run(page, 'select.fill');
    const before = await page.evaluate(() => (window as unknown as { __photochop: Hook }).__photochop.activeDoc()!.history.cursor);
    await key(page, 'Control+Alt+r');
    await page.getByTestId('refine-view').selectOption('layers');
    await page.getByTestId('refine-feather').fill('6');
    await page.getByTestId('refine-feather').press('Tab');
    await expect.poll(() => page.evaluate(() => (window as unknown as { __photochop: Hook }).__photochop.preview())).toEqual({ matte: 'layers', hasImage: true, hasMask: true });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('refine-edge')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __photochop: Hook }).__photochop.preview())).toBeNull();
    const after = await page.evaluate(() => (window as unknown as { __photochop: Hook }).__photochop.activeDoc()!.history.cursor);
    expect(after).toBe(before);
    expect(await page.evaluate(() => !!(window as unknown as { __photochop: Hook }).__photochop.activeDoc()!.activeNode()!.mask)).toBe(false);
  });
});
