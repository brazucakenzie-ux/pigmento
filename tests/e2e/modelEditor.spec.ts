// The model editor (Milestone 9, Stop 9B): a model's own view over the canvas, its parts, and every change one undo step.
import { expect, test, type Page } from '@playwright/test';
import { launchApp, ready, type AppHandle } from './harness';

let h: AppHandle;

test.beforeEach(async () => {
  h = await launchApp();
  await ready(h.page);
});

test.afterEach(async () => {
  expect(h.errors).toEqual([]);
  await h.close();
});

type Rgba = { r: number; g: number; b: number; a: number };
const same = (a: Rgba, b: Rgba) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 12;

/** Where a model point is on the page (the editor's view inside the canvas area). */
async function onPage(page: Page, x: number, y: number, z: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('.canvas-host').boundingBox())!;
  const p = (await page.evaluate(([px, py, pz]) => window.__pigmentoTest!.editorPoint(px, py, pz), [x, y, z] as const))!;
  return { x: box.x + p.x, y: box.y + p.y };
}

async function pixelAt(page: Page, x: number, y: number, z: number): Promise<Rgba> {
  const p = (await page.evaluate(([px, py, pz]) => window.__pigmentoTest!.editorPoint(px, py, pz), [x, y, z] as const))!;
  return page.evaluate(([sx, sy]) => window.__pigmentoTest!.editorPixel(sx, sy), [p.x, p.y] as const);
}

const editor = (page: Page) => page.evaluate(() => window.__pigmentoTest!.modelEditor());

test('Edit model opens the model editor over the canvas: the Model tab, its parts, a view to turn, slide and zoom; Esc goes back', async () => {
  const { page } = h;
  const id = await page.evaluate(() => window.__pigmentoTest!.addModel('box', { width: 200, height: 160, depth: 120 }));
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('a');
  await page.locator('.optionsbar').getByRole('button', { name: 'Edit model' }).click();

  // Only the Model tab; the parts list in the panels; the canvas is the editor's view.
  await expect(page.getByRole('tab', { name: 'Model' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveCount(0);
  await expect(page.getByRole('application', { name: /Model editor view/ })).toBeVisible();
  const parts = page.getByRole('list', { name: 'Parts' });
  await expect(parts.getByRole('button')).toHaveText(['box']);
  expect(await editor(page)).toMatchObject({ pieceId: id, view: 'perspective', selected: [] });
  const inPerspective = await pixelAt(page, 0, 0, 0);

  // Front: straight on, the box is its 200 × 160 front, and just past its sides is the background
  // (between the grid's lines, every 20 px).
  const ribbon = page.locator('.ribbon');
  await ribbon.getByRole('button', { name: 'Front' }).click();
  expect((await editor(page))!.view).toBe('front');
  await expect(ribbon.getByRole('button', { name: 'Front' })).toHaveAttribute('aria-pressed', 'true');
  const background = await pixelAt(page, 150, 130, 0);
  expect(same(inPerspective, background)).toBe(false);
  expect(same(await pixelAt(page, 90, 70, 0), background)).toBe(false);
  expect(same(await pixelAt(page, 110, 30, 0), background)).toBe(true);
  expect(same(await pixelAt(page, 30, 90, 0), background)).toBe(true);

  // Keys: 7 Top, 3 Side, 5 Perspective, 1 Front.
  for (const [key, view] of [['7', 'top'], ['3', 'side'], ['5', 'perspective'], ['1', 'front']] as const) {
    await page.keyboard.press(key);
    expect((await editor(page))!.view).toBe(view);
  }

  // Right-drag turns it (with perspective), middle-drag slides it, the wheel zooms.
  const mid = await onPage(page, 0, 0, 0);
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(mid.x + 80, mid.y + 30, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  const turned = (await editor(page))!;
  expect(turned.view).toBeNull();
  expect(turned.camera.ortho).toBe(false);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(mid.x + 40, mid.y, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  expect((await editor(page))!.camera.target).not.toEqual(turned.camera.target);
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await editor(page))!.camera.scale).toBeGreaterThan(turned.camera.scale * 1.5);
  // Fit brings it all back into view.
  await page.keyboard.press('f');
  expect((await editor(page))!.camera.target).toEqual([0, 0, 0]);

  // Clicking the box selects it, in the list too; clicking beside it doesn't.
  const at = await onPage(page, 0, 0, 0);
  await page.mouse.click(at.x, at.y);
  expect((await editor(page))!.selected).toHaveLength(1);
  await expect(parts.getByRole('button', { name: 'box' })).toHaveAttribute('aria-pressed', 'true');
  const box = (await page.locator('.canvas-host').boundingBox())!;
  await page.mouse.click(box.x + 10, box.y + 10);
  expect((await editor(page))!.selected).toEqual([]);

  // The picture's tools don't answer in the editor: B doesn't pick the brush.
  await page.keyboard.press('b');
  expect(await page.evaluate(() => window.__pigmentoTest!.tool())).toBe('animate');

  // Esc: back to the picture.
  await page.keyboard.press('Escape');
  expect(await editor(page)).toBeNull();
  await expect(page.getByRole('tab', { name: 'Home' })).toBeVisible();
  await expect(page.getByRole('application', { name: /Drawing canvas/ })).toBeVisible();
});

test('double-clicking a model opens its editor, Done goes back, and undo follows the picture', async () => {
  const { page } = h;
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Model…' }).click();
  await page.getByRole('dialog', { name: 'Make a model' }).getByRole('button', { name: 'Make' }).click();
  expect(await page.evaluate(() => window.__pigmentoTest!.tool())).toBe('plane');
  // Off the middle of the picture, where the Plane tool's vanishing point is.
  const p = await page.evaluate(() => window.__pigmentoTest!.docToScreen(600, 450));
  await page.mouse.dblclick(p.x, p.y);
  await expect.poll(() => editor(page)).not.toBeNull();
  await page.locator('.ribbon').getByRole('button', { name: 'Done' }).click();
  expect(await editor(page)).toBeNull();

  // Back in, undo works as in the picture: undoing the model itself leaves the editor.
  await page.mouse.dblclick(p.x, p.y);
  await expect.poll(() => editor(page)).not.toBeNull();
  await page.keyboard.press('Control+z');
  await expect.poll(() => editor(page)).toBeNull();
  expect((await page.evaluate(() => window.__pigmentoTest!.anim())).pieces).toHaveLength(0);
});
