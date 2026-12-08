import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { connectStdio, firstText, setAssistants } from './assistantClient';
import { drag, launchApp, ready, tempFile, type AppHandle } from './harness';

let h: AppHandle;

test.afterEach(async () => {
  if (!h) return;
  expect(h.errors).toEqual([]);
  await h.close();
  h = undefined as unknown as AppHandle;
});

async function bigImage(page: Page): Promise<void> {
  await page.keyboard.press('Control+n');
  const dlg = page.getByRole('dialog', { name: 'New image' });
  await dlg.getByRole('textbox', { name: 'Width' }).fill('4000');
  await dlg.getByRole('textbox', { name: 'Height' }).fill('3000');
  await dlg.getByRole('textbox', { name: 'Height' }).press('Tab');
  await dlg.getByRole('button', { name: 'Create' }).click();
}

test('starts in under 3 seconds', async () => {
  const t0 = Date.now();
  h = await launchApp();
  await ready(h.page);
  const ms = Date.now() - t0;
  console.warn('app load (ms):', ms);
  expect(ms).toBeLessThan(3000);
});

test('flood-fills a 4000×3000 image in under 300 ms', async () => {
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await bigImage(page);
  await page.keyboard.press('f');
  // From the click until the fill is in the history (the whole white canvas is one region).
  const ms = await page.evaluate(async () => {
    const t = window.__pigmentoTest!;
    const before = t.history().length;
    const canvas = document.querySelector<HTMLCanvasElement>('.pg-overlay-canvas')!;
    const r = canvas.getBoundingClientRect();
    const fire = (type: string) =>
      canvas.dispatchEvent(new PointerEvent(type, { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 3, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true }));
    const t0 = performance.now();
    fire('pointerdown');
    fire('pointerup');
    while (t.history().length === before) await new Promise((res) => setTimeout(res, 2));
    return performance.now() - t0;
  });
  console.warn('4000×3000 flood fill (ms):', Math.round(ms));
  expect(ms).toBeLessThan(300);
});

test('shows frame time, latency and memory on a hidden shortcut, and 500 undo/redo cycles don’t leak', async () => {
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await page.keyboard.press('Control+Alt+Shift+P');
  const overlay = page.getByRole('status', { name: 'Performance' });
  await expect(overlay).toBeVisible();
  await page.keyboard.press('b');
  for (let i = 0; i < 10; i++) {
    await drag(page, [
      [100 + i * 40, 100],
      [200 + i * 40, 400],
      [300 + i * 40, 200],
    ]);
  }
  await expect(overlay).toContainText(/Pointer → pixels\s*\d+\.\d ms/);
  await expect(overlay).toContainText('Image (1 layers)');
  await expect(overlay).toContainText('1280 × 800 (1.0 MP)');
  await expect(overlay.getByRole('img', { name: /Recent frame times/ })).toBeVisible();
  // Copying would overwrite the real clipboard, so it's tried only when tests may.
  await expect(overlay.getByRole('button', { name: 'Copy readings' })).toBeVisible();
  if (process.env.PIGMENTO_E2E_CLIPBOARD) {
    await overlay.getByRole('button', { name: 'Copy readings' }).click();
    await expect(page.locator('.toast', { hasText: 'Readings copied.' })).toBeVisible();
  }
  // Not in the shortcuts list.
  await page.keyboard.press('F1');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).not.toContainText('Performance overlay');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Alt+Shift+P');
  await expect(overlay).toBeHidden();

  const cycles = (n: number) =>
    page.evaluate(async (count) => {
      const key = (k: string, shift = false) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: true, shiftKey: shift, bubbles: true }));
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < 10; k++) key('z');
        for (let k = 0; k < 10; k++) key('y');
        if (i % 25 === 0) await new Promise<void>((r) => requestAnimationFrame(() => r()));
      }
      return window.__pigmentoTest!.history();
    }, n);
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize;
  };
  // Warm up (lazy caches fill once), then measure across 500 cycles of undo all / redo all.
  await cycles(50);
  const before = await heap();
  const hist = await cycles(500);
  const after = await heap();
  console.warn('heap before/after 500 undo/redo cycles (MB):', (before / 1048576).toFixed(1), (after / 1048576).toFixed(1));
  expect(hist).toMatchObject({ index: 10, length: 10 });
  expect(after - before).toBeLessThan(5 * 1024 * 1024);
});

