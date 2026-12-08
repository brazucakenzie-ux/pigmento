// Stop 9A's whole story: a low-poly cone and a box made models; the box turns where it is, the cone
// turns as it goes along a drawn path leaving a trail; saved and opened again; exported as a GIF
// that's checked frame by frame against the picture.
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
/** The box stays in the top left; the cone goes along the bottom. */
const BOX_AREA = { x: 0, y: 0, w: 460, h: 400 };

interface Stat {
  /** Model pixels (the box light clay, the cone red, shaded) of each model: how many, and their middle. */
  box: { n: number; x: number; y: number };
  cone: { n: number; x: number; y: number };
  /** Light grey trail pixels. */
  smoke: number;
}

/**
 * Each frame's model and smoke pixels, every other pixel, in the picture as exported (drawn on the
 * GPU) and, when given, in a GIF's frames.
 */
async function frameStats(page: Page, gif: string | null): Promise<{ app: Stat[]; gif: Stat[] | null }> {
  return page.evaluate(
    async ([b64, frames, area]) => {
      const t = window.__pigmentoTest!;
      const box = area as { x: number; y: number; w: number; h: number };
      const statOf = (d: Uint8ClampedArray, w: number, hh: number) => {
        const s = { box: { n: 0, x: 0, y: 0 }, cone: { n: 0, x: 0, y: 0 }, smoke: 0 };
        for (let y = 0; y < hh; y += 2) {
          for (let x = 0; x < w; x += 2) {
            const i = (y * w + x) * 4;
            const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
            const spread = Math.max(r, g, b) - Math.min(r, g, b);
            // The box's clay: a little blue (never the path's strong blue); the cone: red; smoke: light grey.
            const inBox = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
            const m = inBox && r > 60 && b - r >= 8 && b - r <= 60 && b >= g ? s.box : r > 90 && r - Math.max(g, b) >= 50 ? s.cone : null;
            if (m) {
              m.n++;
              m.x += x;
              m.y += y;
            } else if (spread <= 10 && r >= 120 && r < 235) s.smoke++;
          }
        }
        for (const m of [s.box, s.cone]) if (m.n) [m.x, m.y] = [Math.round(m.x / m.n), Math.round(m.y / m.n)];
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
    [gif, FRAMES, BOX_AREA] as const,
  );
}

/** Make a model with the Model dialog. */
async function makeModel(page: Page, shape: string, fields: Record<string, string>, ink: boolean, primary = false): Promise<string> {
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Model…' }).click();
  const dlg = page.getByRole('dialog', { name: 'Make a model' });
  await dlg.getByRole('combobox', { name: 'Shape' }).selectOption({ label: shape });
  for (const [name, v] of Object.entries(fields)) {
    await dlg.getByRole('textbox', { name, exact: true }).fill(v);
    await dlg.getByRole('textbox', { name, exact: true }).press('Tab');
  }
  if (primary) await dlg.getByRole('button', { name: 'Use colour 1' }).click();
  if (ink) await dlg.getByRole('checkbox', { name: 'Ink outline' }).check();
  await dlg.getByRole('button', { name: 'Make' }).click();
  await expect(dlg).toBeHidden();
  return page.evaluate(() => window.__pigmentoTest!.anim().selectedId!);
}

const deg = (d: number) => (d * Math.PI) / 180;

test('a low-poly cone and a box as models: turning, along a path with a trail, saved and reopened, exported as a GIF checked frame by frame', async () => {
  const { page, app } = h;
  // A red six-sided cone, and a clay box with ink round it.
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #D7263D/ }).click();
  const cone = await makeModel(page, 'Cone', { Sides: '6', Height: '180', Width: '140', Depth: '140' }, false, true);
  const box = await makeModel(page, 'Box', { Width: '150', Height: '110', Depth: '90' }, true);
  expect((await page.evaluate(() => window.__pigmentoTest!.anim())).pieces.map((p) => p.model)).toEqual([true, true]);

  // The box turns once round where it is, in the top left.
  await page.evaluate(
    ([id, turn]) => {
      const t = window.__pigmentoTest!;
      t.setPieceKey(id as string, 0, { x: 220, y: 200 });
      t.setPieceKey(id as string, 23, { x: 220, y: 200, turn: turn as number });
    },
    [box, deg(330)] as const,
  );

  // A curve with the Pen, as a shape: in from the bottom left, up, and down to the bottom right.
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #1E88E5/ }).click();
  await page.getByRole('tab', { name: 'Shapes' }).click();
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  await page.getByRole('radio', { name: 'Shape layer (stays editable)' }).click();
  await clickDoc(page, 260, 640);
  await drag(page, [
    [640, 520],
    [740, 520],
    [840, 520],
  ]);
  await clickDoc(page, 1100, 640);
  await page.keyboard.press('Enter');

  // The cone follows it, turning twice round on the way, and leaves a trail.
  await page.evaluate((id) => window.__pigmentoTest!.selectPiece(id), cone);
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('a');
  const bar = page.locator('.optionsbar');
  await bar.getByRole('combobox', { name: 'Path' }).selectOption({ index: 1 });
  await page.evaluate(([id, turn]) => window.__pigmentoTest!.setPieceKey(id as string, 23, { turn: turn as number }), [cone, deg(690)] as const);
  await bar.locator('.opt-pop-btn', { hasText: 'Trail' }).click();
  const pop = page.getByRole('dialog', { name: 'Trail' });
  await pop.getByRole('button', { name: 'Add a trail' }).click();
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();

  // Frame by frame: the box stays put but turns (its outline changes); the cone goes left to right along the path, turning, trailing smoke.
  const before = (await frameStats(page, null)).app;
  for (const s of before) {
    expect(s.box.n).toBeGreaterThan(400);
    expect(s.cone.n).toBeGreaterThan(300);
    expect(Math.abs(s.box.x - 220)).toBeLessThan(30);
  }
  expect(new Set(before.map((s) => s.box.n)).size).toBeGreaterThan(5);
  for (let f = 1; f < FRAMES; f++) expect(before[f].cone.x).toBeGreaterThan(before[f - 1].cone.x);
  expect(before[0].cone.x).toBeLessThan(400);
  expect(before[FRAMES - 1].cone.x).toBeGreaterThan(950);
  // Higher in the middle of the curve than at its ends.
  expect(before[12].cone.y).toBeLessThan(before[0].cone.y - 50);
  expect(before[12].smoke).toBeGreaterThan(50);

  // Saved and opened again: the same models and the same frames.
  const dir = path.dirname(tempFile('x'));
  const stubSave = (fp: string) =>
    app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as typeof dialog.showSaveDialog;
    }, fp);
  const models = await page.evaluate(([a, b]) => [window.__pigmentoTest!.modelInfo(a as string), window.__pigmentoTest!.modelInfo(b as string)], [cone, box] as const);
  const project = path.join(dir, 'models.pigm');
  await stubSave(project);
  await page.keyboard.press('Control+Shift+s');
  await expect.poll(() => existsSync(project)).toBe(true);
  await page.evaluate((p) => window.__pigmentoTest!.openPath(p), project);
  await expect.poll(() => page.evaluate(() => window.__pigmentoTest!.history().length)).toBe(0);
  expect(await page.evaluate(([a, b]) => [window.__pigmentoTest!.modelInfo(a as string), window.__pigmentoTest!.modelInfo(b as string)], [cone, box] as const)).toEqual(models);
  const after = (await frameStats(page, null)).app;
  expect(after).toEqual(before);

  // Exported as a GIF: every frame shows the models where the picture has them.
  const gif = path.join(dir, 'models.gif');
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
    const [a, g] = [shown[f], frames![f]];
    for (const k of ['box', 'cone'] as const) {
      expect(Math.abs(g[k].n - a[k].n)).toBeLessThan(a[k].n * 0.1 + 10);
      expect(Math.abs(g[k].x - a[k].x)).toBeLessThanOrEqual(3);
      expect(Math.abs(g[k].y - a[k].y)).toBeLessThanOrEqual(3);
    }
  }
});
