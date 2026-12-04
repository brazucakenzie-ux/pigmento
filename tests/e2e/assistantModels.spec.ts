// AI assistants, Stop 9E: making and editing 3D models (parts, faces, colours, painting), seeing
// them from any side, and exporting and importing them, through an MCP client.
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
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

const dark = (p: Pixel) => p.a > 200 && Math.max(p.r, p.g, p.b) < 70;
const whitish = (p: Pixel) => p.a > 200 && Math.min(p.r, p.g, p.b) > 150;
const reddish = (p: Pixel) => p.a > 200 && p.r > p.b + 60;
type Part = { id: string; name: string; faces: number; color: string; mirror: boolean; texture: number | null };

test('an assistant makes a model, builds and paints it, sees it from two sides, exports and imports it', async () => {
  const { page } = h;
  const client = await connectStdio(h, clients);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { ok: !r.isError, text: firstText(r), data: r.structuredContent as Record<string, unknown> | undefined, raw: r };
  };
  const look = async (model: string, view: string, points: { x: number; y: number }[]) => {
    const r = await call('get_picture_image', { model, view, maxSize: 512 });
    expect(r.ok).toBe(true);
    return (await decode(h, imageOf(r.raw)!.data!, points)).pixels;
  };

  // A red box, as a model piece.
  const made = await call('make_model', { shape: 'box', params: { width: 100, height: 60, depth: 140 }, color: '#d7263d', name: 'Ship' });
  expect(made.text).toMatch(/^Made the model “Ship”/);
  const ship = made.data!.model as string;

  // Its nose pulled out, wings (mirrored), its top filled white, a black stripe painted on its nose from the front.
  const edit = await call('edit_model', {
    model: ship,
    changes: [
      { do: 'faces', part: 'Ship', faces: 'front', op: 'extrude', amount: 30 },
      { do: 'add_part', shape: 'wedge', name: 'Wing', params: { width: 80, height: 10, depth: 60 }, position: [90, 10, 0], mirror: true, color: '#1e88e5' },
      { do: 'fill', part: 'Ship', faces: 'top', color: '#ffffff' },
      { do: 'paint', view: 'front', stroke: [[-30, 0, -100], [30, 0, -100]], size: 14, color: '#000000' },
    ],
  });
  expect(edit.ok, edit.text).toBe(true);
  const parts = edit.data!.parts as Part[];
  expect(parts.map((p) => [p.name, p.mirror])).toEqual([['Ship', false], ['Wing', true]]);
  expect(parts[0].faces).toBe(10);
  expect(parts[0].texture).toBe(512);

  // From the front: the stripe across the middle, red above and below; from above: white.
  const [mid, below] = await look(ship, 'front', [{ x: 256, y: 256 }, { x: 256, y: 290 }]);
  expect(dark(mid)).toBe(true);
  expect(reddish(below)).toBe(true);
  const [top] = await look(ship, 'top', [{ x: 256, y: 256 }]);
  expect(whitish(top)).toBe(true);
  const steps = await page.locator('.history-list button').allTextContents();
  expect(steps.slice(-2)).toEqual(['Assistant: Make model', 'Assistant: Edit model']);

  // A mistake changes nothing and says what there is.
  const wrong = await call('edit_model', { model: ship, changes: [{ do: 'set_part', part: 'Ship', color: '#00ff00' }, { do: 'faces', part: 'Tail', faces: 'all', op: 'flip' }] });
  expect(wrong.ok).toBe(false);
  expect(wrong.text).toContain('Change 2 (faces): There’s no part Tail. The parts are');
  expect(await page.locator('.history-list button').allTextContents()).toEqual(steps);

  // Exported as .glb (valid glTF), and imported back with open_file.
  const out = tempFile('assistant-ship.glb');
  const exported = await call('export_image', { path: out, model: ship });
  expect(exported.ok, exported.text).toBe(true);
  expect(existsSync(out)).toBe(true);
  const report = await validator.validateBytes(new Uint8Array(readFileSync(out)));
  expect(report.issues.messages.filter((m) => m.severity <= 1)).toEqual([]);
  const opened = await call('open_file', { path: out });
  expect(opened.ok, opened.text).toBe(true);
  expect(opened.text).toMatch(/^Added assistant-ship\.glb to the picture as the model “assistant-ship”/);
  const info = (await call('get_picture_info')).data as { animation: { pieces: { id: string; kind: string; parts?: { name: string; mirror: boolean; painted: boolean }[] }[] } };
  const models = info.animation.pieces.filter((p) => p.kind === 'model');
  expect(models).toHaveLength(2);
  expect(models[1].parts!.map((p) => [p.name, p.mirror, p.painted])).toEqual([['Ship', false, true], ['Wing', true, false]]);
});