test('opens a 100-megapixel image within its time and memory budget', async () => {
  test.setTimeout(180_000);
  h = await launchApp();
  const { page, app } = h;
  await ready(page);
  // A 10000 × 10000 gradient, so every tile holds real pixels.
  const png = await page.evaluate(async () => {
    const c = new OffscreenCanvas(10000, 10000);
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 10000, 10000);
    grad.addColorStop(0, '#4b4be0');
    grad.addColorStop(1, '#ff8a3d');
    g.fillStyle = grad;
    g.fillRect(0, 0, 10000, 10000);
    // As base64 text (a list of numbers this size would swamp the test runner).
    const blob = await c.convertToBlob({ type: 'image/png' });
    return await new Promise<string>((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1]);
      r.readAsDataURL(blob);
    });
  });
  const file = tempFile('big.png');
  writeFileSync(file, Buffer.from(png, 'base64'));
  await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.reload());
  await page.waitForLoadState('domcontentloaded');
  await ready(page);
  await app.evaluate(({ dialog }, fp) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [fp] })) as typeof dialog.showOpenDialog;
  }, file);
  // File → Open (a shortcut pressed straight after the reload can arrive before the window
  // listens for keys, which made this test flaky; the menu is ready as soon as it shows).
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const t0 = Date.now();
  await page.getByRole('menuitem', { name: /^Open/ }).first().click();
  await expect.poll(() => page.evaluate(() => window.__pigmentoTest!.doc())).toEqual({ width: 10000, height: 10000 });
  // Shown on screen, not just loaded.
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const ms = Date.now() - t0;
  const metrics = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => ({ type: m.type, mb: Math.round(m.memory.workingSetSize / 1024) })));
  const renderer = Math.max(...metrics.filter((m) => m.type === 'Tab').map((m) => m.mb));
  console.warn('100 MP open (ms):', ms, 'renderer working set (MB):', renderer, JSON.stringify(metrics));
  // Measured on this PC: about 2 s and 1.4 GB (the GPU process holds the screen copies besides).
  expect(ms).toBeLessThan(8000);
  expect(renderer).toBeLessThan(2500);
  // Still responsive: a stroke on it lands.
  await page.keyboard.press('b');
  await drag(page, [
    [100, 100],
    [300, 100],
  ]);
  await expect.poll(() => page.evaluate(() => window.__pigmentoTest!.history().length)).toBe(1);
});

async function newImage(page: Page, w: number, hh: number): Promise<void> {
  await page.keyboard.press('Control+n');
  const dlg = page.getByRole('dialog', { name: 'New image' });
  await dlg.getByRole('textbox', { name: 'Width' }).fill(String(w));
  await dlg.getByRole('textbox', { name: 'Height' }).fill(String(hh));
  await dlg.getByRole('textbox', { name: 'Height' }).press('Tab');
  await dlg.getByRole('button', { name: 'Create' }).click();
  await expect.poll(() => page.evaluate(() => window.__pigmentoTest!.doc())).toEqual({ width: w, height: hh });
}

/** Five full layers with four moving, turning, fading pieces each (20 in all), over 48 frames. */
async function busyAnimation(page: Page): Promise<void> {
  await page.evaluate(() => {
    const t = window.__pigmentoTest!;
    const { width: w, height: hh } = t.doc();
    for (let l = 0; l < 5; l++) {
      const id = l === 0 ? t.layers().activeId : t.addLayer();
      // A full layer underneath (a backdrop), then four pieces cut from it.
      t.fillLayer(id, { r: 40 * l, g: 120, b: 200 - 30 * l, a: l === 0 ? 255 : 90 });
      for (let p = 0; p < 4; p++) {
        const x = 60 + p * 300;
        const y = 60 + l * 160;
        t.fillLayer(id, { r: 230, g: 40 * p, b: 60, a: 255 }, { x, y, w: 200, h: 120 });
        t.selectRect(x, y, 200, 120);
        t.animateSelection(false);
        const pid = t.anim().pieces.at(-1)!.id;
        t.setPieceKey(pid, 47, { x: (x + 700) % (w - 100), y: (y + 300) % (hh - 100), angle: Math.PI * (p + 1), sx: 1.5, opacity: 0.6 });
      }
    }
  });
}

