// 0.3.0 live effects through the real UI: the Inspector stack, the Layers panel additions,
// adjustment and fill layers, blend modes, presets, watermark, compare, histogram, persistence
// and export. Fixtures are built in the page through window.__photochop.engine.
import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

type RGBA = [number, number, number, number];
/* eslint-disable @typescript-eslint/no-explicit-any */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true, writable: true });
  });
});

/** 200 x 150: a colourful gradient, darker towards the bottom, with a yellow block. */
async function openFixture(page: Page, name = 'Fixture') {
  await page.goto('?test=1');
  await page.waitForFunction(() => !!(window as any).__photochop && !document.querySelector('.boot'));
  await page.evaluate(async (n) => {
    const h = (window as any).__photochop;
    const c = new OffscreenCanvas(200, 150);
    const g = c.getContext('2d')!;
    const lg = g.createLinearGradient(0, 0, 200, 0);
    lg.addColorStop(0, '#d23c28'); lg.addColorStop(0.5, '#3cb45a'); lg.addColorStop(1, '#2850c8');
    g.fillStyle = lg; g.fillRect(0, 0, 200, 150);
    const vg = g.createLinearGradient(0, 0, 0, 150);
    vg.addColorStop(0, 'rgba(255,255,255,0.45)'); vg.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = vg; g.fillRect(0, 0, 200, 150);
    g.fillStyle = '#f0d040'; g.fillRect(120, 20, 50, 40);
    h.openDocument(h.engine.documentFromBitmap(await createImageBitmap(c), n));
  }, name);
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__photochop.activeDoc()?.name)).toBe(name);
}

async function sample(page: Page, x: number, y: number): Promise<RGBA> {
  return page.evaluate(([dx, dy]) => (window as any).__photochop.samplePixel(dx, dy), [x, y] as const);
}

/** Types of the active layer's effects, in list order. */
async function effectTypes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const d = (window as any).__photochop.activeDoc();
    return d.getNode(d.activeId).effects.map((e: any) => e.type);
  });
}

async function historyCursor(page: Page): Promise<number> {
  return page.evaluate(() => (window as any).__photochop.activeDoc().history.cursor);
}

async function addEffect(page: Page, query: string, type: string, styles = false) {
  await page.getByTestId(styles ? 'add-style' : 'add-effect').click();
  await page.getByTestId('fx-add-search').fill(query);
  await page.getByTestId(`fx-add-${type}`).click();
  await expect(page.locator(`[data-testid="fx-row"][data-effect-type="${type}"]`)).toHaveCount(1);
}

async function dragSlider(page: Page, sel: string, from = 0.1, to = 0.8) {
  const box = (await page.locator(sel).first().boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * from, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.width * (from + ((to - from) * i) / 8), y);
  await page.mouse.up();
}

const diff = (a: RGBA, b: RGBA) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

