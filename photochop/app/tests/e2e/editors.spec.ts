// 0.3.0 custom effect editors through the real UI: curves, levels, the gradient editor, Colour
// lookup with a tiny .cube file, and the Liquify workspace; plus the 0.3.0 follow-up fixes
// (params hidden by showWhen, one opacity control, Paste effects replaces) and the compact
// layout at 390 px. Fixtures are built in the page through window.__photochop.engine.
import { expect, test, type Page } from '@playwright/test';

type RGBA = [number, number, number, number];
/* eslint-disable @typescript-eslint/no-explicit-any */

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

const sample = (page: Page, x: number, y: number): Promise<RGBA> => page.evaluate(([dx, dy]) => (window as any).__photochop.samplePixel(dx, dy), [x, y] as const);
const cursor = (page: Page): Promise<number> => page.evaluate(() => (window as any).__photochop.activeDoc().history.cursor);
const diff = (a: RGBA, b: RGBA) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

/** Params of the active layer's effect of a type. */
function params(page: Page, type: string): Promise<any> {
  return page.evaluate((t) => { const d = (window as any).__photochop.activeDoc(); return d.getNode(d.activeId).effects.find((e: any) => e.type === t)?.params; }, type);
}
function effectTypes(page: Page): Promise<string[]> {
  return page.evaluate(() => { const d = (window as any).__photochop.activeDoc(); return d.getNode(d.activeId).effects.map((e: any) => e.type); });
}

async function addEffect(page: Page, query: string, type: string, styles = false) {
  await page.getByTestId(styles ? 'add-style' : 'add-effect').click();
  await page.getByTestId('fx-add-search').fill(query);
  await page.getByTestId(`fx-add-${type}`).click();
  await expect(page.locator(`[data-testid="fx-row"][data-effect-type="${type}"]`)).toHaveCount(1);
}

/** Client point of a curve value (the graph's viewBox is 256 plus a 6 unit margin each side). */
async function graphAt(page: Page, x: number, y: number) {
  await page.getByTestId('curves-graph').scrollIntoViewIfNeeded();
  const b = (await page.getByTestId('curves-graph').boundingBox())!;
  return { cx: b.x + ((x + 6) / 268) * b.width, cy: b.y + ((255 - y + 6) / 268) * b.height };
}

async function noHorizontalScroll(page: Page) {
  const r = await page.evaluate(() => {
    const doc = document.scrollingElement!;
    // Each container that scrolls sideways, named with the first descendant that sticks out of it.
    const wide = Array.from(document.querySelectorAll<HTMLElement>('.sheet-body, .fx-pop, .modal-body, .lq-side'))
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => {
        const right = el.getBoundingClientRect().right;
        const out = Array.from(el.querySelectorAll<HTMLElement>('*')).find((x) => x.getBoundingClientRect().right > right + 1);
        return `${el.className} <- ${out ? `${out.tagName}.${out.className}` : '?'}`;
      });
    return { page: doc.scrollWidth - doc.clientWidth, wide };
  });
  expect(r.page).toBeLessThanOrEqual(0);
  expect(r.wide).toEqual([]);
}

