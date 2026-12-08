// 1.7.0: the Colours panel. Custom colours added, chosen, moved and removed by mouse and keyboard;
// palettes made, renamed, copied, switched and deleted; the top rows and the swatch size.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, ready, type AppHandle } from './harness';

let h: AppHandle;

test.afterEach(async () => {
  if (!h) return;
  expect(h.errors).toEqual([]);
  await h.close();
  h = undefined as unknown as AppHandle;
});

function parts(page: Page) {
  const panel = page.locator('.panel-section-colors');
  return {
    panel,
    top: panel.getByRole('group', { name: 'Top rows' }),
    custom: panel.getByRole('group', { name: 'Custom colours' }),
    chooser: panel.getByRole('combobox', { name: 'Palette in use' }),
    plus: panel.getByRole('button', { name: 'Add colour 1' }),
    menuButton: panel.getByRole('button', { name: 'Palette options' }),
  };
}

/** The colours of a group of swatches, in order (#RRGGBB). */
const hexes = (group: Locator) => group.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? '').slice(7, 14)));

test('the Colours panel: custom colours added, chosen, moved and removed by mouse and keyboard', async () => {
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const { panel, top, custom, plus } = parts(page);
  await expect(panel).toBeVisible();
  await expect(top.getByRole('button')).toHaveCount(24);
  await expect(panel.getByText('No colours yet. + adds colour 1.')).toBeVisible();

  // + adds colour 1 at the start; one it has moves there.
  const add = async (hex: string) => {
    await top.getByRole('button', { name: new RegExp(`^Colour ${hex}`) }).click();
    await plus.click();
  };
  await add('#D7263D');
  await add('#FFC914');
  await add('#2BB24C');
  expect(await hexes(custom)).toEqual(['#2BB24C', '#FFC914', '#D7263D']);
  await add('#D7263D');
  expect(await hexes(custom)).toEqual(['#D7263D', '#2BB24C', '#FFC914']);

  // Click for colour 1; right-click for a menu: colour 2, Move to start, Remove.
  await custom.getByRole('button', { name: /^Colour #FFC914/ }).click();
  await expect(page.locator('.color-chip.primary')).toHaveAttribute('aria-label', /ffc914/i);
  await custom.getByRole('button', { name: /^Colour #2BB24C/ }).click({ button: 'right' });
  await page.getByRole('menu', { name: 'Colour #2BB24C' }).getByRole('menuitem', { name: 'Use as colour 2' }).click();
  await expect(page.locator('.color-chip.secondary')).toHaveAttribute('aria-label', /2bb24c/i);
  await custom.getByRole('button', { name: /^Colour #FFC914/ }).click({ button: 'right' });
  await page.getByRole('menu', { name: 'Colour #FFC914' }).getByRole('menuitem', { name: 'Move to start' }).click();
  expect(await hexes(custom)).toEqual(['#FFC914', '#D7263D', '#2BB24C']);

  // Dragged onto another, a colour moves there.
  const first = await custom.getByRole('button').nth(0).boundingBox();
  const last = await custom.getByRole('button').nth(2).boundingBox();
  await page.mouse.move(first!.x + first!.width / 2, first!.y + first!.height / 2);
  await page.mouse.down();
  await page.mouse.move(last!.x + last!.width / 2, last!.y + last!.height / 2, { steps: 8 });
  await page.mouse.up();
  expect(await hexes(custom)).toEqual(['#D7263D', '#2BB24C', '#FFC914']);
  // The drag didn't also pick the colour.
  await expect(page.locator('.color-chip.primary')).toHaveAttribute('aria-label', /ffc914/i);

  // By keyboard: Ctrl+arrow moves it (keeping focus), Enter and Shift+Enter pick it, Delete removes it.
  await custom.getByRole('button', { name: /^Colour #D7263D/ }).focus();
  await page.keyboard.press('Control+ArrowRight');
  expect(await hexes(custom)).toEqual(['#2BB24C', '#D7263D', '#FFC914']);
  await expect(custom.getByRole('button', { name: /^Colour #D7263D/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.color-chip.primary')).toHaveAttribute('aria-label', /d7263d/i);
  await page.keyboard.press('Shift+Enter');
  await expect(page.locator('.color-chip.secondary')).toHaveAttribute('aria-label', /d7263d/i);
  await page.keyboard.press('Delete');
  expect(await hexes(custom)).toEqual(['#2BB24C', '#FFC914']);
  await expect(custom.getByRole('button', { name: /^Colour #FFC914/ })).toBeFocused();
  // The menu key opens the same menu.
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu', { name: 'Colour #FFC914' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Kept in the settings.
  const saved = () => {
    try {
      return (JSON.parse(readFileSync(path.join(h.userData, 'settings.json'), 'utf8')) as { colors: { palettes: { colors: string[] }[] } }).colors.palettes[0].colors;
    } catch {
      return null;
    }
  };
  await expect.poll(saved).toEqual(['#2bb24cff', '#ffc914ff']);
});

test('palettes: new, rename, duplicate, switch and delete; the top rows, the swatch size, and View → Colours', async () => {
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const { panel, top, custom, chooser, plus, menuButton } = parts(page);
  const pick = async (item: string) => {
    await menuButton.click();
    await page.getByRole('menu', { name: 'Palette options' }).getByRole(/swatches$/.test(item) ? 'menuitemcheckbox' : 'menuitem', { name: item }).click();
  };
  await top.getByRole('button', { name: /^Colour #1E88E5/ }).click();
  await plus.click();
  await expect(chooser.locator('option:checked')).toHaveText('My colours (1)');

  // A new palette, named in its dialog, comes into use empty.
  await pick('New palette…');
  const dlg = page.getByRole('dialog', { name: 'New palette' });
  await expect(dlg.getByRole('textbox', { name: 'Name' })).toHaveValue('Palette 2');
  await dlg.getByRole('textbox', { name: 'Name' }).fill('Sea');
  await page.keyboard.press('Enter');
  await expect(chooser.locator('option:checked')).toHaveText('Sea (0)');
  await top.getByRole('button', { name: /^Colour #00A896/ }).click();
  await plus.click();
  await top.getByRole('button', { name: /^Colour #2C3E7A/ }).click();
  await plus.click();
  expect(await hexes(custom)).toEqual(['#2C3E7A', '#00A896']);

  // Switching back shows that palette's colours.
  await chooser.selectOption({ label: 'My colours (1)' });
  expect(await hexes(custom)).toEqual(['#1E88E5']);
  await chooser.selectOption({ label: 'Sea (2)' });

  // Rename and duplicate.
  await pick('Rename palette…');
  await page.getByRole('dialog', { name: 'Rename palette' }).getByRole('textbox', { name: 'Name' }).fill('Deep sea');
  await page.keyboard.press('Enter');
  await expect(chooser.locator('option:checked')).toHaveText('Deep sea (2)');
  await pick('Duplicate palette…');
  await expect(page.getByRole('dialog', { name: 'Duplicate palette' }).getByRole('textbox', { name: 'Name' })).toHaveValue('Deep sea copy');
  await page.keyboard.press('Enter');
  await expect(chooser.locator('option:checked')).toHaveText('Deep sea copy (2)');
  await expect(chooser.locator('option')).toHaveCount(3);

  // Delete asks first, and the palette before it comes into use.
  await pick('Delete palette…');
  const del = page.getByRole('dialog', { name: 'Delete palette' });
  await expect(del).toContainText('Delete “Deep sea copy” and its 2 colours? This can’t be undone.');
  await del.getByRole('button', { name: 'Delete' }).click();
  await expect(chooser.locator('option')).toHaveCount(2);
  await expect(chooser.locator('option:checked')).toHaveText('Deep sea (2)');

  // The palette in the top rows, here and in the ribbon, then Pigmento's back.
  await pick('Use for the top rows');
  expect(await hexes(top)).toEqual(['#2C3E7A', '#00A896']);
  const ribbon = page.getByRole('group', { name: 'Palette', exact: true });
  await expect(ribbon.getByRole('button', { name: /^Colour #D7263D/ })).toHaveCount(0);
  await pick('Use Pigmento’s palette');
  await expect(top.getByRole('button')).toHaveCount(24);

  // Swatch size.
  await pick('Large swatches');
  expect((await custom.getByRole('button').first().boundingBox())!.width).toBeCloseTo(36, 0);
  await pick('Small swatches');
  expect((await custom.getByRole('button').first().boundingBox())!.width).toBeCloseTo(20, 0);

  // View → Colours hides and shows it; it shows in Simple mode too.
  await page.getByRole('tab', { name: 'View' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Colours', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await page.locator('.ribbon').getByRole('button', { name: 'Colours', exact: true }).click();
  await expect(panel).toBeVisible();
  await page.getByRole('button', { name: 'Full', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Simple', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel).toBeVisible();
});