test('animation: 20 pieces at 1080p scrub in under 16 ms a frame and play at 24 fps', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await newImage(page, 1920, 1080);
  await busyAnimation(page);
  expect((await page.evaluate(() => window.__pigmentoTest!.anim())).pieces).toHaveLength(20);
  // Scrubbing: going to a frame and drawing it, frame by frame and jumping about.
  const frames = [...Array(48).keys(), 40, 3, 27, 11, 46, 0];
  await page.evaluate((f) => window.__pigmentoTest!.renderTimes(f), [1, 2, 3]);
  const times = (await page.evaluate((f) => window.__pigmentoTest!.renderTimes(f), frames)).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const p95 = times[Math.floor(times.length * 0.95)];
  console.warn('1080p, 20 pieces, frame draw (ms): median', median.toFixed(1), 'p95', p95.toFixed(1));
  expect(p95).toBeLessThan(16);
  const seen = await playTwoSeconds(page);
  console.warn('1080p, 20 pieces, 24 fps playback: frames shown in 2 s', seen);
  // 48 frames in 2 s; allow a couple for start-up.
  expect(seen).toBeGreaterThanOrEqual(44);
});

/** Play at 24 fps for two seconds from frame 1: how many frames were shown (48 when none are skipped). */
async function playTwoSeconds(page: Page): Promise<number> {
  await page.evaluate(() => {
    window.__pigmentoTest!.setTimeline({ length: 48, fps: 24 });
    window.__pigmentoTest!.setFrame(0);
  });
  await page.locator('.canvas-host').focus();
  return page.evaluate(async () => {
    const t = window.__pigmentoTest!;
    const frames: number[] = [];
    const start = performance.now();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', ctrlKey: true, bubbles: true }));
    await new Promise<void>((res) => {
      const tick = () => {
        frames.push(t.anim().frame);
        if (performance.now() - start < 2000) requestAnimationFrame(tick);
        else res();
      };
      requestAnimationFrame(tick);
    });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', ctrlKey: true, bubbles: true }));
    let changes = 0;
    for (let i = 1; i < frames.length; i++) if (frames[i] !== frames[i - 1]) changes++;
    return changes;
  });
}

test('animation export: a 48-frame 720p GIF in under 15 s', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await newImage(page, 1280, 720);
  await busyAnimation(page);
  const gif = await page.evaluate(() => window.__pigmentoTest!.encodeAnimation('gif', 48));
  console.warn('48-frame 1280×720 GIF (s):', (gif.ms / 1000).toFixed(1), 'size (KB):', Math.round(gif.bytes / 1024));
  expect(gif.ms).toBeLessThan(15_000);
});

test('animation export: a 240-frame 1080p MP4 in under 30 s', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await newImage(page, 1920, 1080);
  await busyAnimation(page);
  const mp4 = await page.evaluate(() => window.__pigmentoTest!.encodeAnimation('mp4', 240));
  console.warn('240-frame 1920×1080 MP4 (s):', (mp4.ms / 1000).toFixed(1), 'size (KB):', Math.round(mp4.bytes / 1024));
  expect(mp4.ms).toBeLessThan(30_000);
});

/** A 2000 × 1500 piece lifted from the middle of a 4000 × 3000 picture, tilted and turned: its id. */
async function tiltedPiece(page: Page): Promise<string> {
  await newImage(page, 4000, 3000);
  return page.evaluate(() => {
    const t = window.__pigmentoTest!;
    t.fillLayer(t.layers().activeId, { r: 60, g: 140, b: 220, a: 255 }, { x: 1000, y: 750, w: 2000, h: 1500 });
    t.selectRect(1000, 750, 2000, 1500);
    t.animateSelection(false);
    const id = t.anim().pieces[0].id;
    t.setPieceKey(id, 0, { tilt: 0.5, turn: -0.3 });
    return id;
  });
}