test('curves: add, drag and delete points, keyboard, presets, eyedropper', async ({ page }) => {
  await openFixture(page);
  const before = await sample(page, 40, 75);
  await addEffect(page, 'curves', 'curves');
  await expect(page.getByTestId('curves-editor')).toBeVisible();
  await expect(page.getByTestId('curves-point')).toHaveCount(2);

  await test.step('click adds a point; a drag moves it as one undo step and brightens the picture', async () => {
    const c0 = await cursor(page);
    const a = await graphAt(page, 128, 128);
    await page.mouse.move(a.cx, a.cy);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(a.cx, a.cy - i * 8);
    await page.mouse.up();
    await expect(page.getByTestId('curves-point')).toHaveCount(3);
    const pts = (await params(page, 'curves')).master;
    expect(pts).toHaveLength(3);
    expect(pts[1].x).toBeGreaterThan(115);
    expect(pts[1].y).toBeGreaterThan(pts[1].x + 20);
    expect(await cursor(page)).toBe(c0 + 1);
    const px = await sample(page, 40, 75);
    expect(px[0] + px[1] + px[2]).toBeGreaterThan(before[0] + before[1] + before[2] + 30);
  });

  await test.step('numeric input and output edit the selected point', async () => {
    await page.getByTestId('curves-output').fill('200');
    await page.getByTestId('curves-output').press('Enter');
    await expect.poll(async () => (await params(page, 'curves')).master[1].y).toBe(200);
  });

  await test.step('arrow keys nudge a focused point; Delete removes it', async () => {
    const pt = page.getByTestId('curves-point').nth(1);
    await pt.focus();
    const y0 = (await params(page, 'curves')).master[1].y;
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
    await expect.poll(async () => (await params(page, 'curves')).master[1].y).toBe(y0 - 5);
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('curves-point')).toHaveCount(2);
  });

  await test.step('channel tabs edit their own curve; a preset applies to the channel shown', async () => {
    await page.getByTestId('curves-channel').getByRole('radio', { name: 'Red' }).click();
    await page.getByTestId('curves-preset').selectOption('Invert');
    const p = await params(page, 'curves');
    expect(p.red).toEqual([{ x: 0, y: 255 }, { x: 255, y: 0 }]);
    expect(p.master).toHaveLength(2);
    await page.getByTestId('curves-preset').selectOption('Linear');
  });

  await test.step('dragging a point off the graph removes it', async () => {
    await page.getByTestId('curves-channel').getByRole('radio', { name: 'RGB' }).click();
    const a = await graphAt(page, 64, 64);
    await page.mouse.click(a.cx, a.cy);
    await expect(page.getByTestId('curves-point')).toHaveCount(3);
    const b = (await page.getByTestId('curves-graph').boundingBox())!;
    await page.mouse.move(a.cx, a.cy);
    await page.mouse.down();
    await page.mouse.move(a.cx, b.y + b.height + 60, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByTestId('curves-point')).toHaveCount(2);
  });

  await test.step('eyedropper places a point at the clicked pixel', async () => {
    await page.getByTestId('curves-eyedropper').click();
    const s = await page.evaluate(() => (window as any).__photochop.docToScreen(145, 40));
    await page.mouse.click(s.x, s.y);
    await expect(page.getByTestId('curves-point')).toHaveCount(3);
    const lum = Math.round(0.2126 * 240 + 0.7152 * 208 + 0.0722 * 64);
    const x = (await params(page, 'curves')).master[1].x;
    expect(Math.abs(x - lum)).toBeLessThanOrEqual(40);
  });
});

test('levels: handles drag and nudge, eyedroppers, Auto', async ({ page }) => {
  await openFixture(page);
  await addEffect(page, 'levels', 'levels');
  await expect(page.getByTestId('levels-editor')).toBeVisible();

  await test.step('dragging the black handle is one undo step', async () => {
    const c0 = await cursor(page);
    await page.getByTestId('levels-editor').scrollIntoViewIfNeeded();
    const h = (await page.getByTestId('levels-inBlack').boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(h.x + h.width / 2 + i * 10, h.y + h.height / 2);
    await page.mouse.up();
    expect((await params(page, 'levels')).inBlack).toBeGreaterThan(20);
    expect(await cursor(page)).toBe(c0 + 1);
  });

  await test.step('keyboard: white handle, midtone handle, output handle', async () => {
    await page.getByTestId('levels-inWhite').focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(async () => (await params(page, 'levels')).inWhite).toBe(235);
    await page.getByTestId('levels-grey').focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await params(page, 'levels')).gamma).toBeGreaterThan(1.05);
    await page.getByTestId('levels-outBlack').focus();
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(async () => (await params(page, 'levels')).outBlack).toBe(10);
  });

  await test.step('per channel: the Red tab writes red keys', async () => {
    await page.getByTestId('levels-channel').getByRole('radio', { name: 'Red' }).click();
    await page.getByTestId('fx-param-redInBlack').fill('30');
    await page.getByTestId('fx-param-redInBlack').press('Enter');
    await expect.poll(async () => (await params(page, 'levels')).redInBlack).toBe(30);
  });

  await test.step('white eyedropper sets each channel from a pixel', async () => {
    await page.getByTestId('levels-pick-white').click();
    const s = await page.evaluate(() => (window as any).__photochop.docToScreen(145, 40));
    await page.mouse.click(s.x, s.y);
    const p = await params(page, 'levels');
    expect(p.redInWhite).toBeGreaterThan(150);
    expect(p.blueInWhite).toBeLessThan(p.redInWhite);
  });

  await test.step('Auto stretches the channels', async () => {
    await page.getByTestId('levels-auto').click();
    const p = await params(page, 'levels');
    expect(p.outBlack).toBe(0);
    expect([p.redInBlack, p.greenInBlack, p.blueInBlack].some((v: number) => v > 0) || [p.redInWhite, p.greenInWhite, p.blueInWhite].some((v: number) => v < 255)).toBe(true);
  });
});

