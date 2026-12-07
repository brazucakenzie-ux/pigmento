import { expect, test, type Page } from '@playwright/test';
import { drag, launchApp, pixel, ready, type AppHandle } from './harness';

let h: AppHandle;

test.afterEach(async () => {
  if (!h) return;
  expect(h.errors).toEqual([]);
  await h.close();
  h = undefined as unknown as AppHandle;
});

const RED = { r: 220, g: 30, b: 30, a: 255 };
const BLUE = { r: 30, g: 60, b: 210, a: 255 };

const layerPixel = (page: Page, id: string, x: number, y: number) => page.evaluate(([l, px, py]) => window.__pigmentoTest!.layerPixel(l as string, px as number, py as number), [id, x, y] as const);

/** Red on the left of x = 400, blue on the right, on the first layer; returns its id. */
async function redBlue(page: Page): Promise<string> {
  const id = await page.evaluate(() => window.__pigmentoTest!.layers().activeId);
  await page.evaluate(([l, r, b]) => {
    const t = window.__pigmentoTest!;
    const { width, height } = t.doc();
    t.fillLayer(l, r, { x: 0, y: 0, w: 400, h: height });
    t.fillLayer(l, b, { x: 400, y: 0, w: width - 400, h: height });
  }, [id, RED, BLUE] as const);
  return id;
}

test('Blur with Sample all layers softens the picture on an empty layer above, leaving the picture’s own layer untouched', async () => {
  h = await launchApp();
  await ready(h.page);
  const { page } = h;
  const base = await redBlue(page);
  const top = await page.evaluate(() => window.__pigmentoTest!.addLayer());
  const steps = (await page.evaluate(() => window.__pigmentoTest!.history())).index;
  await page.evaluate(() => window.__pigmentoTest!.useTool('blur', { size: 80, strength: 100, sampleAll: true }));
  await drag(page, [
    [300, 300],
    [400, 300],
    [500, 300],
  ]);
  // The picture's own layer is as it was.
  expect(await layerPixel(page, base, 396, 300)).toEqual(RED);
  expect(await layerPixel(page, base, 404, 300)).toEqual(BLUE);
  // The empty layer holds the softened picture where the stroke went, and nothing elsewhere.
  const p = (await layerPixel(page, top, 398, 300))!;
  expect(p.a).toBeGreaterThan(200);
  expect(p.r).toBeGreaterThan(60);
  expect(p.b).toBeGreaterThan(60);
  expect((await layerPixel(page, top, 400, 600))!.a).toBe(0);
  // So the picture shows the edge softened.
  const seen = await pixel(page, 398, 300);
  expect(seen.r).toBeGreaterThan(60);
  expect(seen.b).toBeGreaterThan(60);
  // One undo step.
  expect((await page.evaluate(() => window.__pigmentoTest!.history())).index).toBe(steps + 1);
  await page.keyboard.press('Control+z');
  expect((await layerPixel(page, top, 398, 300))!.a).toBe(0);
});

test('Blur softens as far as Strength in one stroke, however often it passes, and a new stroke softens more', async () => {
  h = await launchApp();
  await ready(h.page);
  const { page } = h;
  const base = await redBlue(page);
  await page.evaluate(() => window.__pigmentoTest!.useTool('blur', { size: 60, strength: 50, sampleAll: false }));
  const scrub = async () =>
    drag(page, [
      [330, 300],
      [470, 300],
      [330, 300],
      [470, 300],
      [330, 300],
      [470, 300],
    ]);
  await scrub();
  const once = (await layerPixel(page, base, 396, 300))!;
  // Half way to the blurred copy, not all the way, though the stroke passed six times.
  expect(once.b).toBeGreaterThan(RED.b + 5);
  expect(once.b).toBeLessThan(120);
  await scrub();
  const twice = (await layerPixel(page, base, 396, 300))!;
  expect(twice.b).toBeGreaterThan(once.b + 3);
});