test('3D: a shaded box of 1024 px faces spins at 24 fps at 1080p over a repeating background and 20 pieces', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await newImage(page, 1920, 1080);
  await busyAnimation(page);
  await page.evaluate(() => window.__pigmentoTest!.perfBoxScene());
  expect((await page.evaluate(() => window.__pigmentoTest!.anim())).pieces).toHaveLength(28);
  expect(await page.evaluate(() => window.__pigmentoTest!.gpuPlanes())).toBe(true);
  await page.evaluate((f) => window.__pigmentoTest!.renderTimes(f), [1, 2, 3]);
  const times = (await page.evaluate((f) => window.__pigmentoTest!.renderTimes(f), [...Array(48).keys()])).sort((a, b) => a - b);
  console.warn('1080p box + background + 20 pieces, frame draw (ms): median', times[24].toFixed(1), 'p95', times[45].toFixed(1));
  const seen = await playTwoSeconds(page);
  console.warn('1080p box + background + 20 pieces, 24 fps playback: frames shown in 2 s', seen);
  expect(seen).toBeGreaterThanOrEqual(44);
});

test('3D: dragging a tilted piece on 4000 × 3000 draws in under 16 ms a frame', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const id = await tiltedPiece(page);
  await page.evaluate((pid) => window.__pigmentoTest!.dragTimes(pid, 5), id);
  const times = (await page.evaluate((pid) => window.__pigmentoTest!.dragTimes(pid, 60), id)).sort((a, b) => a - b);
  console.warn('4000×3000, dragging a tilted 2000×1500 piece, frame (ms): median', times[30].toFixed(1), 'p95', times[57].toFixed(1));
  expect(times[57]).toBeLessThan(16);
});

test('3D: a brush stroke on a tilted piece stays within the latency budget', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const id = await tiltedPiece(page);
  await page.evaluate((pid) => window.__pigmentoTest!.selectPiece(pid), id);
  await page.keyboard.press('b');
  await page.getByRole('checkbox', { name: 'Paint on piece' }).check();
  const steps = (await page.evaluate(() => window.__pigmentoTest!.history())).length;
  await page.evaluate(() => window.__pigmentoTest!.perfStart());
  for (let i = 0; i < 8; i++) {
    const a = await page.evaluate(([pid, k]) => window.__pigmentoTest!.pieceHandle(pid, 300 + k * 150, 300), [id, i] as const);
    const b = await page.evaluate(([pid, k]) => window.__pigmentoTest!.pieceHandle(pid, 450 + k * 150, 1200), [id, i] as const);
    await drag(page, [
      [a.x, a.y],
      [(a.x + b.x) / 2, (a.y + b.y) / 2],
      [b.x, b.y],
    ]);
  }
  const lat = await page.evaluate(() => window.__pigmentoTest!.perfLatency());
  console.warn('4000×3000, painting on a tilted piece, pointer → pixels (ms): median', lat.median?.toFixed(1), 'p95', lat.p95?.toFixed(1));
  expect(lat.median).not.toBeNull();
  expect(lat.median!).toBeLessThan(16);
  // Each stroke painted the piece (one undo step each).
  expect((await page.evaluate(() => window.__pigmentoTest!.history())).length).toBe(steps + 8);
});

