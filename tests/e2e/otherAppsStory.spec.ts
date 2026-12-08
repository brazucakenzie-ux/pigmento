// Stop 9E's whole story: a house made in Blender imports with its parts and colours; a plane built
// and painted in Pigmento's model editor exports as .glb that the Khronos glTF Validator passes (and
// as .obj); and an AI assistant, through an MCP client, builds a simple spaceship and checks it.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import validator from 'gltf-validator';
import { connectStdio, decode, firstText, imageOf, type Pixel } from './assistantClient';
import { launchApp, ready, tempFile, type AppHandle } from './harness';

let h: AppHandle;
const clients: Client[] = [];

test.beforeEach(async () => {
  h = await launchApp();
  await ready(h.page);
});

test.afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close().catch(() => undefined)));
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

test('a Blender house comes in, a Pigmento plane goes out (valid glTF, and OBJ), and an assistant builds a spaceship', async () => {
  const { page } = h;
  const pieces = () => page.evaluate(() => window.__pigmentoTest!.anim().pieces);

  // 1. The house made in Blender: its parts (the chimney on the roof) and their colours.
  await stub(page, path.join(FIXTURES, 'house.glb'), null);
  await fileMenu(page, 'Import 3D model…');
  await expect(page.locator('.toast', { hasText: 'Imported house.glb as a model (4 parts).' })).toBeVisible();
  const house = (await pieces())[0];
  const houseParts = (await page.evaluate((id) => window.__pigmentoTest!.modelParts(id), house.id))!;
  expect(houseParts.map((p) => [p.name, p.parent])).toEqual([['Body', null], ['Roof', null], ['Chimney', 'Roof'], ['Sign', null]]);
  expect(houseParts.map((p) => p.color)).toEqual([
    { r: 203, g: 63, b: 56, a: 255 },
    { r: 63, g: 97, b: 188, a: 255 },
    { r: 137, g: 137, b: 137, a: 255 },
    { r: 255, g: 255, b: 255, a: 255 },
  ]);

  // 2. A plane, built and painted in the model editor: a body spun from the side, a wing from above (mirrored), a stripe.
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #D7263D/ }).click();
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Model…' }).click();
  const make = page.getByRole('dialog', { name: 'Make a model' });
  await make.getByRole('button', { name: 'Use colour 1' }).click();
  await make.getByRole('button', { name: 'Make' }).click();
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #FFFFFF/ }).click();
  await page.locator('.optionsbar').getByRole('button', { name: 'Edit model' }).click();
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  const host = (await page.locator('.canvas-host').boundingBox())!;
  const at = async (P: [number, number, number]) => {
    const p = (await page.evaluate(([a, b, c]) => window.__pigmentoTest!.editorPoint(a, b, c), P))!;
    return { x: host.x + p.x, y: host.y + p.y };
  };
  const key = async (k: string) => {
    await page.locator('.canvas-host').focus();
    await page.keyboard.press(k);
  };
  await page.mouse.move(host.x + host.width / 2, host.y + host.height / 2);
  await page.mouse.wheel(0, 500);
  await key('3');
  await ribbon.getByRole('button', { name: 'Spin' }).click();
  await bar.getByRole('combobox', { name: 'Axis' }).selectOption('horizontal');
  for (const [z, y] of [[-140, 0], [-120, -20], [-40, -30], [80, -20], [140, 0]]) {
    const p = await at([0, y, z]);
    await page.mouse.click(p.x, p.y);
  }
  await key('Enter');
  await key('7');
  await ribbon.getByRole('button', { name: 'Extrude' }).click();
  for (const [x, z] of [[20, -40], [170, -15], [170, 5], [20, 20]]) {
    const p = await at([x, 0, z]);
    await page.mouse.click(p.x, p.y);
  }
  await key('Enter');
  await ribbon.getByRole('button', { name: 'Mirror', exact: true }).click();
  const parts = page.getByRole('list', { name: 'Parts' });
  await parts.getByRole('button', { name: 'Box', exact: true }).click();
  await key('Delete');
  await key('3');
  await key('p');
  const size = bar.getByRole('textbox', { name: 'Size' });
  await size.fill('10');
  await size.press('Enter');
  const a = await at([30, 10, -100]);
  const b = await at([30, 10, 60]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
  expect(await page.locator('.history-list button').allTextContents()).toContain('Paint');

  // Exported as .glb from the editor: the Khronos validator finds nothing wrong; and as .obj.
  const glb = tempFile('plane.glb');
  await stub(page, null, glb);
  await fileMenu(page, 'Export model…');
  await expect(page.locator('.toast', { hasText: 'Exported the model as plane.glb.' })).toBeVisible();
  const report = await validator.validateBytes(new Uint8Array(readFileSync(glb)));
  expect(report.issues.messages.filter((m) => m.severity <= 1)).toEqual([]);
  expect(report.info.totalTriangleCount).toBeGreaterThan(50);
  const obj = tempFile('plane.obj');
  await stub(page, null, obj);
  await fileMenu(page, 'Export model…');
  await expect(page.locator('.toast', { hasText: 'Exported the model as plane.obj.' })).toBeVisible();
  for (const f of ['plane.mtl', 'plane-1.png']) expect(existsSync(path.join(path.dirname(obj), f))).toBe(true);
  await key('Escape');
  await key('Escape');

  // 3. An assistant builds a simple spaceship and looks at it.
  const client = await connectStdio(h, clients);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { ok: !r.isError, text: firstText(r), data: r.structuredContent as Record<string, unknown> | undefined, raw: r };
  };
  const made = await call('make_model', { shape: 'box', params: { width: 80, height: 30, depth: 140 }, color: '#7a7a86', name: 'Spaceship', x: 900, y: 200 });
  const ship = made.data!.model as string;
  const built = await call('edit_model', {
    model: ship,
    changes: [
      { do: 'faces', part: 'Spaceship', faces: 'front', op: 'bevel', amount: 8 },
      { do: 'faces', part: 'Spaceship', faces: 'back', op: 'inset', amount: 6 },
      { do: 'faces', part: 'Spaceship', faces: 'back', op: 'extrude', amount: 16 },
      { do: 'add_part', shape: 'wedge', name: 'Wing', params: { width: 90, height: 8, depth: 70 }, position: [80, 4, 20], mirror: true, color: '#1e88e5' },
      { do: 'fill', part: 'Spaceship', faces: 'top', color: '#101018' },
      { do: 'look', ink: true, inkColor: '#181622', inkWidth: 2 },
    ],
  });
  expect(built.ok, built.text).toBe(true);
  const shipParts = built.data!.parts as { name: string; mirror: boolean; faces: number }[];
  expect(shipParts.map((p) => [p.name, p.mirror])).toEqual([['Spaceship', false], ['Wing', true]]);
  expect(shipParts[0].faces).toBeGreaterThan(6);
  // From above: the dark cockpit in the middle, blue wings either side.
  const seen = await call('get_picture_image', { model: ship, view: 'top', maxSize: 512 });
  const [mid, left, right] = (await decode(h, imageOf(seen.raw)!.data!, [{ x: 256, y: 256 }, { x: 110, y: 250 }, { x: 402, y: 250 }])).pixels;
  const darkish = (p: Pixel) => p.a > 200 && Math.max(p.r, p.g, p.b) < 70;
  const blue = (p: Pixel) => p.a > 200 && p.b > p.r + 60;
  expect(darkish(mid)).toBe(true);
  expect([blue(left), blue(right)]).toEqual([true, true]);
  // In the picture, with the house and the plane: three models.
  const info = (await call('get_picture_info')).data as { animation: { pieces: { kind: string; name: string }[] } };
  expect(info.animation.pieces.filter((p) => p.kind === 'model').map((p) => p.name)).toEqual(['house', 'Model 2', 'Spaceship']);
});