test('effect stack: add, toggle, reorder, edit as one undo step, copy, paste, flatten', async ({ page }) => {
  await openFixture(page);
  const before = await sample(page, 20, 100);

  await test.step('add Invert from the search popover', async () => {
    await addEffect(page, 'invert', 'invert');
    const px = await sample(page, 20, 100);
    expect(Math.abs(px[0] - (255 - before[0]))).toBeLessThanOrEqual(2);
  });

  await test.step('the switch turns it off and on', async () => {
    const sw = page.locator('[data-effect-type="invert"] [data-testid="fx-enabled"]');
    await sw.uncheck({ force: true });
    expect(diff(await sample(page, 20, 100), before)).toBeLessThanOrEqual(1);
    await sw.check({ force: true });
    expect(diff(await sample(page, 20, 100), before)).toBeGreaterThan(40);
  });

  await test.step('a second effect, then drag it above the first', async () => {
    await addEffect(page, 'gaussian', 'gaussianBlur');
    expect(await effectTypes(page)).toEqual(['invert', 'gaussianBlur']);
    const handle = page.locator('[data-effect-type="gaussianBlur"] [data-testid="fx-handle"]');
    await handle.scrollIntoViewIfNeeded();
    const target = (await page.locator('[data-effect-type="invert"] .fx-row-head').boundingBox())!;
    const hb = (await handle.boundingBox())!;
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2, target.y + 6, { steps: 6 });
    await page.mouse.move(hb.x + hb.width / 2, target.y + 3, { steps: 2 });
    await page.mouse.up();
    await expect.poll(() => effectTypes(page)).toEqual(['gaussianBlur', 'invert']);
  });

  await test.step('a slider drag is one undo step', async () => {
    const open = page.locator('[data-effect-type="gaussianBlur"] [data-testid="fx-open"]');
    if ((await open.getAttribute('aria-expanded')) !== 'true') await open.click();
    const slider = '[data-effect-type="gaussianBlur"] [data-testid="fx-param-radius-slider"]';
    await page.locator(slider).scrollIntoViewIfNeeded();
    await expect(page.locator(slider)).toBeVisible();
    const c0 = await historyCursor(page);
    await dragSlider(page, slider, 0.02, 0.3);
    const radius = await page.evaluate(() => { const d = (window as any).__photochop.activeDoc(); return d.getNode(d.activeId).effects[0].params.radius; });
    expect(radius).toBeGreaterThan(20);
    expect(await historyCursor(page)).toBe(c0 + 1);
    await page.getByTestId('undo').click();
    const back = await page.evaluate(() => { const d = (window as any).__photochop.activeDoc(); return d.getNode(d.activeId).effects[0].params.radius; });
    expect(back).toBe(4);
  });

  await test.step('menu: duplicate, reset and delete', async () => {
    await page.locator('[data-effect-type="invert"] [data-testid="fx-menu"]').click();
    await page.getByTestId('fx-menu-duplicate').click();
    expect(await effectTypes(page)).toEqual(['gaussianBlur', 'invert', 'invert']);
    await page.locator('[data-effect-type="invert"] [data-testid="fx-menu"]').first().click();
    await page.getByTestId('fx-menu-delete').click();
    expect(await effectTypes(page)).toEqual(['gaussianBlur', 'invert']);
  });

  await test.step('copy effects, paste them on a new layer, clear them', async () => {
    await page.evaluate(() => (window as any).__photochop.run('layer.copyEffects'));
    await page.evaluate(() => (window as any).__photochop.run('layer.new'));
    await expect(page.getByTestId('layer-row')).toHaveCount(2);
    expect(await effectTypes(page)).toEqual([]);
    const row = page.locator('[data-testid="layer-row"]').first();
    await row.click({ button: 'right' });
    await page.getByTestId('menu-paste-fx').click();
    expect(await effectTypes(page)).toEqual(['gaussianBlur', 'invert']);
    await expect(row.getByTestId('fx-chip')).toBeVisible();
    await row.click({ button: 'right' });
    await page.getByTestId('menu-clear-fx').click();
    expect(await effectTypes(page)).toEqual([]);
    await page.evaluate(() => (window as any).__photochop.run('layer.delete'));
  });

  await test.step('the fx chip turns every effect off and on', async () => {
    const chip = page.getByTestId('fx-chip').first();
    const on = await sample(page, 20, 100);
    await chip.click();
    expect(diff(await sample(page, 20, 100), on)).toBeGreaterThan(40);
    await chip.click();
    expect(diff(await sample(page, 20, 100), on)).toBeLessThanOrEqual(1);
  });

  await test.step('flatten effects bakes the look into the pixels', async () => {
    const look = await sample(page, 60, 60);
    await page.evaluate(() => (window as any).__photochop.run('image.flattenEffects'));
    expect(await effectTypes(page)).toEqual([]);
    expect(diff(await sample(page, 60, 60), look)).toBeLessThanOrEqual(2);
  });
});