for (const [tool, name] of [
  ['blur', 'Blur'],
  ['sharpen', 'Sharpen'],
  ['dodgeBurn', 'Dodge and burn'],
  ['sponge', 'Sponge'],
  ['smudge', 'Smudge'],
] as const) {
  test(`retouch: ${name} with a 300 px brush on a 4000 × 3000 picture stays within the latency budget`, async () => {
    test.setTimeout(120_000);
    h = await launchApp();
    const { page } = h;
    await ready(page);
    await newImage(page, 4000, 3000);
    // Stripes to retouch.
    await page.evaluate(() => {
      const t = window.__pigmentoTest!;
      const id = t.layers().activeId;
      for (let x = 0; x < 4000; x += 80) t.fillLayer(id, x % 160 ? { r: 230, g: 190, b: 40, a: 255 } : { r: 40, g: 70, b: 200, a: 255 }, { x, y: 0, w: 80, h: 3000 });
    });
    await page.evaluate((id) => window.__pigmentoTest!.useTool(id, { size: 300 }), tool);
    const steps = (await page.evaluate(() => window.__pigmentoTest!.history())).length;
    await page.evaluate(() => window.__pigmentoTest!.perfStart());
    for (let i = 0; i < 6; i++) {
      await drag(page, [
        [300 + i * 500, 400],
        [500 + i * 500, 1500],
        [300 + i * 500, 2600],
      ]);
    }
    const lat = await page.evaluate(() => window.__pigmentoTest!.perfLatency());
    console.warn(`4000×3000, ${name} at 300 px, pointer → pixels (ms): median`, lat.median?.toFixed(1), 'p95', lat.p95?.toFixed(1));
    expect(lat.median).not.toBeNull();
    expect(lat.median!).toBeLessThan(16);
    expect((await page.evaluate(() => window.__pigmentoTest!.history())).length).toBe(steps + 6);
  });
}

test('retouch: Liquify with a 200 px brush on a 2000 × 1500 picture stays within the latency budget', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await newImage(page, 2000, 1500);
  await page.evaluate(() => {
    const t = window.__pigmentoTest!;
    const id = t.layers().activeId;
    for (let x = 0; x < 2000; x += 40) t.fillLayer(id, x % 80 ? { r: 230, g: 190, b: 40, a: 255 } : { r: 40, g: 70, b: 200, a: 255 }, { x, y: 0, w: 40, h: 1500 });
  });
  await page.keyboard.press('Control+Shift+W');
  await page.evaluate(() => window.__pigmentoTest!.useTool('liquify', { mode: 'push', size: 200, strength: 50 }));
  const steps = (await page.evaluate(() => window.__pigmentoTest!.history())).length;
  await page.evaluate(() => window.__pigmentoTest!.perfStart());
  for (let i = 0; i < 6; i++) {
    await drag(page, [
      [200 + i * 300, 200],
      [300 + i * 300, 750],
      [200 + i * 300, 1300],
    ]);
  }
  const lat = await page.evaluate(() => window.__pigmentoTest!.perfLatency());
  console.warn('2000×1500, Liquify at 200 px, pointer → pixels (ms): median', lat.median?.toFixed(1), 'p95', lat.p95?.toFixed(1));
  expect(lat.median).not.toBeNull();
  expect(lat.median!).toBeLessThan(16);
  // Still liquifying; Enter applies it all as one step.
  expect(await page.evaluate(() => window.__pigmentoTest!.liveKind())).toBe('liquify');
  await page.keyboard.press('Enter');
  expect((await page.evaluate(() => window.__pigmentoTest!.history())).length).toBe(steps + 1);
});

test('3D: a still export of a shaded box of 1024 px faces at 4000 × 3000 in under 2 s', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await newImage(page, 4000, 3000);
  await page.evaluate(() => window.__pigmentoTest!.perfBoxScene(false));
  await page.evaluate(() => window.__pigmentoTest!.setFrame(5));
  await page.evaluate(() => window.__pigmentoTest!.stillExportMs());
  const ms = await page.evaluate(() => window.__pigmentoTest!.stillExportMs());
  console.warn('4000×3000 still of the box (CPU path, ms):', ms.toFixed(0));
  expect(ms).toBeLessThan(2000);
});

