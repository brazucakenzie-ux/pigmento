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

test('Sponge greys colours where you paint, and Dodge lightens them keeping their colour, each as one undo step', async () => {
  h = await launchApp();
  await ready(h.page);
  const { page } = h;
  const base = await redBlue(page);
  const steps = (await page.evaluate(() => window.__pigmentoTest!.history())).index;
  await page.evaluate(() => window.__pigmentoTest!.useTool('sponge', { size: 60, strength: 100, mode: 'desaturate' }));
  expect(await page.evaluate(() => window.__pigmentoTest!.tool())).toBe('sponge');
  await drag(page, [
    [100, 200],
    [300, 200],
  ]);
  // Almost grey: the soft brush builds up to about 98 % in one pass, as it does painting.
  const grey = (await layerPixel(page, base, 200, 200))!;
  expect(Math.max(grey.r, grey.g, grey.b) - Math.min(grey.r, grey.g, grey.b)).toBeLessThanOrEqual(8);
  // Outside the stroke, still red.
  expect(await layerPixel(page, base, 200, 500)).toEqual(RED);
  await page.evaluate(() => window.__pigmentoTest!.useTool('dodgeBurn', { size: 60, strength: 100, mode: 'dodge', range: 'midtones', protectTones: true }));
  await drag(page, [
    [500, 400],
    [700, 400],
  ]);
  const light = (await layerPixel(page, base, 600, 400))!;
  // Lighter, and still clearly blue rather than washed out to lavender.
  expect(light.r + light.g + light.b).toBeGreaterThan(BLUE.r + BLUE.g + BLUE.b + 60);
  expect(light.b).toBeGreaterThan(light.r + 60);
  expect((await page.evaluate(() => window.__pigmentoTest!.history())).index).toBe(steps + 2);
});

test('Smudge with Finger painting starts with colour 1 and smears it out; with Sample all layers it smudges onto an empty layer', async () => {
  h = await launchApp();
  await ready(h.page);
  const { page } = h;
  const base = await page.evaluate(() => window.__pigmentoTest!.layers().activeId);
  const steps = (await page.evaluate(() => window.__pigmentoTest!.history())).index;
  // Colour 1 is black; the new picture's layer is empty.
  await page.evaluate(() => window.__pigmentoTest!.useTool('smudge', { size: 30, strength: 70, finger: true, sampleAll: false }));
  await drag(page, [
    [200, 200],
    [400, 200],
    [600, 200],
  ]);
  // Black, laid thickly where the stroke starts and wearing off along it.
  const near = (await layerPixel(page, base, 215, 200))!;
  const far = (await layerPixel(page, base, 590, 200))!;
  expect(near).toMatchObject({ r: 0, g: 0, b: 0 });
  expect(near.a).toBeGreaterThan(150);
  expect(far.a).toBeLessThan(near.a - 100);
  expect((await page.evaluate(() => window.__pigmentoTest!.history())).index).toBe(steps + 1);
  await page.keyboard.press('Control+z');
  expect((await layerPixel(page, base, 215, 200))!.a).toBe(0);

  // Red and blue below, an empty layer above: smudging red into the blue paints on the empty layer only.
  await redBlue(page);
  const top = await page.evaluate(() => window.__pigmentoTest!.addLayer());
  await page.evaluate(() => window.__pigmentoTest!.useTool('smudge', { size: 40, strength: 80, finger: false, sampleAll: true }));
  await drag(page, [
    [330, 300],
    [400, 300],
    [470, 300],
  ]);
  expect(await layerPixel(page, base, 430, 300)).toEqual(BLUE);
  const p = (await layerPixel(page, top, 430, 300))!;
  expect(p.a).toBeGreaterThan(60);
  expect(p.r).toBeGreaterThan(p.b);
  expect((await layerPixel(page, top, 430, 600))!.a).toBe(0);
});
