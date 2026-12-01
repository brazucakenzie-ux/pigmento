// 3D models (Milestone 9): a model made from the library becomes a piece in the picture.
import { expect, test } from '@playwright/test';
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

test('Model… makes a 3D shape a piece: in the timeline, keyed like any piece, and one undo step', async () => {
  const { page } = h;
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Model…' }).click();
  const dlg = page.getByRole('dialog', { name: 'Make a model' });
  await dlg.getByRole('combobox', { name: 'Shape' }).selectOption({ label: 'Cone' });
  await dlg.getByRole('textbox', { name: 'Sides' }).fill('8');
  await dlg.getByRole('textbox', { name: 'Height' }).fill('300');
  await dlg.getByRole('textbox', { name: 'Height' }).press('Tab');
  await dlg.getByRole('button', { name: 'Make' }).click();
  await expect(dlg).toBeHidden();

  const anim = await page.evaluate(() => window.__pigmentoTest!.anim());
  expect(anim.pieces).toHaveLength(1);
  const piece = anim.pieces[0];
  expect(piece).toMatchObject({ name: 'Model 1', model: true, kind: 'piece' });
  expect(anim.selectedId).toBe(piece.id);
  // Straight on to the Perspective plane tool, with the timeline showing its row.
  expect(await page.evaluate(() => window.__pigmentoTest!.tool())).toBe('plane');
  await expect(page.getByRole('region', { name: 'Timeline' })).toContainText('Model 1');
  // Its sheet is the cone's front view: 200 wide (the default) by 300 high, in the middle of the picture.
  expect(piece.keys).toEqual([{ frame: 0, easing: 'linear' }]);
  expect(anim.current).toMatchObject({ x: 640, y: 400 });

  // Keyed like any piece.
  await page.evaluate((id) => window.__pigmentoTest!.setPieceKey(id, 12, { x: 900 }), piece.id);
  expect((await page.evaluate(() => window.__pigmentoTest!.anim())).pieces[0].keys.map((k) => k.frame)).toEqual([0, 12]);

  // Made in one undo step.
  const steps = await page.locator('.history-list button').allTextContents();
  expect(steps).toContain('Add model');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect((await page.evaluate(() => window.__pigmentoTest!.anim())).pieces).toHaveLength(0);
});

test('a model can’t be painted on or drawn frame by frame, and says why', async () => {
  const { page } = h;
  const id = await page.evaluate(() => window.__pigmentoTest!.addModel('box'));
  expect(id).toBeTruthy();
  await page.getByRole('tab', { name: 'Animate' }).click();
  const ribbon = page.locator('.ribbon');
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('b');
  await page.getByRole('checkbox', { name: 'Paint on piece' }).check();
  const p = await page.evaluate(() => window.__pigmentoTest!.docToScreen(640, 400));
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.toast', { hasText: 'A 3D model has no pixels to paint on.' })).toBeVisible();
  await page.getByRole('tab', { name: 'Animate' }).click();
  await ribbon.getByRole('button', { name: 'New drawing' }).click();
  await expect(page.locator('.toast', { hasText: 'A 3D model can’t be drawn frame by frame.' })).toBeVisible();
});

test('Edit model… changes its shape, sizes and ink in one undo step, its place and moves kept', async () => {
  const { page } = h;
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Model…' }).click();
  const make = page.getByRole('dialog', { name: 'Make a model' });
  await expect(make.getByRole('img', { name: 'Preview of the model, turning' })).toBeVisible();
  await make.getByRole('button', { name: 'Make' }).click();
  await expect(make).toBeHidden();
  const id = (await page.evaluate(() => window.__pigmentoTest!.anim())).pieces[0].id;
  await page.evaluate((id) => window.__pigmentoTest!.setPieceKey(id, 12, { x: 900 }), id);
  const before = (await page.evaluate((id) => window.__pigmentoTest!.modelInfo(id), id))!;
  expect(before).toMatchObject({ shape: 'box', look: { outline: false } });

  await page.getByRole('button', { name: 'Edit model…' }).click();
  const dlg = page.getByRole('dialog', { name: 'Edit model' });
  await expect(dlg.getByRole('combobox', { name: 'Shape' })).toHaveValue('box');
  await expect(dlg.getByRole('textbox', { name: 'Width' })).toHaveValue(String(before.params!.width));
  await dlg.getByRole('combobox', { name: 'Shape' }).selectOption({ label: 'Cylinder' });
  await dlg.getByRole('textbox', { name: 'Height' }).fill('300');
  await dlg.getByRole('textbox', { name: 'Height' }).press('Tab');
  await dlg.getByRole('checkbox', { name: 'Ink outline' }).check();
  await dlg.getByRole('textbox', { name: 'Ink width' }).fill('5');
  await dlg.getByRole('textbox', { name: 'Ink width' }).press('Tab');
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();

  const after = (await page.evaluate((id) => window.__pigmentoTest!.modelInfo(id), id))!;
  expect(after).toMatchObject({ shape: 'cylinder', params: { height: 300 }, look: { outline: true, outlineWidth: 5 }, origin: before.origin });
  expect(after.sheet.h).toBe(300);
  const anim = await page.evaluate(() => window.__pigmentoTest!.anim());
  expect(anim.pieces[0].keys.map((k) => k.frame)).toEqual([0, 12]);
  expect(await page.locator('.history-list button').allTextContents()).toContain('Change model');

  // One undo step back to the box.
  await page.keyboard.press('Control+z');
  expect(await page.evaluate((id) => window.__pigmentoTest!.modelInfo(id), id)).toEqual(before);
  // Opened and closed with nothing changed: no step.
  const steps = (await page.locator('.history-list button').allTextContents()).length;
  await page.getByRole('button', { name: 'Edit model…' }).click();
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(dlg).toBeHidden();
  expect((await page.locator('.history-list button').allTextContents()).length).toBe(steps);
});

test('the screen (GPU) and flat saves (CPU) draw models alike, ink and all', async () => {
  const { page } = h;
  const box = await page.evaluate(() => window.__pigmentoTest!.addModel('box', { width: 220, height: 160, depth: 140 }, true));
  await page.evaluate((id) => window.__pigmentoTest!.setPieceKey(id!, 0, { x: 480, y: 400 }), box);
  const cone = await page.evaluate(() => window.__pigmentoTest!.addModel('cone', { sides: 8, height: 260 }));
  await page.evaluate((id) => window.__pigmentoTest!.setPieceKey(id!, 0, { x: 820, y: 400 }), cone);
  const points: { x: number; y: number }[] = [];
  for (let y = 240; y <= 560; y += 6) for (let x = 330; x <= 960; x += 6) points.push({ x, y });
  const { gpu, cpu } = await page.evaluate(async (pts) => {
    const t = window.__pigmentoTest!;
    return { gpu: await t.screenPixels(pts), cpu: pts.map((p) => t.pixel(p.x, p.y)) };
  }, points);
  const differ = points.filter((_, i) => Math.max(Math.abs(gpu[i].r - cpu[i].r), Math.abs(gpu[i].g - cpu[i].g), Math.abs(gpu[i].b - cpu[i].b)) > 8).length;
  const model = cpu.filter((c) => c.g < 200).length;
  const ink = cpu.filter((c) => c.r < 60 && c.g < 60 && c.b < 60).length;
  // Plenty of model and some ink, and they agree but for the GPU's smoothed edges.
  expect(model).toBeGreaterThan(points.length * 0.15);
  expect(ink).toBeGreaterThan(20);
  expect(differ).toBeLessThan(points.length * 0.03);
});