test('3D: a 240-frame 1080p MP4 of the spinning box over the background in under 30 s', async () => {
  test.setTimeout(180_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await newImage(page, 1920, 1080);
  await busyAnimation(page);
  await page.evaluate(() => window.__pigmentoTest!.perfBoxScene());
  const mp4 = await page.evaluate(() => window.__pigmentoTest!.encodeAnimation('mp4', 240));
  console.warn('240-frame 1920×1080 MP4 of the box scene (s):', (mp4.ms / 1000).toFixed(1), 'size (KB):', Math.round(mp4.bytes / 1024));
  expect(mp4.ms).toBeLessThan(30_000);
});

/** Stop 7D's load at 1080p: the 1.2.0 box scene and busy pieces, three smoke trails of 2,000 puffs, ten spinning pieces and two looping layers. */
async function loopsScene(page: Page): Promise<void> {
  await newImage(page, 1920, 1080);
  await busyAnimation(page);
  await page.evaluate(() => window.__pigmentoTest!.perfBoxScene());
  expect(await page.evaluate(() => window.__pigmentoTest!.perfLoopsScene())).toEqual({ trails: 3, spinning: 10 });
  const info = await page.evaluate(() => window.__pigmentoTest!.anim());
  expect(Object.keys(info.celLoops)).toHaveLength(2);
  expect(info.pieces.filter((p) => p.spinKeys.length)).toHaveLength(10);
  // Each trail has about 2,000 puffs alive (the oldest few may have faded right out).
  const live = await page.evaluate(() => window.__pigmentoTest!.livePuffs(30));
  expect(live).toHaveLength(3);
  for (const n of live) expect(n).toBeGreaterThan(1900);
  expect(await page.evaluate(() => window.__pigmentoTest!.gpuPlanes())).toBe(true);
}

test('1.3: smoke trails, looping layers and spinning pieces over the box scene scrub in under 16 ms and play at 24 fps at 1080p', async () => {
  test.setTimeout(180_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await loopsScene(page);
  // Scrubbing: going to a frame and drawing it, frame by frame and jumping about.
  const frames = [...Array(48).keys(), 40, 3, 27, 11, 46, 0];
  await page.evaluate((f) => window.__pigmentoTest!.renderTimes(f), [1, 2, 3]);
  const times = (await page.evaluate((f) => window.__pigmentoTest!.renderTimes(f), frames)).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const p95 = times[Math.floor(times.length * 0.95)];
  console.warn('1080p box + 3 smoke trails (6,000 puffs) + 10 spinning + 2 looping layers, frame draw (ms): median', median.toFixed(1), 'p95', p95.toFixed(1));
  expect(p95).toBeLessThan(16);
  const seen = await playTwoSeconds(page);
  console.warn('1080p box + trails + spin + loops, 24 fps playback: frames shown in 2 s', seen);
  expect(seen).toBeGreaterThanOrEqual(44);
});

test('1.3: a 240-frame 1080p MP4 of the smoke, loops and spin over the box scene in under 30 s', async () => {
  test.setTimeout(180_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await loopsScene(page);
  const mp4 = await page.evaluate(() => window.__pigmentoTest!.encodeAnimation('mp4', 240));
  console.warn('240-frame 1920×1080 MP4 of the box + trails + spin + loops (s):', (mp4.ms / 1000).toFixed(1), 'size (KB):', Math.round(mp4.bytes / 1024));
  expect(mp4.ms).toBeLessThan(30_000);
});

/** Start noting the time of every frame the window draws (see frameGaps). */
const watchFrames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __frames?: number[]; __framesOn?: boolean };
    w.__frames = [];
    w.__framesOn = true;
    const tick = (t: number) => {
      w.__frames!.push(t);
      if (w.__framesOn) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

/** Stop, and give the gaps between frames (ms), sorted. */
const frameGaps = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __frames?: number[]; __framesOn?: boolean };
    w.__framesOn = false;
    const f = w.__frames ?? [];
    return f
      .slice(1)
      .map((t, i) => t - f[i])
      .sort((a, b) => a - b);
  });