test('adjustment layer with a mask and clipping; fill layers', async ({ page }) => {
  await openFixture(page);
  const orig = await sample(page, 30, 30);
  const origFar = await sample(page, 180, 130);

  await test.step('+ Add > Adjustment layer > Invert', async () => {
    await page.getByTestId('add-layer').click();
    await page.getByTestId('add-adjustment-layer').click();
    await page.getByTestId('fx-add-search').fill('invert');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-testid="layer-row"][data-layer-type="adjustment"]')).toHaveCount(1);
    await expect(page.getByTestId('adjustment-props')).toBeVisible();
    expect(Math.abs((await sample(page, 30, 30))[1] - (255 - orig[1]))).toBeLessThanOrEqual(2);
  });

  await test.step('a mask from a selection limits it', async () => {
    await page.evaluate(() => {
      const h = (window as any).__photochop; const d = h.activeDoc(); const E = h.engine;
      d.history.push(E.commands.setSelection(d, E.selectionFromMask(E.rectMask(d.width, d.height, { x: 0, y: 0, w: 100, h: 150 }))));
      h.run('layer.addMaskSel');
    });
    expect(Math.abs((await sample(page, 30, 30))[1] - (255 - orig[1]))).toBeLessThanOrEqual(2);
    expect(diff(await sample(page, 180, 130), origFar)).toBeLessThanOrEqual(1);
    await page.evaluate(() => (window as any).__photochop.run('select.none'));
  });

  await test.step('clipped to a shape it only changes the shape (Ctrl Alt G, Alt-click, menu)', async () => {
    await page.evaluate(() => {
      const h = (window as any).__photochop; const d = h.activeDoc(); const E = h.engine;
      const adj = d.activeId;
      const s = E.createShapeNode('Box', { shape: 'rect', x: 10, y: 10, w: 40, h: 40, fill: [128, 128, 128, 255] });
      d.history.push(E.commands.addNode(d, s, null, 1));
      d.history.push(E.commands.setMask(d, adj, null));
      d.activeId = adj; d.selectedIds = [adj];
    });
    await page.getByTestId('canvas').focus();
    await page.keyboard.press('Control+Alt+g');
    await expect.poll(() => page.evaluate(() => { const d = (window as any).__photochop.activeDoc(); return d.getNode(d.activeId).clip; })).toBe(true);
    expect(diff(await sample(page, 180, 130), origFar)).toBeLessThanOrEqual(1);
    const inBox = await sample(page, 30, 30);
    expect(Math.abs(inBox[0] - 127)).toBeLessThanOrEqual(2);
    await expect(page.locator('.layer-row.clipped')).toHaveCount(1);
    // Alt-click on the line between the adjustment row and the shape row releases it.
    const rows = page.getByTestId('layer-row');
    const lower = (await rows.nth(1).boundingBox())!;
    await page.keyboard.down('Alt');
    await page.mouse.click(lower.x + lower.width / 2, lower.y + 2);
    await page.keyboard.up('Alt');
    await expect(page.locator('.layer-row.clipped')).toHaveCount(0);
    await rows.first().click({ button: 'right' });
    await page.getByTestId('menu-clip').click();
    await expect(page.locator('.layer-row.clipped')).toHaveCount(1);
  });

  await test.step('solid, gradient and pattern fill layers', async () => {
    const hash = () => page.evaluate(() => {
      const r = (window as any).__photochop.readPixels(0, 0, 200, 150).data as number[];
      let x = 0;
      for (let i = 0; i < r.length; i += 3) x = (x * 31 + r[i]) >>> 0;
      return x;
    });
    for (const kind of ['solid', 'gradient', 'pattern']) {
      const h0 = await hash();
      await page.getByTestId('add-layer').click();
      await page.getByTestId(`add-fill-${kind}`).click();
      await expect(page.getByTestId('fill-props')).toBeVisible();
      const fill = await page.evaluate(() => { const d = (window as any).__photochop.activeDoc(); return d.getNode(d.activeId).fill.kind; });
      expect(fill).toBe(kind);
      expect(await hash()).not.toBe(h0);
    }
    await expect(page.locator('[data-testid="layer-row"][data-layer-type="fill"]')).toHaveCount(3);
  });
});

test('all 27 blend modes are listed in groups and give distinct results', async ({ page }) => {
  await openFixture(page);
  await page.evaluate(async () => {
    const h = (window as any).__photochop; const d = h.activeDoc(); const E = h.engine;
    const c = new OffscreenCanvas(200, 150); const g = c.getContext('2d')!;
    const lg = g.createLinearGradient(0, 0, 0, 150);
    lg.addColorStop(0, '#ff00ff'); lg.addColorStop(0.33, '#00ffff'); lg.addColorStop(0.66, '#808080'); lg.addColorStop(1, '#202000');
    g.fillStyle = lg; g.fillRect(0, 0, 200, 150);
    const n = E.rasterFromBitmap(await createImageBitmap(c), 'Top');
    d.history.push(E.commands.addNode(d, n, null, 1));
    d.history.push(E.commands.setProps(d, n.id, { opacity: 0.7 }));
    d.activeId = n.id; d.selectedIds = [n.id];
    h.run('view.fit');
  });
  const select = page.getByTestId('blend-select');
  await expect(select).toBeVisible();
  const values = await select.locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
  expect(values).toHaveLength(27);
  expect(await select.locator('optgroup').count()).toBe(6);
  const hashes = new Set<string>();
  for (const v of values) {
    await select.selectOption(v);
    const h = await page.evaluate(() => {
      const r = (window as any).__photochop.readPixels(0, 0, 200, 150).data as number[];
      let x = 0;
      for (let i = 0; i < r.length; i += 7) x = (x * 31 + r[i]) >>> 0;
      return String(x);
    });
    hashes.add(h);
  }
  expect(hashes.size).toBe(27);
});

