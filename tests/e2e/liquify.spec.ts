import { expect, test, type Page } from '@playwright/test';
import { drag, launchApp, ready, type AppHandle } from './harness';

let h: AppHandle;

test.afterEach(async () => {
  if (!h) return;
  expect(h.errors).toEqual([]);
  await h.close();
  h = undefined as unknown as AppHandle;
});

const RED = { r: 220, g: 30, b: 30, a: 255 };
const BLUE = { r: 30, g: 60, b: 210, a: 255 };

const t = (page: Page) => ({
  tool: () => page.evaluate(() => window.__pigmentoTest!.tool()),
  live: () => page.evaluate(() => window.__pigmentoTest!.liveKind()),
  /** What the picture shows (the GPU composite, with Liquify's preview). */
  shown: (x: number, y: number) => page.evaluate(([px, py]) => window.__pigmentoTest!.screenPixel(px, py), [x, y] as const),
  steps: async () => (await page.evaluate(() => window.__pigmentoTest!.history())).index,
  layer: (id: string, x: number, y: number) => page.evaluate(([l, px, py]) => window.__pigmentoTest!.layerPixel(l as string, px as number, py as number), [id, x, y] as const),
});

/** Red on the left of x = 400, blue on the right; returns the layer's id. */
async function redBlue(page: Page): Promise<string> {
  return page.evaluate(([r, b]) => {
    const w = window.__pigmentoTest!;
    const id = w.layers().activeId;
    const { width, height } = w.doc();
    w.fillLayer(id, r, { x: 0, y: 0, w: 400, h: height });
    w.fillLayer(id, b, { x: 400, y: 0, w: width - 400, h: height });
    return id;
  }, [RED, BLUE] as const);
}

const push = (page: Page, y: number, from: number, to: number) =>
  drag(page, [
    [from, y],
    [(from + to) / 2, y],
    [to, y],
  ]);

test('Liquify pushes the layer in place until Apply; Ctrl+Z inside takes back a stroke, Apply is one undo step and Cancel leaves the layer as it was', async () => {
  h = await launchApp();
  await ready(h.page);
  const { page } = h;
  const lq = t(page);
  const base = await redBlue(page);
  const before = await lq.steps();

  // Ctrl+Shift+W starts liquifying the active layer, with Apply and Cancel.
  await page.keyboard.press('Control+Shift+W');
  expect(await lq.tool()).toBe('liquify');
  expect(await lq.live()).toBe('liquify');
  const apply = page.locator('.optionsbar').getByRole('button', { name: 'Apply' });
  await expect(apply).toBeVisible();
  await page.evaluate(() => window.__pigmentoTest!.useTool('liquify', { mode: 'push', size: 120, strength: 100 }));

  // Red pushed into the blue shows at once, while the layer itself waits for Apply.
  await push(page, 300, 370, 440);
  expect((await lq.shown(420, 300)).r).toBeGreaterThan(150);
  expect(await lq.layer(base, 420, 300)).toEqual(BLUE);

  // Ctrl+Z takes back the stroke and stays in Liquify.
  await page.keyboard.press('Control+z');
  expect(await lq.shown(420, 300)).toMatchObject({ r: BLUE.r, g: BLUE.g, b: BLUE.b });
  expect(await lq.live()).toBe('liquify');
  // Ctrl+Y puts it back.
  await page.keyboard.press('Control+y');
  expect((await lq.shown(420, 300)).r).toBeGreaterThan(150);

  // Enter applies: one undo step.
  await page.keyboard.press('Enter');
  expect(await lq.live()).toBeNull();
  expect((await lq.layer(base, 420, 300))!.r).toBeGreaterThan(150);
  expect(await lq.steps()).toBe(before + 1);
  await page.keyboard.press('Control+z');
  expect(await lq.layer(base, 420, 300)).toEqual(BLUE);

  // From the Retouch menu: Twirl, then Cancel, and nothing has changed.
  await page.keyboard.press('b');
  await page.locator('.ribbon').getByRole('button', { name: 'Retouch' }).click();
  await page.getByRole('menu', { name: 'Retouch' }).locator('[role^="menuitem"]', { hasText: 'Liquify' }).click();
  expect(await lq.live()).toBe('liquify');
  await page.evaluate(() => window.__pigmentoTest!.useTool('liquify', { mode: 'twirl' }));
  await push(page, 300, 380, 420);
  await page.locator('.optionsbar').getByRole('button', { name: 'Cancel' }).click();
  expect(await lq.live()).toBeNull();
  expect(await lq.layer(base, 420, 300)).toEqual(BLUE);
  expect(await lq.layer(base, 380, 300)).toEqual(RED);
  expect(await lq.steps()).toBe(before);
});

test('Liquify picked after selecting keeps the selection and changes only inside it', async () => {
  h = await launchApp();
  await ready(h.page);
  const { page } = h;
  const lq = t(page);
  const base = await redBlue(page);
  // The right half selected with the Select tool.
  await page.evaluate(() => {
    const w = window.__pigmentoTest!;
    w.useTool('select', {});
    const { width, height } = w.doc();
    w.selectRect(400, 0, width - 400, height);
  });
  await page.keyboard.press('Control+Shift+W');
  expect(await lq.live()).toBe('liquify');
  expect(await page.evaluate(() => window.__pigmentoTest!.selection())).not.toBeNull();
  await page.evaluate(() => window.__pigmentoTest!.useTool('liquify', { mode: 'push', size: 120, strength: 100 }));
  // Red pulled in from outside the selection, into it.
  await push(page, 300, 370, 440);
  // Blue pushed out of the selection: outside it, nothing changes.
  await push(page, 500, 440, 360);
  await page.keyboard.press('Enter');
  expect((await lq.layer(base, 420, 300))!.r).toBeGreaterThan(150);
  expect(await lq.layer(base, 380, 500)).toEqual(RED);
});