test('AI assistants: looking at a 1080p picture takes under 100 ms, a PNG of it under 300 ms, and calls never stall the window', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const clients: Client[] = [];
  try {
    const client = await connectStdio(h, clients);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const t0 = performance.now();
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError, `${name}: ${firstText(r)}`).toBeFalsy();
      return performance.now() - t0;
    };
    await setAssistants(h, { pace: 'instant' });
    await call('new_picture', { width: 1920, height: 1080, where: 'this', unsaved: 'discard' });
    // Something to look at: a sky, a few layers with shapes and strokes.
    await call('fill', { color: '#8cc8ff' });
    for (let i = 0; i < 4; i++) {
      await call('add_layer', { name: `Layer ${i + 2}` });
      await call('draw_shape', { shape: 'star-5', x: 200 + i * 400, y: 300, width: 300, height: 300, fill: '#ffcc33' });
      await call('brush_stroke', { points: [{ x: 100, y: 900 - i * 50 }, { x: 1800, y: 800 - i * 50 }], size: 30, color: '#335533' });
    }
    await call('get_picture_info');
    await call('get_picture_image', { maxSize: 2048 });
    await watchFrames(page);
    const looks: number[] = [];
    const pngs: number[] = [];
    for (let i = 0; i < 10; i++) {
      looks.push(await call('get_picture_info'));
      pngs.push(await call('get_picture_image', { maxSize: 2048 }));
    }
    const gaps = await frameGaps(page);
    const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const p95 = gaps[Math.floor(gaps.length * 0.95)];
    console.warn(`assistants at 1080p: picture info median ${median(looks).toFixed(0)} ms, full-size PNG median ${median(pngs).toFixed(0)} ms; window frame gaps p95 ${p95.toFixed(0)} ms, longest ${gaps[gaps.length - 1].toFixed(0)} ms over ${gaps.length} frames`);
    expect(median(looks)).toBeLessThan(100);
    expect(median(pngs)).toBeLessThan(300);
    // The window keeps drawing while the calls come in.
    expect(p95).toBeLessThan(34);
    expect(gaps[gaps.length - 1]).toBeLessThan(200);
  } finally {
    await Promise.all(clients.map((c) => c.close().catch(() => undefined)));
  }
});

test('AI assistants: a long stroke at the watch pace adds at most 1.5 s, and the window draws smoothly meanwhile', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const clients: Client[] = [];
  try {
    const client = await connectStdio(h, clients);
    await client.callTool({ name: 'new_picture', arguments: { width: 1920, height: 1080, where: 'this', unsaved: 'discard' } });
    const stroke = { points: Array.from({ length: 60 }, (_, i) => ({ x: 60 + i * 30, y: 540 + Math.sin(i / 4) * 300 })), size: 24, color: '#cc3333' };
    // A look first, so the times below are only the stroke's.
    await client.callTool({ name: 'get_picture_info', arguments: {} });
    await watchFrames(page);
    const t0 = performance.now();
    const r = await client.callTool({ name: 'brush_stroke', arguments: stroke });
    const watched = performance.now() - t0;
    const gaps = await frameGaps(page);
    expect(r.isError).toBeFalsy();
    await setAssistants(h, { pace: 'instant' });
    const t1 = performance.now();
    await client.callTool({ name: 'brush_stroke', arguments: { ...stroke, color: '#3333cc' } });
    const instant = performance.now() - t1;
    const p95 = gaps[Math.floor(gaps.length * 0.95)];
    console.warn(`assistants: a ${stroke.points.length}-point stroke watched in ${watched.toFixed(0)} ms, instantly in ${instant.toFixed(0)} ms; frame gaps meanwhile p95 ${p95.toFixed(0)} ms, longest ${gaps[gaps.length - 1].toFixed(0)} ms`);
    // The pace is about half a second, up to 1.5 s for long strokes.
    expect(watched).toBeLessThan(1500 + instant + 250);
    expect(watched).toBeGreaterThan(1000);
    expect(p95).toBeLessThan(34);
    expect(gaps[gaps.length - 1]).toBeLessThan(100);
  } finally {
    await Promise.all(clients.map((c) => c.close().catch(() => undefined)));
  }
});