test('presets apply, save and reapply; watermark adds a layer', async ({ page }) => {
  await openFixture(page);
  await page.evaluate(() => (window as any).__photochop.run('image.presets'));
  await expect(page.getByTestId('presets-sheet')).toBeVisible();
  await page.locator('[data-testid="preset-item"][data-name="Vivid"] button').click();
  await page.getByTestId('preset-apply').click();
  expect(await effectTypes(page)).toEqual(['vibrance', 'brightnessContrast']);
  await page.getByTestId('preset-save-name').fill('Mine');
  await page.getByTestId('preset-save').click();
  await expect(page.locator('[data-testid="preset-item"][data-name="Mine"]')).toHaveCount(1);
  const saved = await page.evaluate(() => { const d = (window as any).__photochop.activeDoc(); return d.getNode(d.activeId).effects.map((e: any) => ({ t: e.type, p: e.params, a: e.amount })); });
  await page.evaluate(() => (window as any).__photochop.run('layer.clearEffects'));
  expect(await effectTypes(page)).toEqual([]);
  await page.locator('[data-testid="preset-item"][data-name="Mine"] button').click();
  await page.getByTestId('preset-apply').click();
  const again = await page.evaluate(() => { const d = (window as any).__photochop.activeDoc(); return d.getNode(d.activeId).effects.map((e: any) => ({ t: e.type, p: e.params, a: e.amount })); });
  expect(again).toEqual(saved);
  await page.getByTestId('presets-sheet').getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(page.getByTestId('presets-sheet')).toHaveCount(0);

  await page.evaluate(() => (window as any).__photochop.run('image.watermark'));
  await page.getByTestId('watermark-text').fill('PHOTOCHOP');
  await page.getByTestId('watermark-add').click();
  await expect(page.locator('[data-testid="layer-row"][data-layer-name="Watermark"][data-layer-type="text"]')).toHaveCount(1);
  await page.evaluate(() => (window as any).__photochop.run('image.watermark'));
  await page.getByTestId('watermark-layout').getByText('Tiled').click();
  await page.getByTestId('watermark-add').click();
  await expect(page.locator('[data-testid="layer-row"][data-layer-name="Watermark"][data-layer-type="fill"]')).toHaveCount(1);
});

test('compare (hold, Y, split) and the histogram follows levels', async ({ page }) => {
  await openFixture(page);
  const orig = await sample(page, 20, 100);
  await addEffect(page, 'invert', 'invert');
  const inv = await sample(page, 20, 100);

  const btn = (await page.getByTestId('before-button').boundingBox())!;
  await page.mouse.move(btn.x + btn.width / 2, btn.y + btn.height / 2);
  await page.mouse.down();
  expect(diff(await sample(page, 20, 100), orig)).toBeLessThanOrEqual(1);
  await page.mouse.up();
  expect(diff(await sample(page, 20, 100), inv)).toBeLessThanOrEqual(1);

  await page.getByTestId('canvas').focus();
  await page.keyboard.down('y');
  expect(diff(await sample(page, 20, 100), orig)).toBeLessThanOrEqual(1);
  await page.keyboard.up('y');
  expect(diff(await sample(page, 20, 100), inv)).toBeLessThanOrEqual(1);

  await page.getByTestId('before-button').dblclick();
  await expect(page.getByTestId('split-view')).toBeVisible();
  const h = (await page.getByTestId('split-handle').boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 - 60, h.y + h.height / 2, { steps: 4 });
  await page.mouse.up();
  const now = Number(await page.getByTestId('split-handle').getAttribute('aria-valuenow'));
  expect(now).toBeLessThan(50);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('split-view')).toHaveCount(0);

  await page.locator('[data-effect-type="invert"] [data-testid="fx-menu"]').click();
  await page.getByTestId('fx-menu-delete').click();
  await page.getByTestId('histogram-toggle').click();
  const stats = page.getByTestId('histogram-stats');
  await expect(stats).toBeVisible();
  const m0 = Number(await stats.getAttribute('data-mean'));
  await page.evaluate(() => (window as any).__photochop.run('adjust.levels'));
  await page.getByTestId('fx-param-inBlack').fill('120');
  await page.getByTestId('fx-param-inBlack').press('Enter');
  await expect.poll(async () => Number(await stats.getAttribute('data-mean')), { timeout: 5000 }).toBeLessThan(m0 - 10);
});

