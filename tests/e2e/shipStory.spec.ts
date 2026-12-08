// Stop 9C's whole story: a spaceship hull modelled from a box in the model editor — its nose
// bevelled, an engine inset and pulled out at the back, wings pulled out of its sides with Mirror
// edits (both at once), a black cockpit — flown across the picture turning, saved and opened
// again, and exported as a GIF checked frame by frame.
import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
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

const FRAMES = 24;

/** The ship's pixels (anything that isn't the white paper) in each frame, every other pixel: how many, and their middle. */
async function frameStats(page: Page, gif: string | null): Promise<{ app: { n: number; x: number; y: number }[]; gif: { n: number; x: number; y: number }[] | null }> {
  return page.evaluate(
    async ([b64, frames]) => {
      const t = window.__pigmentoTest!;
      const statOf = (d: Uint8ClampedArray, w: number, hh: number) => {
        const s = { n: 0, x: 0, y: 0 };
        for (let y = 0; y < hh; y += 2)
          for (let x = 0; x < w; x += 2) {
            const i = (y * w + x) * 4;
            if (d[i] + d[i + 1] + d[i + 2] < 690) {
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
const steps = (page: Page) => page.locator('.history-list button').allTextContents();

test('a spaceship hull modelled from a box: bevelled, inset, extruded, mirrored, coloured, flown, saved and exported as a GIF', async () => {
  const { page, app } = h;
  // A box to start from (red), into its editor.
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #D7263D/ }).click();
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Model…' }).click();
  const make = page.getByRole('dialog', { name: 'Make a model' });
  for (const [name, v] of [['Width', '80'], ['Height', '30'], ['Depth', '140']]) {
    await make.getByRole('textbox', { name }).fill(v);
    await make.getByRole('textbox', { name }).press('Tab');
  }
  await make.getByRole('button', { name: 'Use colour 1' }).click();
  await make.getByRole('button', { name: 'Make' }).click();
  await page.locator('.optionsbar').getByRole('button', { name: 'Edit model' }).click();
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  const host = (await page.locator('.canvas-host').boundingBox())!;
  const at = async (x: number, y: number, z: number) => {
    const p = (await page.evaluate(([a, b, c]) => window.__pigmentoTest!.editorPoint(a, b, c), [x, y, z] as const))!;
    return { x: host.x + p.x, y: host.y + p.y };
  };
  const clickAt = async (x: number, y: number, z: number) => {
    const p = await at(x, y, z);
    await page.mouse.click(p.x, p.y);
  };
  const key = async (k: string) => {
    await page.locator('.canvas-host').focus();
    await page.keyboard.press(k);
  };
  const amount = async (name: string, v: string) => {
    await bar.getByRole('textbox', { name }).fill(v);
    await bar.getByRole('textbox', { name }).press('Enter');
  };
  // Its faces, both halves at once.
  await key('Tab');
  await ribbon.getByRole('button', { name: 'Mirror edits' }).click();

  // The nose (its front face's edges) bevelled, from the front.
  await key('1');
  await clickAt(0, 0, -70);
  await expect(bar).toContainText('Faces selected: 1');
  await key('Control+b');
  await amount('Amount', '6');

  // The engine: the back face inset and pulled out, picked from the side through the hull (X-ray).
  await key('3');
  await key('Alt+z');
  const a = await at(0, -6, 64);
  const b = await at(0, 6, 76);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  await expect(bar).toContainText('Faces selected: 1');
  await key('Alt+z');
  await key('i');
  await amount('Amount', '6');
  await key('Control+e');
  await amount('Distance', '18');

  // The wings: the right side (and so the left) inset, then pulled out.
  await clickAt(40, 0, 0);
  await expect(bar).toContainText('Faces selected: 2');
  await key('i');
  await amount('Amount', '9');
  await key('Control+e');
  await amount('Distance', '70');

  // The cockpit: the top face, black.
  await key('7');
  await clickAt(-10, -15, 5);
  await expect(bar).toContainText('Faces selected: 1');
  await bar.getByRole('button', { name: /^Face colour: / }).click();
  const picker = page.locator('.opt-popover');
  await picker.getByRole('textbox', { name: 'Hex' }).fill('101018');
  await page.keyboard.press('Escape');

  // Still a closed hull; every operation its own step.
  expect(await page.evaluate(() => window.__pigmentoTest!.editorMesh())).toMatchObject({ open: 0 });
  const all = await steps(page);
  for (const s of ['Bevel', 'Inset faces', 'Extrude faces', 'Face colour']) expect(all).toContain(s);
  expect(all.filter((s) => s === 'Extrude faces')).toHaveLength(2);
  await key('Escape');
  await key('Escape');
  expect(await editor(page)).toBeNull();

  // Flown across the picture, turning.
  const id = (await page.evaluate(() => window.__pigmentoTest!.anim())).pieces[0].id;
  await page.evaluate(
    ([pid, t0, t1]) => {
      const t = window.__pigmentoTest!;
      t.setPieceKey(pid as string, 0, { x: 260, y: 400, tilt: -0.5, turn: t0 as number });
      t.setPieceKey(pid as string, 23, { x: 1030, y: 380, tilt: -0.5, turn: t1 as number });
    },
    [id, -1.2, 2.4] as const,
  );
  const before = (await frameStats(page, null)).app;
  for (const s of before) expect(s.n).toBeGreaterThan(300);
  expect(before[0].x).toBeLessThan(420);
  expect(before[FRAMES - 1].x).toBeGreaterThan(880);
  expect(new Set(before.map((s) => s.n)).size).toBeGreaterThan(8);

  // Saved and opened again: the same frames.
  const dir = path.dirname(tempFile('x'));
  const stubSave = (fp: string) =>
    app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as typeof dialog.showSaveDialog;
    }, fp);
  const project = path.join(dir, 'ship.pigm');
  await stubSave(project);
  await page.keyboard.press('Control+Shift+s');
  await expect.poll(() => existsSync(project)).toBe(true);
  await page.evaluate((p) => window.__pigmentoTest!.openPath(p), project);
  await expect.poll(() => page.evaluate(() => window.__pigmentoTest!.history().length)).toBe(0);
  expect((await frameStats(page, null)).app).toEqual(before);

  // Exported as a GIF: every frame has the ship where the picture has it.
  const gif = path.join(dir, 'ship.gif');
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
