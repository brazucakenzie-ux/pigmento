import { expect, test, type Locator, type Page } from '@playwright/test';
import { clickDoc, docToScreen, drag, launchApp, pixel, ready, type AppHandle } from './harness';

let h: AppHandle;

test.afterEach(async () => {
  if (!h) return;
  expect(h.errors).toEqual([]);
  await h.close();
  h = undefined as unknown as AppHandle;
});

const bounds = () => h.page.evaluate(() => window.__pigmentoTest!.selection());
const docSize = () => h.page.evaluate(() => window.__pigmentoTest!.doc());
const historyIndex = () => h.page.evaluate(() => window.__pigmentoTest!.history().index);
/** The picture (its canvas or the box holding it) has the keyboard. */
const pictureFocused = (page: Page) => page.evaluate(() => document.activeElement?.closest('.canvas-host') != null);
const pictureMenu = (page: Page) => page.getByRole('menu', { name: 'Picture' });

/** The menu has opened where the pointer (or the selection's middle) is: that point is on its edge or inside it. */
async function expectAt(menu: Locator, p: { x: number; y: number }): Promise<void> {
  // Once it has finished sliding in.
  await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const box = (await menu.boundingBox())!;
  expect(p.x).toBeGreaterThanOrEqual(box.x - 2);
  expect(p.x).toBeLessThanOrEqual(box.x + box.width + 2);
  expect(p.y).toBeGreaterThanOrEqual(box.y - 2);
  expect(p.y).toBeLessThanOrEqual(box.y + box.height + 2);
}

test('right-clicking a selection opens a menu like Paint’s, at the pointer, whose commands act on the selection', async () => {
  h = await launchApp();
  await ready(h.page);
  const { page } = h;
  const size = await docSize();
  const layerId = await page.evaluate(() => window.__pigmentoTest!.layers().activeId);
  await page.evaluate((id) => window.__pigmentoTest!.fillLayer(id, { r: 220, g: 30, b: 30, a: 255 }, { x: 100, y: 100, w: 200, h: 150 }), layerId);
  await page.keyboard.press('s');
  await drag(page, [
    [100, 100],
    [300, 250],
  ]);
  expect(await bounds()).toEqual({ x: 100, y: 100, w: 200, h: 150 });
  const steps = await historyIndex();

  const p = await docToScreen(page, 200, 170);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const menu = pictureMenu(page);
  await expect(menu).toBeVisible();
  await expectAt(menu, p);
  // Paint's commands in Paint's order (Pigmento has no Remove background or Generative erase), with their shortcuts.
  expect(await menu.locator(':scope > .menu-item .mi-label, :scope > .submenu > .menu-item .mi-label').allTextContents()).toEqual([
    'Cut',
    'Copy',
    'Paste',
    'Copy image',
    'Crop',
    'Select all',
    'Invert selection',
    'Deselect',
    'Delete selection',
    'Rotate',
    'Flip',
    'Resize',
    'Invert colours',
  ]);
  await expect(menu.getByRole('menuitem', { name: /^Cut/ })).toContainText('Ctrl + X');
  await expect(menu.getByRole('menuitem', { name: /^Crop/ })).toContainText('Ctrl + Shift + X');
  await expect(menu.getByRole('menuitem', { name: /^Cut/ })).toBeEnabled();
  // Right-clicking neither moved the selection nor lifted it, and made no history step.
  expect(await bounds()).toEqual({ x: 100, y: 100, w: 200, h: 150 });
  expect(await page.evaluate(() => window.__pigmentoTest!.liveKind())).toBeNull();
  expect(await historyIndex()).toBe(steps);

  // Esc closes it, and the picture keeps the keyboard.
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  expect(await pictureFocused(page)).toBe(true);

  // Rotate ▸ Rotate right 90° turns the selection, not the picture.
  await page.mouse.click(p.x, p.y, { button: 'right' });
  await menu.getByRole('menuitem', { name: 'Rotate', exact: true }).hover();
  await page.getByRole('menuitem', { name: /^Rotate right 90°/ }).click();
  await expect(menu).toBeHidden();
  expect(await docSize()).toEqual(size);
  expect(await bounds()).toMatchObject({ w: 150, h: 200 });

  // Right-clicking the lifted selection opens the menu too; Crop keeps just it.
  const q = await docToScreen(page, 200, 175);
  await page.mouse.click(q.x, q.y, { button: 'right' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: /^Crop/ }).click();
  await expect(menu).toBeHidden();
  expect(await docSize()).toEqual({ width: 150, height: 200 });
  expect(await pixel(page, 75, 100)).toMatchObject({ r: 220, g: 30, b: 30, a: 255 });
  await page.keyboard.press('Control+z');
  expect(await docSize()).toEqual(size);
});

test('with a selection tool it opens anywhere, greying what needs a selection; other tools keep right-click painting; the menu key and Shift+F10 open it', async () => {
  h = await launchApp();
  await ready(h.page);
  const { page } = h;
  const size = await docSize();
  const menu = pictureMenu(page);

  // No selection yet: Paste and Select all work, Cut and Crop wait for one.
  await page.keyboard.press('s');
  await clickDoc(page, 400, 300, 'right');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /^Cut/ })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: /^Crop/ })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: /^Paste/ })).toBeEnabled();
  await menu.getByRole('menuitem', { name: /^Select all/ }).click();
  await expect(menu).toBeHidden();
  expect(await bounds()).toEqual({ x: 0, y: 0, w: size.width, h: size.height });

  // The magic wand opens it as well.
  await page.keyboard.press('w');
  await clickDoc(page, 50, 50, 'right');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  // The brush keeps right-click for the second colour: a stroke, no menu. (Picking it drops the
  // selection, as before.)
  await page.keyboard.press('b');
  expect(await bounds()).toBeNull();
  const steps = await historyIndex();
  await drag(
    page,
    [
      [200, 200],
      [300, 220],
    ],
    'right',
  );
  await expect(menu).toBeHidden();
  expect(await historyIndex()).toBe(steps + 1);

  // From the keyboard, with any tool, its first command that can be used focused.
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /^Paste/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  expect(await pictureFocused(page)).toBe(true);
  // With a selection (Ctrl+A picks the selection tool, as in Paint), at the selection's middle.
  await page.keyboard.press('Control+a');
  await page.keyboard.press('ContextMenu');
  await expect(menu).toBeVisible();
  await expectAt(menu, await docToScreen(page, size.width / 2, size.height / 2));
  await expect(menu.getByRole('menuitem', { name: /^Cut/ })).toBeFocused();
  // Arrow keys and Enter pick a command: Deselect is the eighth.
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: /^Deselect/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  expect(await bounds()).toBeNull();
  expect(await pictureFocused(page)).toBe(true);
});