/** Ten models at 1080p (spaceship-like hulls, tori, spheres and cones), crossing the picture as they turn, two with spinning parts. */
async function modelsScene(page: Page): Promise<string[]> {
  await newImage(page, 1920, 1080);
  return page.evaluate(() => {
    const t = window.__pigmentoTest!;
    t.setTimeline({ length: 48, fps: 24 });
    const shapes: [string, Record<string, number>][] = [
      ['box', { width: 160, height: 60, depth: 220 }],
      ['torus', { width: 200, height: 50, depth: 200, sides: 24, tubeSides: 12 }],
      ['sphere', { width: 150, height: 150, depth: 150, sides: 24, rings: 12 }],
      ['cone', { width: 120, height: 200, depth: 120, sides: 24 }],
      ['cylinder', { width: 100, height: 220, depth: 100, sides: 24 }],
    ];
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      const [shape, params] = shapes[i % shapes.length];
      const id = t.addModel(shape, params, i % 3 === 0)!;
      ids.push(id);
      const x = 160 + (i % 5) * 400;
      const y = 250 + Math.floor(i / 5) * 500;
      t.setPieceKey(id, 0, { x, y, tilt: -0.3, turn: i * 0.4 });
      t.setPieceKey(id, 47, { x: x + 120, y: y - 60, tilt: 0.2, turn: i * 0.4 + 3 });
    }
    return ids;
  });
}

test('models: the editor draws a 20,000-triangle model at 60 fps while its view turns', async () => {
  test.setTimeout(120_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const id = (await page.evaluate(() => window.__pigmentoTest!.addHeavyModel(20_000)))!;
  await page.evaluate((pid) => window.__pigmentoTest!.selectPiece(pid), id);
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('a');
  await page.locator('.optionsbar').getByRole('button', { name: 'Edit model' }).click();
  await expect(page.getByRole('tab', { name: 'Model' })).toBeVisible();
  await page.evaluate(() => window.__pigmentoTest!.editorDrawTimes(5));
  const times = (await page.evaluate(() => window.__pigmentoTest!.editorDrawTimes(120))).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const p95 = times[Math.floor(times.length * 0.95)];
  console.warn('model editor, 20,000 triangles, view draw (ms): median', median.toFixed(1), 'p95', p95.toFixed(1));
  expect(p95).toBeLessThan(16.7);
  // Turning it by dragging: the window keeps drawing at 60 fps.
  const host = (await page.locator('.canvas-host').boundingBox())!;
  await page.mouse.move(host.x + host.width / 2, host.y + host.height / 2);
  await watchFrames(page);
  await page.mouse.down({ button: 'right' });
  for (let i = 0; i < 60; i++) await page.mouse.move(host.x + host.width / 2 + i * 4, host.y + host.height / 2, { steps: 1 });
  await page.mouse.up({ button: 'right' });
  const gaps = await frameGaps(page);
  const gapMedian = gaps[Math.floor(gaps.length / 2)];
  console.warn('model editor, 20,000 triangles, turning: frame gap (ms) median', gapMedian.toFixed(1), 'frames', gaps.length);
  expect(gapMedian).toBeLessThan(17.5);
});

test('models: ten models at 1080p scrub in under 16 ms a frame and play at 24 fps', async () => {
  test.setTimeout(180_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  expect(await modelsScene(page)).toHaveLength(10);
  const frames = [...Array(48).keys(), 40, 3, 27, 11, 46, 0];
  await page.evaluate((f) => window.__pigmentoTest!.renderTimes(f), [1, 2, 3]);
  const times = (await page.evaluate((f) => window.__pigmentoTest!.renderTimes(f), frames)).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const p95 = times[Math.floor(times.length * 0.95)];
  console.warn('1080p, 10 models, frame draw (ms): median', median.toFixed(1), 'p95', p95.toFixed(1));
  expect(p95).toBeLessThan(16);
  const seen = await playTwoSeconds(page);
  console.warn('1080p, 10 models, 24 fps playback: frames shown in 2 s', seen);
  expect(seen).toBeGreaterThanOrEqual(44);
});

test('models: a 240-frame 1080p MP4 of ten models in under 30 s', async () => {
  test.setTimeout(180_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await modelsScene(page);
  await page.evaluate(() => window.__pigmentoTest!.setTimeline({ length: 240, fps: 24 }));
  const mp4 = await page.evaluate(() => window.__pigmentoTest!.encodeAnimation('mp4', 240));
  console.warn('240-frame 1920×1080 MP4 of 10 models (s):', (mp4.ms / 1000).toFixed(1), 'size (KB):', Math.round(mp4.bytes / 1024));
  expect(mp4.ms).toBeLessThan(30_000);
});
