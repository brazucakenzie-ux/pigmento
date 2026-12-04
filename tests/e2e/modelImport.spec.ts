// Importing 3D models from other apps (Milestone 9, Stop 9E): a house made in Blender, as .glb,
// as .gltf with its .bin and picture beside it, and as .obj with its .mtl, through File > Import
// 3D model…; and models Pigmento can't take, refused saying why.
import { expect, test, type Page } from '@playwright/test';
import { copyFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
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

/** File > Import 3D model…, the Open dialog answering with `file`. */
async function importModel(page: Page, file: string): Promise<void> {
  await h.app.evaluate(({ dialog }, fp) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [fp] })) as typeof dialog.showOpenDialog;
  }, file);
  await page.locator('.file-tab').click();
  await page.getByRole('menuitem', { name: 'Import 3D model…' }).click();
}

const pieces = (page: Page) => page.evaluate(() => window.__pigmentoTest!.anim().pieces);
const parts = (page: Page, id: string) => page.evaluate((pid) => window.__pigmentoTest!.modelParts(pid), id);

test('a house made in Blender imports as a model: its parts, which sits on which, polygons, colours and its picture', async () => {
  const { page } = h;
  await importModel(page, path.join(FIXTURES, 'house.glb'));
  await expect(page.locator('.toast', { hasText: 'Imported house.glb as a model (4 parts).' })).toBeVisible();
  const [p] = await pieces(page);
  expect(p.name).toBe('house');
  const list = (await parts(page, p.id))!;
  expect(list.map((q) => [q.name, q.parent])).toEqual([['Body', null], ['Roof', null], ['Chimney', 'Roof'], ['Sign', null]]);
  const byName = Object.fromEntries(list.map((q) => [q.name, q]));
  // Blender's triangles merged back: the body six squares, the roof four triangles on a square.
  expect(byName.Body.sides).toEqual({ 4: 6 });
  expect(byName.Roof.sides).toEqual({ 3: 4, 4: 1 });
  expect(byName.Body.color).toEqual({ r: 203, g: 63, b: 56, a: 255 });
  // The sign's 128 px picture is its paint, on a 256 px texture, all of it covered.
  expect(byName.Sign.texture).toBe(256);
  expect(byName.Sign.painted).toBe(256 * 256);
  expect(byName.Body.texture).toBeNull();
  // In the picture: one step to take back.
  const hist = await page.locator('.history-list button').allTextContents();
  expect(hist[hist.length - 1]).toBe('Add model');
  const c = await page.evaluate(() => {
    const cv = window.__pigmentoTest!.exportFrameCanvas(0);
    const d = cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data;
    let red = 0;
    let blue = 0;
    for (let i = 0; i < d.length; i += 16) {
      if (d[i] > 100 && d[i] > d[i + 2] + 60) red++;
      if (d[i + 2] > 100 && d[i + 2] > d[i] + 60) blue++;
    }
    return { red, blue };
  });
  expect(c.red).toBeGreaterThan(500);
  expect(c.blue).toBeGreaterThan(200);
  await page.keyboard.press('Control+z');
  expect(await pieces(page)).toHaveLength(0);
});

test('the same house as .gltf with its files beside it, and as .obj with its .mtl, comes in the same', async () => {
  const { page } = h;
  await importModel(page, path.join(FIXTURES, 'house.glb'));
  await importModel(page, path.join(FIXTURES, 'house-separate.gltf'));
  await importModel(page, path.join(FIXTURES, 'house.obj'));
  await expect(page.locator('.toast', { hasText: 'Imported house.obj as a model (4 parts).' })).toBeVisible();
  const all = await pieces(page);
  expect(all.map((p) => p.name)).toEqual(['house', 'house-separate', 'house']);
  const [glb, gltf, obj] = await Promise.all(all.map((p) => parts(page, p.id)));
  const shape = (l: typeof glb) => l!.map((q) => ({ name: q.name, faces: q.faces, sides: q.sides, color: q.color, texture: q.texture }));
  expect(shape(gltf)).toEqual(shape(glb));
  // OBJ has no parts on parts, and lists them in its own order.
  const sorted = (l: ReturnType<typeof shape>) => [...l].sort((a, b) => a.name.localeCompare(b.name));
  expect(sorted(shape(obj))).toEqual(sorted(shape(glb)));
});

test('models Pigmento can’t take are refused, saying why; a missing picture leaves its part its colour', async () => {
  const { page } = h;
  // A .gltf without its .bin.
  const lone = tempFile('lone.gltf');
  copyFileSync(path.join(FIXTURES, 'house-separate.gltf'), lone);
  await importModel(page, lone);
  await expect(page.locator('.toast', { hasText: 'lone.gltf needs house-separate.bin, which isn’t in its folder.' })).toBeVisible();
  // Too many triangles: a grid of 160 × 160 squares.
  const lines: string[] = [];
  for (let y = 0; y <= 160; y++) for (let x = 0; x <= 160; x++) lines.push(`v ${x / 100} ${y / 100} 0`);
  for (let y = 0; y < 160; y++)
    for (let x = 0; x < 160; x++) {
      const a = y * 161 + x + 1;
      lines.push(`f ${a} ${a + 1} ${a + 162} ${a + 161}`);
    }
  const big = tempFile('big.obj');
  writeFileSync(big, lines.join('\n'));
  await importModel(page, big);
  await expect(page.locator('.toast', { hasText: 'big.obj has 51200 triangles, and a model can have 50000.' })).toBeVisible();
  // An .obj whose picture is missing: imported, its sign keeping its own colour, and said so.
  const dir = path.dirname(tempFile('x'));
  for (const f of ['house.obj', 'house.mtl']) copyFileSync(path.join(FIXTURES, f), path.join(dir, f));
  await importModel(page, path.join(dir, 'house.obj'));
  await expect(page.locator('.toast', { hasText: 'Some of house.obj’s pictures couldn’t be read' })).toBeVisible();
  const [p] = await pieces(page);
  const sign = (await parts(page, p.id))!.find((q) => q.name === 'Sign')!;
  expect(sign.texture).toBeNull();
});
