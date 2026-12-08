// Stop 9D's whole story: a plane's body spun in the model editor, given wings, then painted: a
// black 7 and a white stripe on its right side, the stripe again on its left (the view turned with
// Alt+drag while painting). In the picture it turns from showing one side to the other, is saved
// and opened again, and its GIF shows the 7 and the stripe on the first side and only the stripe
// on the other.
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
type Stat = { black: number; white: number; red: number; box: { x0: number; y0: number; x1: number; y1: number } | null; pieces: number };

/** Each frame's black (the 7), white (the stripe) and red (the body) pixels, every pixel, with the black ones' box and how many pieces they make (bits of 20 pixels or more, touching counting as one). */
async function frameStats(page: Page, gif: string | null): Promise<{ app: Stat[]; gif: Stat[] | null }> {
  return page.evaluate(
    async ([b64, frames]) => {
      const t = window.__pigmentoTest!;
      const statOf = (d: Uint8ClampedArray, w: number, hh: number) => {
        const s = { black: 0, white: 0, red: 0, box: null as { x0: number; y0: number; x1: number; y1: number } | null, pieces: 0 };
        const isBlack = new Uint8Array(w * hh);
        for (let y = 0; y < hh; y++)
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
            // Black paint stays grey however it's lit; the body's shadowed faces stay red.
            if (Math.max(r, g, b) < 60 && Math.max(r, g, b) - Math.min(r, g, b) < 16) {
              s.black++;
              isBlack[y * w + x] = 1;
              s.box = s.box ? { x0: Math.min(s.box.x0, x), y0: Math.min(s.box.y0, y), x1: Math.max(s.box.x1, x), y1: Math.max(s.box.y1, y) } : { x0: x, y0: y, x1: x, y1: y };
            } else if (Math.min(r, g, b) > 200 && y > 0 && x > 0) {
              // White paper is white too: only white with the body's red near it (left and right).
              const l = (y * w + Math.max(0, x - 6)) * 4;
              const rr = (y * w + Math.min(w - 1, x + 6)) * 4;
              const redNear = (k: number) => d[k] > 70 && d[k] - Math.max(d[k + 1], d[k + 2]) >= 40;
              if (redNear(l) || redNear(rr)) s.white++;
            } else if (r > 70 && r - Math.max(g, b) >= 40) s.red++;
          }
        // The black pixels' pieces (eight neighbours touching).
        const seen = new Uint8Array(w * hh);
        for (let start = 0; start < w * hh; start++) {
          if (!isBlack[start] || seen[start]) continue;
          let size = 0;
          const stack = [start];
          seen[start] = 1;
          while (stack.length) {
            const p = stack.pop()!;
            size++;
            const px = p % w;
            const py = (p - px) / w;
            for (let dy = -1; dy <= 1; dy++)
              for (let dx = -1; dx <= 1; dx++) {
                const qx = px + dx;
                const qy = py + dy;
                if (qx < 0 || qy < 0 || qx >= w || qy >= hh) continue;
                const q = qy * w + qx;
                if (isBlack[q] && !seen[q]) {
                  seen[q] = 1;
                  stack.push(q);
                }
              }
          }
          if (size >= 20) s.pieces++;
        }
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

/** The body's radius at z (its spun half-outline), a little in from its corners (it has 8 sides). */
const radius = (z: number) => {
  const pts = [[-140, 0], [-120, 20], [-40, 30], [80, 20], [140, 0]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [z0, r0] = pts[i];
    const [z1, r1] = pts[i + 1];
    if (z >= z0 && z <= z1) return (r0 + ((z - z0) / (z1 - z0)) * (r1 - r0)) * Math.cos(Math.PI / 8);
  }
  return 0;
};
/** A point on the body's right (side 1) or left (side −1) at height y. */
const onBody = (side: 1 | -1, y: number, z: number): [number, number, number] => [side * Math.sqrt(Math.max(0, radius(z) ** 2 - y * y)), y, z];

test('a plane’s body painted: a 7 and a stripe on one side, the stripe on the other, seen turning in a GIF', async () => {
  const { page, app } = h;
  // A red box to start the model with, into its editor; then colour 1 black (colour 2 is white).
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #D7263D/ }).click();
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Model…' }).click();
  const make = page.getByRole('dialog', { name: 'Make a model' });
  await make.getByRole('button', { name: 'Use colour 1' }).click();
  await make.getByRole('button', { name: 'Make' }).click();
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #000000/ }).click();
  await page.locator('.optionsbar').getByRole('button', { name: 'Edit model' }).click();
  await expect(page.getByRole('tab', { name: 'Model' })).toBeVisible();
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  const parts = page.getByRole('list', { name: 'Parts' });
  const host = (await page.locator('.canvas-host').boundingBox())!;
  const at = async (P: [number, number, number]) => {
    const p = (await page.evaluate(([a, b, c]) => window.__pigmentoTest!.editorPoint(a, b, c), P))!;
    return { x: host.x + p.x, y: host.y + p.y };
  };
  const key = async (k: string) => {
    await page.locator('.canvas-host').focus();
    await page.keyboard.press(k);
  };
  const field = async (name: string, value: string) => {
    await bar.getByRole('textbox', { name, exact: true }).fill(value);
    await bar.getByRole('textbox', { name, exact: true }).press('Enter');
  };
  /** A stroke through model points, with the left (colour 1) or right (colour 2) button. */
  const stroke = async (pts: [number, number, number][], button: 'left' | 'right' = 'left') => {
    const first = await at(pts[0]);
    await page.mouse.move(first.x, first.y);
    await page.mouse.down({ button });
    for (const P of pts.slice(1)) {
      const p = await at(P);
      await page.mouse.move(p.x, p.y, { steps: 10 });
    }
    await page.mouse.up({ button });
  };

  // The body, spun from the side round its length; a wing from above, mirrored; the box goes.
  await page.mouse.move(host.x + host.width / 2, host.y + host.height / 2);
  await page.mouse.wheel(0, 500);
  await key('3');
  await ribbon.getByRole('button', { name: 'Spin' }).click();
  await bar.getByRole('combobox', { name: 'Axis' }).selectOption('horizontal');
  await field('Sides', '8');
  for (const [z, y] of [[-140, 0], [-120, -20], [-40, -30], [80, -20], [140, 0]]) {
    const p = await at([0, y, z]);
    await page.mouse.click(p.x, p.y);
  }
  await key('Enter');
  await key('7');
  await ribbon.getByRole('button', { name: 'Extrude' }).click();
  await field('Thickness', '6');
  for (const [x, z] of [[20, -40], [170, -15], [170, 5], [20, 20]]) {
    const p = await at([x, 0, z]);
    await page.mouse.click(p.x, p.y);
  }
  await key('Enter');
  await ribbon.getByRole('button', { name: 'Mirror', exact: true }).click();
  await parts.getByRole('button', { name: 'Box', exact: true }).click();
  await key('Delete');
  await expect(parts.getByRole('button')).toHaveText(['Spun part', 'Extrusion']);

  // From the right, the body filling the view and its texture finer (1024 px): a black 7 ahead of
  // the wing (clear of it: painting doesn't reach what the wing hides) and a white stripe (right
  // button) below, along the body.
  await parts.getByRole('button', { name: 'Spun part' }).click();
  await key('3');
  await key('f');
  await key('p');
  await bar.getByRole('combobox', { name: 'Texture' }).selectOption('1024');
  expect(await steps(page)).toContain('Texture size');
  const size = bar.getByRole('textbox', { name: 'Size' });
  await size.fill('8');
  await size.press('Enter');
  await stroke([onBody(1, -18, -104), onBody(1, -18, -72), onBody(1, 8, -88)]);
  await size.fill('10');
  await size.press('Enter');
  await stroke([onBody(1, 17, -100), onBody(1, 17, -20), onBody(1, 17, 70)], 'right');
  expect((await steps(page)).filter((s) => s === 'Paint')).toHaveLength(2);

  // Round to the left side (Alt and drag turns the view while painting): the stripe there too.
  const yaw0 = (await editor(page))!.camera.yaw;
  const mid = { x: host.x + host.width * 0.25, y: host.y + host.height - 60 };
  await page.keyboard.down('Alt');
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x + Math.PI / 0.008, mid.y, { steps: 20 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  const yaw1 = (await editor(page))!.camera.yaw;
  expect(Math.abs(Math.abs(yaw1 - yaw0) - Math.PI)).toBeLessThan(0.05);
  expect((await steps(page)).filter((s) => s === 'Paint')).toHaveLength(2);
  await stroke([onBody(-1, 17, 70), onBody(-1, 17, -20), onBody(-1, 17, -100)], 'right');
  expect((await steps(page)).filter((s) => s === 'Paint')).toHaveLength(3);
  await key('Escape');
  await key('Escape');
  expect(await editor(page)).toBeNull();

  // In the picture: big, turning from its right side to its left over the frames.
  const id = (await page.evaluate(() => window.__pigmentoTest!.anim())).pieces[0].id;
  await page.evaluate(
    ([pid, end]) => {
      const t = window.__pigmentoTest!;
      t.setPieceKey(pid as string, 0, { x: 640, y: 400, sx: 2.5, sy: 2.5, turn: -Math.PI / 2 });
      t.setPieceKey(pid as string, end as number, { x: 640, y: 400, sx: 2.5, sy: 2.5, turn: Math.PI / 2 });
    },
    [id, FRAMES - 1] as const,
  );
  const before = (await frameStats(page, null)).app;
  const first = before[0];
  const last = before[FRAMES - 1];
  // Its right side first: the 7 (a mark of some size) and the stripe; its left side last: the stripe only.
  expect(first.black).toBeGreaterThan(150);
  // The 7 in one piece (nothing hid part of it, and its strokes run on across the faces' edges).
  expect(first.pieces).toBe(1);
  expect(first.box!.x1 - first.box!.x0).toBeGreaterThan(25);
  expect(first.box!.y1 - first.box!.y0).toBeGreaterThan(20);
  expect(first.white).toBeGreaterThan(300);
  expect(last.white).toBeGreaterThan(300);
  expect(last.black).toBeLessThan(first.black / 5);
  for (const s of before) expect(s.red).toBeGreaterThan(500);

  // Saved and opened again: the same frames (PNGs keep half-clear paint's colour only roughly, so its soft edges may move a few pixels).
  const dir = path.dirname(tempFile('x'));
  const stubSave = (fp: string) =>
    app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as typeof dialog.showSaveDialog;
    }, fp);
  const project = path.join(dir, 'painted-plane.pigm');
  await stubSave(project);
  await page.keyboard.press('Control+Shift+s');
  await expect.poll(() => existsSync(project)).toBe(true);
  await page.evaluate((p) => window.__pigmentoTest!.openPath(p), project);
  await expect.poll(() => page.evaluate(() => window.__pigmentoTest!.history().length)).toBe(0);
  const again = (await frameStats(page, null)).app;
  for (let f = 0; f < FRAMES; f++) for (const k of ['black', 'white', 'red'] as const) expect(Math.abs(again[f][k] - before[f][k])).toBeLessThanOrEqual(before[f][k] * 0.005 + 5);

  // Exported as a GIF: the 7 and the stripe where the picture has them, frame by frame.
  const gif = path.join(dir, 'painted-plane.gif');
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
    for (const k of ['black', 'white', 'red'] as const) expect(Math.abs(frames![f][k] - shown[f][k])).toBeLessThan(shown[f][k] * 0.2 + 40);
  }
  expect(frames![0].black).toBeGreaterThan(150);
  expect(frames![FRAMES - 1].black).toBeLessThan(frames![0].black / 5);
  expect(frames![FRAMES - 1].white).toBeGreaterThan(300);
});