test('gradient editor: stops add, drag, delete, fields, type, presets', async ({ page }) => {
  await openFixture(page);
  await addEffect(page, 'gradient overlay', 'gradientOverlay', true);
  await page.locator('[data-effect-type="gradientOverlay"] [data-testid="fx-param-gradient"]').click();
  await expect(page.getByTestId('gradient-editor')).toBeVisible();
  const grad = async () => (await params(page, 'gradientOverlay')).gradient;

  await test.step('click the bar to add a stop', async () => {
    const bar = (await page.getByTestId('gradient-bar').boundingBox())!;
    await page.mouse.click(bar.x + bar.width * 0.5, bar.y + bar.height / 2);
    await expect(page.getByTestId('gradient-stop')).toHaveCount(3);
    const g = await grad();
    expect(Math.abs(g.stops[2].pos - 0.5)).toBeLessThan(0.03);
  });

  await test.step('drag a stop, then nudge it with the keyboard', async () => {
    const st = (await page.getByTestId('gradient-stop').nth(2).boundingBox())!;
    const bar = (await page.getByTestId('gradient-bar').boundingBox())!;
    const c0 = await cursor(page);
    await page.mouse.move(st.x + st.width / 2, st.y + st.height / 2);
    await page.mouse.down();
    await page.mouse.move(bar.x + bar.width * 0.25, st.y + st.height / 2, { steps: 5 });
    await page.mouse.up();
    expect(Math.abs((await grad()).stops[2].pos - 0.25)).toBeLessThan(0.03);
    expect(await cursor(page)).toBe(c0 + 1);
    await page.getByTestId('gradient-stop').nth(2).focus();
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(async () => Math.round((await grad()).stops[2].pos * 100)).toBeGreaterThanOrEqual(34);
  });

  await test.step('location and opacity fields', async () => {
    await page.getByTestId('gradient-stop-pos').fill('60');
    await page.getByTestId('gradient-stop-pos').press('Enter');
    await expect.poll(async () => (await grad()).stops[2].pos).toBeCloseTo(0.6, 2);
    await page.getByTestId('gradient-stop-opacity').fill('50');
    await page.getByTestId('gradient-stop-opacity').press('Enter');
    await expect.poll(async () => (await grad()).stops[2].color[3]).toBe(128);
  });

  await test.step('Delete removes the selected stop; two always stay', async () => {
    await page.getByTestId('gradient-stop').nth(2).focus();
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('gradient-stop')).toHaveCount(2);
    await expect(page.getByTestId('gradient-stop-delete')).toBeDisabled();
  });

  await test.step('type and a preset', async () => {
    await page.getByTestId('gradient-type').selectOption('radial');
    expect((await grad()).type).toBe('radial');
    await page.getByTestId('gradient-preset').nth(4).click();
    const g = await grad();
    expect(g.type).toBe('radial');
    expect(g.stops.length).toBeGreaterThanOrEqual(2);
    await page.getByTestId('gradient-done').click();
    await expect(page.getByTestId('gradient-editor')).toHaveCount(0);
  });
});

test('colour lookup: load a .cube file, use it, delete it', async ({ page }) => {
  await openFixture(page);
  const before = await sample(page, 40, 75);
  await addEffect(page, 'lookup', 'colourLookup');
  // A 2 x 2 x 2 table that inverts every colour (red changes fastest).
  const rows: string[] = [];
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) rows.push(`${1 - r} ${1 - g} ${1 - b}`);
  const cube = `TITLE "Invert"\nLUT_3D_SIZE 2\n${rows.join('\n')}\n`;
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('lut-load').click();
  await (await chooser).setFiles({ name: 'invert.cube', mimeType: 'text/plain', buffer: Buffer.from(cube) });
  await expect(page.getByTestId('lut-item')).toHaveCount(1);
  await expect.poll(async () => (await params(page, 'colourLookup')).lut.asset).not.toBe('');
  const px = await sample(page, 40, 75);
  expect(diff(px, [255 - before[0], 255 - before[1], 255 - before[2], 255])).toBeLessThanOrEqual(3);
  await page.getByTestId('lut-delete').click();
  await expect(page.getByTestId('lut-item')).toHaveCount(0);
  expect((await params(page, 'colourLookup')).lut.asset).toBe('');
  expect(diff(await sample(page, 40, 75), before)).toBeLessThanOrEqual(1);
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('lut-item')).toHaveCount(1);
});

