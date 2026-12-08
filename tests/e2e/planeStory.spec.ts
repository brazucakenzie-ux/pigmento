// Stop 9B's whole story: a low-poly plane built in the model editor from parts (its body spun from
// a half-outline, its wings and tail extruded and mirrored, a propeller from the library spinning),
// flown along a pen path, saved and opened again, and exported as a GIF checked frame by frame.
import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { clickDoc, drag, launchApp, ready, tempFile, type AppHandle } from './harness';

let h: AppHandle;

test.beforeEach(async () => {
  h = await launchApp();
  await ready(h.page);
});

test.afterEach(async () => {
  expect(h.errors).toEqual([]);
  await h.close();
});

const FRAMES = 24;

/** The plane's (red) pixels in each frame, every other pixel: how many, and their middle. */
async function frameStats(page: Page, gif: string | null): Promise<{ app: { n: number; x: number; y: number }[]; gif: { n: number; x: number; y: number }[] | null }> {
  return page.evaluate(
    async ([b64, frames]) => {
      const t = window.__pigmentoTest!;
      const statOf = (d: Uint8ClampedArray, w: number, hh: number) => {
        const s = { n: 0, x: 0, y: 0 };
        for (let y = 0; y < hh; y += 2)
          for (let x = 0; x < w; x += 2) {
            const i = (y * w + x) * 4;
            if (d[i] > 70 && d[i] - Math.max(d[i + 1], d[i + 2]) >= 40) {
              s.n++;
              s.x += x;
              s.y += y;
            }
          }
        if (s.n) [s.x, s.y] = [Math.round(s.x / s.n), Math.round(s.y / s.n)];
        return s;
      };
      const app = [];
      for (let f = 0; f < (frames as number); f++) {
        const c = t.exportFrameCanvas(f);
        app.push(statOf(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data, c.width, c.height));
      }
      if (!b64) return { app, gif: null };
      const dec = new ImageDecoder({ data: Uint8Array.from(atob(b64 as string), (ch) => ch.charCodeAt(0)), type: 'image/gif' });
      await dec.tracks.ready;
      await dec.completed;
      const out = [];
      for (let i = 0; i < dec.tracks.selectedTrack!.frameCount; i++) {
        const { image } = await dec.decode({ frameIndex: i });
        const c = new OffscreenCanvas(image.displayWidth, image.displayHeight);
        const ctx = c.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        image.close();
        out.push(statOf(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height));
      }
      return { app, gif: out };
    },
    [gif, FRAMES] as const,
  );
}

const editor = (page: Page) => page.evaluate(() => window.__pigmentoTest!.modelEditor());