test('effects survive reload, .photochop round trip, and PNG export matches the screen', async ({ page }, testInfo) => {
  await openFixture(page, 'Keeps');
  await addEffect(page, 'invert', 'invert');
  await addEffect(page, 'drop shadow', 'dropShadow', true);
  await page.evaluate(() => (window as any).__photochop.run('adjust.vibrance'));
  await page.evaluate(() => { (window as any).__photochop.activeDoc(); });
  await page.evaluate(() => (window as any).__photochop.run('adjLayer.posterise'));
  const shape = async () => page.evaluate(() => {
    const d = (window as any).__photochop.activeDoc();
    return d.flatten().map((r: any) => ({ t: r.node.type, fx: (r.node.type === 'adjustment' ? [r.node.effect, ...r.node.effects] : r.node.effects).map((e: any) => e.type) }));
  });
  const want = await shape();
  expect(want).toEqual([{ t: 'adjustment', fx: ['posterise'] }, { t: 'raster', fx: ['invert', 'dropShadow', 'vibrance'] }]);
  const screen = await page.evaluate(() => (window as any).__photochop.readPixels(0, 0, 200, 150).data as number[]);

  await test.step('reload', async () => {
    await page.evaluate(() => (window as any).__photochop.flush());
    await page.reload();
    await expect(page.getByTestId('editor')).toBeVisible();
    await expect.poll(shape).toEqual(want);
  });

  const projectPath = testInfo.outputPath('Keeps.photochop');
  await test.step('.photochop round trip', async () => {
    await page.getByTestId('canvas').focus();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    await dl.saveAs(projectPath);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]);
    await chooser.setFiles(projectPath);
    await expect(page.getByTestId('doc-tab')).toHaveCount(2);
    await expect.poll(shape).toEqual(want);
  });

  await test.step('PNG export equals the composite', async () => {
    await page.getByTestId('canvas').focus();
    await page.keyboard.press('Control+e');
    await page.getByTestId('fmt-png').click();
    await expect(page.getByTestId('loss-list')).toContainText('live effects will be flattened');
    await expect(page.getByTestId('loss-list')).toContainText('1 adjustment layer will be merged');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-go').click()]);
    const file = testInfo.outputPath('Keeps.png');
    await dl.saveAs(file);
    const b64 = fs.readFileSync(file).toString('base64');
    const maxDiff = await page.evaluate(async ([data, ref]) => {
      const bin = Uint8Array.from(atob(data as string), (ch) => ch.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bin], { type: 'image/png' }));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      const px = g.getImageData(0, 0, bmp.width, bmp.height).data;
      let m = 0;
      const r = ref as number[];
      for (let i = 0; i < r.length; i++) m = Math.max(m, Math.abs(px[i] - r[i]));
      return { m, w: bmp.width, h: bmp.height };
    }, [b64, screen] as const);
    expect(maxDiff.w).toBe(200);
    expect(maxDiff.h).toBe(150);
    expect(maxDiff.m).toBeLessThanOrEqual(2);
  });
});

test('compact layout at 390 px: effects reachable, 44 px targets, no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openFixture(page);
  await page.evaluate(() => (window as any).__photochop.run('adjust.brightnessContrast'));
  await expect(page.locator('[data-testid="fx-row"][data-effect-type="brightnessContrast"]')).toBeVisible();
  const sizes = await page.evaluate(() => {
    const q = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    return { handle: q('[data-testid="fx-handle"]').height, menu: q('[data-testid="fx-menu"]').height, slider: q('[data-testid="fx-amount-slider"]').height };
  });
  expect(sizes.handle).toBeGreaterThanOrEqual(44);
  expect(sizes.menu).toBeGreaterThanOrEqual(44);
  expect(sizes.slider).toBeGreaterThanOrEqual(44);
  await page.getByTestId('add-effect').click();
  await expect(page.getByTestId('fx-add-pop')).toBeVisible();
  const over = await page.evaluate(() => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth) out.push('document');
    const pop = document.querySelector('[data-testid="fx-add-pop"]')!.getBoundingClientRect();
    if (pop.left < 0 || pop.right > window.innerWidth) out.push('popover');
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.sheet *, .fx-pop *'))) {
      const s = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 1 && (s.overflowX === 'auto' || s.overflowX === 'scroll')) out.push(el.className);
    }
    return out;
  });
  expect(over).toEqual([]);
  await page.keyboard.press('Escape');
});