test('liquify: push changes pixels, Apply stores an effect, reopening resumes it', async ({ page }) => {
  await openFixture(page);
  const before = await page.evaluate(() => (window as any).__photochop.readPixels(0, 0, 200, 150).data as number[]);
  await page.evaluate(() => (window as any).__photochop.run('filter.liquify'));
  await expect(page.getByTestId('liquify')).toBeVisible();
  const canvas = page.getByTestId('liquify-canvas');
  await expect(canvas).toBeVisible();
  const b = (await canvas.boundingBox())!;
  await page.getByTestId('liquify-size').fill('80');
  await page.getByTestId('liquify-size').press('Enter');
  await page.mouse.move(b.x + b.width * 0.4, b.y + b.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.75, b.y + b.height * 0.5, { steps: 12 });
  await page.mouse.up();
  await page.getByTestId('liquify-mesh').check({ force: true });
  await page.getByTestId('liquify-apply').click();
  await expect(page.getByTestId('liquify')).toHaveCount(0);
  expect(await effectTypes(page)).toEqual(['liquify']);
  const field = await page.evaluate(() => {
    const d = (window as any).__photochop.activeDoc();
    const id = d.getNode(d.activeId).effects[0].params.field.asset;
    const a = d.assets.get(id);
    return a ? { kind: a.kind, max: Math.max(...Array.from(a.data as Float32Array).map(Math.abs)) } : null;
  });
  expect(field?.kind).toBe('field');
  expect(field!.max).toBeGreaterThan(5);
  const after = await page.evaluate(() => (window as any).__photochop.readPixels(0, 0, 200, 150).data as number[]);
  let changed = 0;
  for (let i = 0; i < after.length; i += 4) if (Math.abs(after[i] - before[i]) + Math.abs(after[i + 1] - before[i + 1]) + Math.abs(after[i + 2] - before[i + 2]) > 30) changed++;
  expect(changed).toBeGreaterThan(300);

  await test.step('reopen: the workspace resumes the stored field; Apply replaces it in one step', async () => {
    await page.getByTestId('liquify-open').click();
    await expect(page.getByTestId('liquify')).toBeVisible();
    const c0 = await cursor(page);
    const bb = (await page.getByTestId('liquify-canvas').boundingBox())!;
    await page.getByTestId('liquify-tools').getByRole('radio', { name: 'Bloat' }).click();
    await page.mouse.move(bb.x + bb.width * 0.3, bb.y + bb.height * 0.3);
    await page.mouse.down();
    await page.waitForTimeout(200);
    await page.mouse.up();
    await page.getByTestId('liquify-apply').click();
    expect(await cursor(page)).toBe(c0 + 1);
    const n = await page.evaluate(() => { const d = (window as any).__photochop.activeDoc(); return [...d.assets.values()].filter((a: any) => a.kind === 'field').length; });
    expect(n).toBe(1);
    expect(await effectTypes(page)).toEqual(['liquify']);
  });

  await test.step('Cancel with strokes asks first and changes nothing', async () => {
    const c0 = await cursor(page);
    await page.getByTestId('liquify-open').click();
    const bb = (await page.getByTestId('liquify-canvas').boundingBox())!;
    await page.mouse.move(bb.x + bb.width * 0.5, bb.y + bb.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(bb.x + bb.width * 0.6, bb.y + bb.height * 0.6, { steps: 4 });
    await page.mouse.up();
    await page.getByTestId('liquify-cancel').click();
    await page.getByTestId('confirm-ok').click();
    await expect(page.getByTestId('liquify')).toHaveCount(0);
    expect(await cursor(page)).toBe(c0);
  });
});

test('fixes: showWhen hides params, one opacity control, Paste effects replaces the stack', async ({ page }) => {
  await openFixture(page);

  await test.step('Stroke shows the gradient only when Fill is Gradient', async () => {
    await addEffect(page, 'stroke', 'stroke', true);
    const row = page.locator('[data-effect-type="stroke"]');
    await expect(row.locator('[data-param="color"]')).toHaveCount(1);
    await expect(row.locator('[data-param="gradient"]')).toHaveCount(0);
    await expect(row.locator('[data-param="alignWithLayer"]')).toHaveCount(0);
    await row.getByTestId('fx-param-fillType').selectOption('gradient');
    await expect(row.locator('[data-param="gradient"]')).toHaveCount(1);
    await expect(row.locator('[data-param="alignWithLayer"]')).toHaveCount(1);
    await expect(row.locator('[data-param="color"]')).toHaveCount(0);
  });

  await test.step('layer opacity lives only in the Layers panel strip', async () => {
    // (Style rows have their own Opacity, which is the style's strength, not the layer's.)
    await expect(page.getByTestId('inspector').locator('.insp-row', { hasText: 'Opacity' })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Opacity', exact: true })).toHaveCount(1);
    await expect(page.getByTestId('layer-opacity')).toHaveCount(1);
  });

  await test.step('Paste effects replaces the target stack in one undo step', async () => {
    await addEffect(page, 'invert', 'invert');
    await page.evaluate(() => (window as any).__photochop.run('layer.copyEffects'));
    await page.evaluate(() => (window as any).__photochop.run('layer.new'));
    await addEffect(page, 'gaussian', 'gaussianBlur');
    expect(await effectTypes(page)).toEqual(['gaussianBlur']);
    const c0 = await cursor(page);
    await page.evaluate(() => (window as any).__photochop.run('layer.pasteEffects'));
    expect(await effectTypes(page)).toEqual(['stroke', 'invert']);
    expect(await cursor(page)).toBe(c0 + 1);
    await page.getByTestId('undo').click();
    expect(await effectTypes(page)).toEqual(['gaussianBlur']);
  });
});

test.describe('compact layout at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('curves, levels, gradient editor and liquify fit without horizontal scroll', async ({ page }) => {
    await openFixture(page);
    await page.getByTestId('sheet').locator('.sheet-handle').click();
    await page.getByTestId('sheet').locator('.sheet-handle').click();
    await expect(page.getByTestId('sheet')).toHaveAttribute('data-state', 'full');
    await expect(page.getByTestId('layer-opacity')).toBeVisible();

    await addEffect(page, 'curves', 'curves');
    await page.getByTestId('curves-graph').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('curves-eyedropper')).toBeVisible();
    const eb = (await page.getByTestId('curves-eyedropper').boundingBox())!;
    expect(eb.width).toBeGreaterThanOrEqual(44);
    expect(eb.x + eb.width).toBeLessThanOrEqual(390);
    await noHorizontalScroll(page);

    await addEffect(page, 'levels', 'levels');
    await page.getByTestId('levels-auto').scrollIntoViewIfNeeded();
    const hb = (await page.getByTestId('levels-inWhite').boundingBox())!;
    expect(hb.height).toBeGreaterThanOrEqual(44);
    expect(hb.x + hb.width).toBeLessThanOrEqual(390 + 22);
    await noHorizontalScroll(page);

    await addEffect(page, 'gradient overlay', 'gradientOverlay', true);
    await page.locator('[data-effect-type="gradientOverlay"] [data-testid="fx-param-gradient"]').click();
    await expect(page.getByTestId('gradient-editor')).toBeVisible();
    const pop = (await page.getByTestId('gradient-pop').boundingBox())!;
    expect(pop.x).toBeGreaterThanOrEqual(0);
    expect(pop.x + pop.width).toBeLessThanOrEqual(390);
    await noHorizontalScroll(page);
    await page.getByTestId('gradient-done').click();

    await page.evaluate(() => (window as any).__photochop.run('filter.liquify'));
    await expect(page.getByTestId('liquify-canvas')).toBeVisible();
    await expect(page.getByTestId('liquify-apply')).toBeInViewport();
    await page.waitForTimeout(400); // the sheet's opening animation scales it by 0.99
    const ab = (await page.getByTestId('liquify-apply').boundingBox())!;
    expect(ab.height).toBeGreaterThanOrEqual(44);
    await noHorizontalScroll(page);
    await page.getByTestId('liquify-cancel').click();
    await expect(page.getByTestId('liquify')).toHaveCount(0);
  });
});
