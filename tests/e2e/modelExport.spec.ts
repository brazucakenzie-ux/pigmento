// Exporting 3D models (Milestone 9, Stop 9E): a model piece written as .glb (checked by the
// Khronos glTF Validator) and as .obj with its .mtl and picture, each importing back the same.
import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import validator from 'gltf-validator';
import { launchApp, ready, tempFile, type AppHandle } from './harness';

let h: AppHandle;

test.beforeEach(async () => {
  h = await launchApp();
  await ready(h.page);
});

test.afterEach(async () => {
  expect(h.errors).toEqual([]);
  await h.close();
});

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'models');

async function stub(page: Page, open: string | null, save: string | null): Promise<void> {
  await h.app.evaluate(
    ({ dialog }, [o, s]) => {
      if (o) dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [o] })) as typeof dialog.showOpenDialog;
      if (s) dialog.showSaveDialog = (async () => ({ canceled: false, filePath: s })) as typeof dialog.showSaveDialog;
    },
    [open, save] as const,
  );
}

async function fileMenu(page: Page, item: string): Promise<void> {
  await page.locator('.file-tab').click();
  await page.getByRole('menuitem', { name: item }).click();
}

const pieces = (page: Page) => page.evaluate(() => window.__pigmentoTest!.anim().pieces);
const summary = async (page: Page, id: string) =>
  (await page.evaluate((pid) => window.__pigmentoTest!.modelParts(pid), id))!.map((q) => ({ name: q.name, parent: q.parent, faces: q.faces, sides: q.sides, color: q.color, texture: q.texture }));

test('Export model… writes a model as .glb that passes the Khronos validator and imports back the same', async () => {
  const { page } = h;
  // Nothing to export yet.
  await page.locator('.file-tab').click();
  await expect(page.getByRole('menuitem', { name: 'Export model…' })).toBeDisabled();
  await page.keyboard.press('Escape');

  await stub(page, path.join(FIXTURES, 'house.glb'), null);
  await fileMenu(page, 'Import 3D model…');
  await expect.poll(async () => (await pieces(page)).length).toBe(1);
  const out = tempFile('house-out.glb');
  await stub(page, null, out);
  await fileMenu(page, 'Export model…');
  await expect(page.locator('.toast', { hasText: 'Exported the model as house-out.glb.' })).toBeVisible();
  expect(existsSync(out)).toBe(true);
  const report = await validator.validateBytes(new Uint8Array(readFileSync(out)));
  expect(report.issues.messages.filter((m) => m.severity <= 1)).toEqual([]);

  // In again: the same parts, colours, faces and paint.
  await stub(page, out, null);
  await fileMenu(page, 'Import 3D model…');
  await expect.poll(async () => (await pieces(page)).length).toBe(2);
  const [a, b] = await pieces(page);
  expect(b.name).toBe('house-out');
  expect(await summary(page, b.id)).toEqual(await summary(page, a.id));
});

test('…or as .obj with its .mtl and picture beside it, which import back with the same parts and colours', async () => {
  const { page } = h;
  await stub(page, path.join(FIXTURES, 'house.glb'), null);
  await fileMenu(page, 'Import 3D model…');
  await expect.poll(async () => (await pieces(page)).length).toBe(1);
  const out = tempFile('house-out.obj');
  await stub(page, null, out);
  await fileMenu(page, 'Export model…');
  await expect(page.locator('.toast', { hasText: 'Exported the model as house-out.obj.' })).toBeVisible();
  const dir = path.dirname(out);
  expect(existsSync(path.join(dir, 'house-out.mtl'))).toBe(true);
  expect(existsSync(path.join(dir, 'house-out-4.png'))).toBe(true);
  await stub(page, out, null);
  await fileMenu(page, 'Import 3D model…');
  await expect.poll(async () => (await pieces(page)).length).toBe(2);
  const [a, b] = await pieces(page);
  const before = await summary(page, a.id);
  const after = await summary(page, b.id);
  // OBJ has no parts on parts; the sign's picture comes back with its colour in it (white under it).
  expect(after.map((q) => [q.name, q.faces, q.sides])).toEqual(before.map((q) => [q.name, q.faces, q.sides]));
  for (let i = 0; i < 3; i++) for (const k of ['r', 'g', 'b'] as const) expect(Math.abs(after[i].color[k] - before[i].color[k])).toBeLessThanOrEqual(1);
  expect(after[3].texture).toBe(before[3].texture);
});