test('a low-poly plane built from parts, its propeller spinning, flown along a path, saved, reopened and exported as a GIF', async () => {
  const { page, app } = h;
  // Red, and a flight path drawn with the Pen on a shape layer.
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #D7263D/ }).click();
  await page.getByRole('tab', { name: 'Shapes' }).click();
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  await page.getByRole('radio', { name: 'Shape layer (stays editable)' }).click();
  await clickDoc(page, 160, 560);
  await drag(page, [
    [640, 300],
    [760, 300],
    [880, 300],
  ]);
  await clickDoc(page, 1120, 520);
  await page.keyboard.press('Enter');

  // A small red box to start the model with, then into its editor.
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Model…' }).click();
  const make = page.getByRole('dialog', { name: 'Make a model' });
  for (const name of ['Width', 'Height', 'Depth']) {
    await make.getByRole('textbox', { name }).fill('30');
    await make.getByRole('textbox', { name }).press('Tab');
  }
  await make.getByRole('button', { name: 'Use colour 1' }).click();
  await make.getByRole('button', { name: 'Make' }).click();
  await page.locator('.optionsbar').getByRole('button', { name: 'Edit model' }).click();
  await expect(page.getByRole('tab', { name: 'Model' })).toBeVisible();
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  const parts = page.getByRole('list', { name: 'Parts' });
  const host = (await page.locator('.canvas-host').boundingBox())!;
  const clickAt = async (x: number, y: number, z: number) => {
    const p = (await page.evaluate(([a, b, c]) => window.__pigmentoTest!.editorPoint(a, b, c), [x, y, z] as const))!;
    await page.mouse.click(host.x + p.x, host.y + p.y);
  };
  const field = async (name: string, value: string) => {
    await bar.getByRole('textbox', { name, exact: true }).fill(value);
    await bar.getByRole('textbox', { name, exact: true }).press('Enter');
  };
  // Room for a plane 300 px long.
  await page.mouse.move(host.x + host.width / 2, host.y + host.height / 2);
  await page.mouse.wheel(0, 600);
  await expect.poll(async () => (await editor(page))!.camera.scale).toBeLessThan(1.5);

  // The body: from the side, a half-outline above the axis across, spun round it (along z).
  await page.keyboard.press('3');
  await ribbon.getByRole('button', { name: 'Spin' }).click();
  await bar.getByRole('combobox', { name: 'Axis' }).selectOption('horizontal');
  await field('Sides', '8');
  for (const [z, y] of [[-140, 0], [-120, -20], [-40, -30], [80, -20], [140, 0]]) await clickAt(0, y, z);
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Enter');
  await expect(parts.getByRole('button')).toHaveText(['Box', 'Spun part']);

  // The right wing from above, extruded thin and mirrored; the tailplane likewise.
  await page.keyboard.press('7');
  for (const outline of [
    [[20, -40], [170, -15], [170, 5], [20, 20]],
    [[15, 100], [75, 112], [75, 124], [15, 132]],
  ]) {
    await ribbon.getByRole('button', { name: 'Extrude' }).click();
    await field('Thickness', '6');
    for (const [x, z] of outline) await clickAt(x, 0, z);
    await page.locator('.canvas-host').focus();
    await page.keyboard.press('Enter');
    await ribbon.getByRole('button', { name: 'Mirror', exact: true }).click();
    await expect(ribbon.getByRole('button', { name: 'Mirror', exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  // The fin from the side, standing up at the back.
  await page.keyboard.press('3');
  await ribbon.getByRole('button', { name: 'Extrude' }).click();
  for (const [z, y] of [[95, -20], [135, -20], [135, -75], [118, -75]]) await clickAt(0, y, z);
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Enter');

  // The propeller: a thin box at the nose, spinning three times a second round the body's axis.
  await ribbon.getByRole('button', { name: 'Add part' }).click();
  await page.getByRole('menuitem', { name: 'Box' }).click();
  for (const [name, v] of [['Width', '140'], ['Height', '12'], ['Depth', '4'], ['X', '0'], ['Y', '0'], ['Z', '-146']]) await field(name, v);
  await bar.getByRole('button', { name: 'Spin' }).click();
  await page.getByRole('textbox', { name: 'Spin speed' }).fill('3');
  await page.getByRole('textbox', { name: 'Spin speed' }).press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('F2');
  await parts.getByRole('textbox', { name: 'Part name' }).fill('Propeller');
  await parts.getByRole('textbox', { name: 'Part name' }).press('Enter');

  // The box it started from goes.
  await parts.getByRole('button', { name: 'Box', exact: true }).click();
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Delete');
  await expect(parts.getByRole('button')).toHaveText(['Spun part', 'Extrusion', 'Extrusion', 'Extrusion', 'Propeller']);
  await page.keyboard.press('Escape');
  expect(await editor(page)).toBeNull();

  // In the picture: turned to show its side, it flies along the path.
  const id = (await page.evaluate(() => window.__pigmentoTest!.anim())).pieces[0].id;
  await page.evaluate((pid) => window.__pigmentoTest!.setPieceKey(pid, 0, { tilt: (-15 * Math.PI) / 180, turn: (-70 * Math.PI) / 180 }), id);
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('a');
  await bar.getByRole('combobox', { name: 'Path' }).selectOption({ index: 1 });
  const info = (await page.evaluate(() => window.__pigmentoTest!.anim())).pieces[0];
  expect(info.parts.map((p) => [p.name, p.spins])).toEqual([['Propeller', true]]);

  // Frame by frame it goes left to right, and its propeller turns.
  const before = (await frameStats(page, null)).app;
  for (const s of before) expect(s.n).toBeGreaterThan(300);
  for (let f = 1; f < FRAMES; f++) expect(before[f].x).toBeGreaterThan(before[f - 1].x);
  expect(before[0].x).toBeLessThan(400);
  expect(before[FRAMES - 1].x).toBeGreaterThan(900);
  expect(new Set(before.map((s) => s.n)).size).toBeGreaterThan(5);

  // Saved and opened again: the same parts and the same frames.
  const dir = path.dirname(tempFile('x'));
  const stubSave = (fp: string) =>
    app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as typeof dialog.showSaveDialog;
    }, fp);
  const project = path.join(dir, 'plane.pigm');
  await stubSave(project);
  await page.keyboard.press('Control+Shift+s');
  await expect.poll(() => existsSync(project)).toBe(true);
  await page.evaluate((p) => window.__pigmentoTest!.openPath(p), project);
  await expect.poll(() => page.evaluate(() => window.__pigmentoTest!.history().length)).toBe(0);
  expect((await frameStats(page, null)).app).toEqual(before);

  // Exported as a GIF: every frame has the plane where the picture has it.
  const gif = path.join(dir, 'plane.gif');
  await stubSave(gif);
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Export', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'Export animation' });
  await expect(dlg).toContainText('24 frames');
  await dlg.getByRole('button', { name: 'Export…' }).click();
  await expect(dlg).toBeHidden({ timeout: 60_000 });
  const bytes = readFileSync(gif);
  expect(bytes.subarray(0, 6).toString('ascii')).toBe('GIF89a');
  const { app: shown, gif: frames } = await frameStats(page, bytes.toString('base64'));
  expect(frames).toHaveLength(FRAMES);
  for (let f = 0; f < FRAMES; f++) {
    expect(Math.abs(frames![f].n - shown[f].n)).toBeLessThan(shown[f].n * 0.1 + 10);
    expect(Math.abs(frames![f].x - shown[f].x)).toBeLessThanOrEqual(3);
    expect(Math.abs(frames![f].y - shown[f].y)).toBeLessThanOrEqual(3);
  }
});
