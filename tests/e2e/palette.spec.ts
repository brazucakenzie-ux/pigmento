import { expect, test } from '@playwright/test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { drag, launchApp, ready, tempFile, type AppHandle } from './harness';

let h: AppHandle;

test.afterEach(async () => {
  if (!h) return;
  expect(h.errors).toEqual([]);
  await h.close();
  h = undefined as unknown as AppHandle;
});

async function stubOpen(file: string): Promise<void> {
  await h.app.evaluate(({ dialog }, fp) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [fp] })) as typeof dialog.showOpenDialog;
  }, file);
}

async function stubSave(file: string): Promise<void> {
  await h.app.evaluate(({ dialog }, fp) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: fp })) as typeof dialog.showSaveDialog;
  }, file);
}

test('imports a palette as a palette of custom colours, exports it, and puts it in the top rows', async () => {
  h = await launchApp();
  const { page } = h;
  await ready(page);
  // A GIMP palette with 30 colours: a palette of custom colours of its own, in use.
  const rows = Array.from({ length: 30 }, (_, i) => `${i * 8} ${51} ${102}\tC${i}`).join('\n');
  const gpl = tempFile('sea.gpl');
  writeFileSync(gpl, `GIMP Palette\nName: Sea\nColumns: 6\n${rows}\n`);
  await stubOpen(gpl);
  await page.getByRole('button', { name: 'Edit colours' }).click();
  const dlg = page.getByRole('dialog', { name: 'Edit colours' });
  await dlg.getByRole('button', { name: 'Import palette…' }).click();
  await expect(page.locator('.toast', { hasText: 'Added the colours from sea.gpl (30) as a palette of their own.' })).toBeVisible();
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  // The ribbon's custom row shows its first 11; all 30 are one click away. Pigmento's colours stay on top.
  const row = page.locator('.palette-custom');
  await expect(row.getByRole('group', { name: 'Custom colours' }).getByRole('button')).toHaveCount(11);
  await expect(row.getByRole('button', { name: /^Colour #003366/ })).toBeVisible();
  const palette = page.getByRole('group', { name: 'Palette', exact: true });
  await expect(palette.getByRole('button', { name: /Colour #D7263D/ })).toBeVisible();
  await page.getByRole('button', { name: 'All 30 custom colours' }).click();
  const all = page.getByRole('dialog', { name: 'Custom colours' });
  await expect(all.getByRole('combobox', { name: 'Palette in use' }).locator('option:checked')).toHaveText('Sea (30)');
  // The 30th colour (29 × 8 = 232 = e8) is in the popover.
  await all.getByRole('button', { name: /^Colour #E83366/ }).click();
  await expect(page.locator('.color-chip.primary')).toHaveAttribute('aria-label', /e83366/i);

  // Exported as a Pigmento palette, with its name…
  const out = tempFile('mine.json');
  await stubSave(out);
  await page.getByRole('button', { name: 'Edit colours' }).click();
  await dlg.getByRole('button', { name: 'Export palette…' }).click();
  await expect.poll(() => existsSync(out)).toBe(true);
  const json = JSON.parse(readFileSync(out, 'utf8')) as { format: string; name: string; colors: string[] };
  expect(json.format).toBe('pigmento-palette');
  expect(json.name).toBe('Sea');
  expect(json.colors).toHaveLength(30);
  expect(json.colors[1]).toBe('#083366');
  await dlg.getByRole('button', { name: 'Cancel' }).click();

  // …put in the top rows from its menu (a bigger palette shows the rest one click away)…
  if (!(await all.isVisible())) await page.getByRole('button', { name: 'All 30 custom colours' }).click();
  await all.getByRole('button', { name: 'Palette options' }).click();
  await page.getByRole('menu', { name: 'Palette options' }).getByRole('menuitem', { name: 'Use for the top rows' }).click();
  await page.keyboard.press('Escape');
  await expect(palette.getByRole('button', { name: /Colour #003366/ })).toBeVisible();
  await expect(palette.getByRole('button', { name: /Colour #D7263D/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'All 30 palette colours' })).toBeVisible();

  // …and back to Pigmento's colours.
  await page.getByRole('button', { name: 'Edit colours' }).click();
  await dlg.getByRole('button', { name: 'Use Pigmento’s palette' }).click();
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(palette.getByRole('button', { name: /Colour #D7263D/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /palette colours$/ })).toHaveCount(0);

  // A file that isn't a palette is refused.
  const bad = tempFile('bad.ase');
  writeFileSync(bad, 'nope');
  await stubOpen(bad);
  await page.getByRole('button', { name: 'Edit colours' }).click();
  await dlg.getByRole('button', { name: 'Import palette…' }).click();
  await expect(page.locator('.toast', { hasText: 'couldn’t read bad.ase as a palette' })).toBeVisible();
});

test('the ribbon’s custom row: empty slots add colour 1, Edit colours adds to the palette in use, the right-click menu, and all of them in a popover', async () => {
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const palette = page.getByRole('group', { name: 'Palette', exact: true });
  const row = page.locator('.palette-custom');
  const custom = row.getByRole('group', { name: 'Custom colours' });
  const hexes = () => custom.getByRole('button').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? '').slice(7, 14)));
  // Empty: eleven slots that add colour 1, and the button for all of them.
  await expect(row.getByRole('button', { name: 'Add colour 1' })).toHaveCount(11);
  await palette.getByRole('button', { name: /^Colour #D7263D/ }).click();
  await row.getByRole('button', { name: 'Add colour 1' }).first().click();
  expect(await hexes()).toEqual(['#D7263D']);
  await expect(row.getByRole('button', { name: 'Add colour 1' })).toHaveCount(10);

  // Edit colours' Add to custom colours adds to the palette in use, which it shows.
  await page.getByRole('button', { name: 'Edit colours' }).click();
  const dlg = page.getByRole('dialog', { name: 'Edit colours' });
  await dlg.getByRole('textbox', { name: 'Hex' }).fill('123456');
  await dlg.getByRole('textbox', { name: 'Hex' }).press('Tab');
  await dlg.getByRole('button', { name: 'Add to custom colours' }).click();
  await expect(dlg.getByRole('button', { name: /^Colour #123456/ })).toBeVisible();
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  expect(await hexes()).toEqual(['#123456', '#D7263D']);

  // Right-click: the menu, here as in the panel.
  await custom.getByRole('button', { name: /^Colour #D7263D/ }).click({ button: 'right' });
  await page.getByRole('menu', { name: 'Colour #D7263D' }).getByRole('menuitem', { name: 'Remove' }).click();
  expect(await hexes()).toEqual(['#123456']);

  // Past eleven, the rest are in the popover, which has its own +.
  for (const hex of ['#000000', '#3D3D46', '#7A7A86', '#B9B9C4', '#FFFFFF', '#7A4A2B', '#FF6B35', '#FFC914', '#2BB24C', '#1E88E5', '#4B4BE0']) {
    await palette.getByRole('button', { name: new RegExp(`^Colour ${hex}`) }).click();
    await row.locator('.swatch.empty').first().or(page.locator('.panel-section-colors').getByRole('button', { name: 'Add colour 1' })).first().click();
  }
  await expect(custom.getByRole('button')).toHaveCount(11);
  // (Colour 1 picked first: clicking outside the popover closes it.)
  await palette.getByRole('button', { name: /^Colour #5E2B97/ }).click();
  await page.getByRole('button', { name: 'All 12 custom colours' }).click();
  const all = page.getByRole('dialog', { name: 'Custom colours' });
  await expect(all.getByRole('group', { name: 'Custom colours' }).getByRole('button')).toHaveCount(12);
  await all.getByRole('button', { name: 'Add colour 1' }).click();
  await expect(all.getByRole('group', { name: 'Custom colours' }).getByRole('button')).toHaveCount(13);
});

test('exports the image as SVG with shapes as paths and pixels as PNG', async () => {
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await page.keyboard.press('p');
  await drag(page, [
    [50, 50],
    [150, 80],
  ]);
  await page.keyboard.press('r');
  await page.getByRole('radio', { name: 'Shape layer (stays editable)' }).click();
  await drag(page, [
    [200, 100],
    [400, 300],
  ]);
  await page.keyboard.press('Enter');
  const file = tempFile('drawing.svg');
  await stubSave(file);
  await page.locator('.file-tab').click();
  await page.getByRole('menuitem', { name: 'Export as SVG…' }).click();
  await expect.poll(() => existsSync(file)).toBe(true);
  const svg = readFileSync(file, 'utf8');
  expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800"');
  expect(svg).toMatch(/<image data-name="Layer 1" x="\d+" y="\d+" width="\d+" height="\d+" href="data:image\/png;base64,iVBOR/);
  expect(svg).toMatch(/<g data-name="Shapes 1"><path d="M[^"]+" fill="none" stroke="#000000" stroke-width="3"/);
  await expect(page.locator('.toast', { hasText: 'Saved drawing.svg.' })).toBeVisible();
});
