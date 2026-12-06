import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, ready, settle, type AppHandle } from './harness';

let h: AppHandle;

test.afterEach(async () => {
  if (!h) return;
  expect(h.errors).toEqual([]);
  await h.close();
  h = undefined as unknown as AppHandle;
});

interface Watch {
  /** "ResizeObserver loop" errors: sizes changed again while they were being reported. */
  loops: number;
  /** Times the picture's area was resized. */
  resizes: number;
  /** Of those, times the picture was still blank (the cleared canvas) when the frame was shown. */
  blank: number;
}

/**
 * Watch the picture while its area changes size: an observer made after the app's own one runs
 * just after it in the same frame, so it sees what that frame will show.
 */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __watch: Watch };
    w.__watch = { loops: 0, resizes: 0, blank: 0 };
    window.addEventListener('error', (e) => {
      if (String(e.message).startsWith('ResizeObserver loop')) w.__watch.loops++;
    });
    const view = document.querySelector<HTMLCanvasElement>('canvas.pg-view-canvas')!;
    new ResizeObserver(() => {
      const d = view.getContext('2d')!.getImageData(Math.floor(view.width / 2), Math.floor(view.height / 2), 1, 1).data;
      w.__watch.resizes++;
      // The middle of the view is on the white picture; a cleared view canvas is black.
      if (d[0] + d[1] + d[2] < 30) w.__watch.blank++;
    }).observe(document.querySelector('.canvas-host')!);
  });
}

const watched = (page: Page) => page.evaluate(() => (window as unknown as { __watch: Watch }).__watch);

/** Drag a handle back and forth in steps, at the speed the pointer gives them. */
async function dragHandle(page: Page, handle: Locator, axis: 'x' | 'y'): Promise<void> {
  const box = (await handle.boundingBox())!;
  let x = box.x + box.width / 2;
  let y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 0; i < 60; i++) {
    const d = i % 30 < 15 ? -8 : 8;
    if (axis === 'y') y += d;
    else x += d;
    await page.mouse.move(x, y);
  }
  await page.mouse.up();
  await page.waitForTimeout(200);
}

test('dragging the timeline’s or the panels’ edge keeps the picture drawn, with no error', async () => {
  h = await launchApp();
  await ready(h.page);
  const { page, app } = h;
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.unmaximize();
    win.setSize(1600, 960);
  });
  // As the user had it: a few layers in the timeline, the panels open, the brush.
  for (let i = 0; i < 3; i++) await page.evaluate(() => window.__pigmentoTest!.addLayer());
  await page.getByRole('tab', { name: 'View' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Timeline' }).click();
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.keyboard.press('b');
  await settle(page);
  await watch(page);

  await dragHandle(page, page.getByRole('separator', { name: 'Timeline height' }), 'y');
  const timeline = await watched(page);
  expect(timeline.resizes).toBeGreaterThan(20);
  expect(timeline.loops).toBe(0);
  expect(timeline.blank).toBe(0);

  await dragHandle(page, page.getByRole('separator', { name: 'Resize panels' }), 'x');
  const both = await watched(page);
  expect(both.resizes - timeline.resizes).toBeGreaterThan(20);
  expect(both.loops).toBe(0);
  expect(both.blank).toBe(0);

  // Nothing alarming was shown, and the picture fills its area at the size it ended at.
  await expect(page.getByText(/Something went wrong/)).toHaveCount(0);
  const sizes = await page.evaluate(() => {
    const host = document.querySelector('.canvas-host')!.getBoundingClientRect();
    const view = document.querySelector<HTMLCanvasElement>('canvas.pg-view-canvas')!;
    return { host: [Math.round(host.width), Math.round(host.height)], view: [Math.round(view.width / devicePixelRatio), Math.round(view.height / devicePixelRatio)] };
  });
  expect(sizes.view).toEqual(sizes.host);
});
