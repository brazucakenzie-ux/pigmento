// The model editor (Milestone 9, Stop 9B): a model's own view over the canvas, its parts, and every change one undo step.
import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { clickDoc, launchApp, ready, tempFile, type AppHandle } from './harness';

let h: AppHandle;

test.beforeEach(async () => {
  h = await launchApp();
  await ready(h.page);
});

test.afterEach(async () => {
  expect(h.errors).toEqual([]);
  await h.close();
});

type Rgba = { r: number; g: number; b: number; a: number };
const same = (a: Rgba, b: Rgba) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 12;

/** Where a model point is on the page (the editor's view inside the canvas area). */
async function onPage(page: Page, x: number, y: number, z: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('.canvas-host').boundingBox())!;
  const p = (await page.evaluate(([px, py, pz]) => window.__pigmentoTest!.editorPoint(px, py, pz), [x, y, z] as const))!;
  return { x: box.x + p.x, y: box.y + p.y };
}

async function pixelAt(page: Page, x: number, y: number, z: number): Promise<Rgba> {
  const p = (await page.evaluate(([px, py, pz]) => window.__pigmentoTest!.editorPoint(px, py, pz), [x, y, z] as const))!;
  return page.evaluate(([sx, sy]) => window.__pigmentoTest!.editorPixel(sx, sy), [p.x, p.y] as const);
}

const editor = (page: Page) => page.evaluate(() => window.__pigmentoTest!.modelEditor());

test('Edit model opens the model editor over the canvas: the Model tab, its parts, a view to turn, slide and zoom; Esc goes back', async () => {
  const { page } = h;
  const id = await page.evaluate(() => window.__pigmentoTest!.addModel('box', { width: 200, height: 160, depth: 120 }));
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('a');
  await page.locator('.optionsbar').getByRole('button', { name: 'Edit model' }).click();

  // Only the Model tab; the parts list in the panels; the canvas is the editor's view.
  await expect(page.getByRole('tab', { name: 'Model' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Home' })).toHaveCount(0);
  await expect(page.getByRole('application', { name: /Model editor view/ })).toBeVisible();
  const parts = page.getByRole('list', { name: 'Parts' });
  await expect(parts.getByRole('button')).toHaveText(['box']);
  expect(await editor(page)).toMatchObject({ pieceId: id, view: 'perspective', selected: [] });
  const inPerspective = await pixelAt(page, 0, 0, 0);

  // Front: straight on, the box is its 200 × 160 front, and just past its sides is the background
  // (between the grid's lines, every 20 px).
  const ribbon = page.locator('.ribbon');
  await ribbon.getByRole('button', { name: 'Front' }).click();
  expect((await editor(page))!.view).toBe('front');
  await expect(ribbon.getByRole('button', { name: 'Front' })).toHaveAttribute('aria-pressed', 'true');
  const background = await pixelAt(page, 150, 130, 0);
  expect(same(inPerspective, background)).toBe(false);
  expect(same(await pixelAt(page, 90, 70, 0), background)).toBe(false);
  expect(same(await pixelAt(page, 110, 30, 0), background)).toBe(true);
  expect(same(await pixelAt(page, 30, 90, 0), background)).toBe(true);

  // Keys: 7 Top, 3 Side, 5 Perspective, 1 Front.
  for (const [key, view] of [['7', 'top'], ['3', 'side'], ['5', 'perspective'], ['1', 'front']] as const) {
    await page.keyboard.press(key);
    expect((await editor(page))!.view).toBe(view);
  }

  // Right-drag turns it (with perspective), middle-drag slides it, the wheel zooms.
  const mid = await onPage(page, 0, 0, 0);
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(mid.x + 80, mid.y + 30, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  const turned = (await editor(page))!;
  expect(turned.view).toBeNull();
  expect(turned.camera.ortho).toBe(false);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(mid.x + 40, mid.y, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  expect((await editor(page))!.camera.target).not.toEqual(turned.camera.target);
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await editor(page))!.camera.scale).toBeGreaterThan(turned.camera.scale * 1.5);
  // Fit brings it all back into view.
  await page.keyboard.press('f');
  expect((await editor(page))!.camera.target).toEqual([0, 0, 0]);

  // Clicking the box selects it, in the list too; clicking beside it doesn't.
  const at = await onPage(page, 0, 0, 0);
  await page.mouse.click(at.x, at.y);
  expect((await editor(page))!.selected).toHaveLength(1);
  await expect(parts.getByRole('button', { name: 'box' })).toHaveAttribute('aria-pressed', 'true');
  const box = (await page.locator('.canvas-host').boundingBox())!;
  await page.mouse.click(box.x + 10, box.y + 10);
  expect((await editor(page))!.selected).toEqual([]);

  // The picture's tools don't answer in the editor: B doesn't pick the brush.
  await page.keyboard.press('b');
  expect(await page.evaluate(() => window.__pigmentoTest!.tool())).toBe('animate');

  // Esc: back to the picture.
  await page.keyboard.press('Escape');
  expect(await editor(page)).toBeNull();
  await expect(page.getByRole('tab', { name: 'Home' })).toBeVisible();
  await expect(page.getByRole('application', { name: /Drawing canvas/ })).toBeVisible();
});

test('double-clicking a model opens its editor, Done goes back, and undo follows the picture', async () => {
  const { page } = h;
  await page.getByRole('tab', { name: 'Animate' }).click();
  await page.locator('.ribbon').getByRole('button', { name: 'Model…' }).click();
  await page.getByRole('dialog', { name: 'Make a model' }).getByRole('button', { name: 'Make' }).click();
  expect(await page.evaluate(() => window.__pigmentoTest!.tool())).toBe('plane');
  // Off the middle of the picture, where the Plane tool's vanishing point is.
  const p = await page.evaluate(() => window.__pigmentoTest!.docToScreen(600, 450));
  await page.mouse.dblclick(p.x, p.y);
  await expect.poll(() => editor(page)).not.toBeNull();
  await page.locator('.ribbon').getByRole('button', { name: 'Done' }).click();
  expect(await editor(page)).toBeNull();

  // Back in, undo works as in the picture: undoing the model itself leaves the editor.
  await page.mouse.dblclick(p.x, p.y);
  await expect.poll(() => editor(page)).not.toBeNull();
  await page.keyboard.press('Control+z');
  await expect.poll(() => editor(page)).toBeNull();
  expect((await page.evaluate(() => window.__pigmentoTest!.anim())).pieces).toHaveLength(0);
});

/** Open the editor on a new box model (from the Animate tool's options bar). */
async function editBox(page: Page): Promise<string> {
  const id = (await page.evaluate(() => window.__pigmentoTest!.addModel('box', { width: 100, height: 100, depth: 100 })))!;
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('a');
  await page.locator('.optionsbar').getByRole('button', { name: 'Edit model' }).click();
  await expect(page.getByRole('tab', { name: 'Model' })).toBeVisible();
  return id;
}

const steps = (page: Page) => page.locator('.history-list button').allTextContents();

test('parts: add from the library, place by numbers or with the gizmo, duplicate, rename, reshape and delete, each one undo step', async () => {
  const { page } = h;
  await editBox(page);
  const ribbon = page.locator('.ribbon');
  const parts = page.getByRole('list', { name: 'Parts' });
  const bar = page.locator('.optionsbar');

  // Add a cone: it's selected, in the list, and its numbers are in the options bar.
  await ribbon.getByRole('button', { name: 'Add part' }).click();
  await page.getByRole('menuitem', { name: 'Cone' }).click();
  await expect(parts.getByRole('button')).toHaveText(['box', 'Cone']);
  await expect(parts.getByRole('button', { name: 'Cone' })).toHaveAttribute('aria-pressed', 'true');
  expect(await steps(page)).toContain('Add part');

  // By numbers: X 160.
  await bar.getByRole('textbox', { name: 'X', exact: true }).fill('160');
  await bar.getByRole('textbox', { name: 'X', exact: true }).press('Enter');
  expect((await editor(page))!.part!.place.position[0]).toBe(160);
  expect(await steps(page)).toContain('Place part');

  // Its settings as a library shape: 5 sides.
  await bar.getByRole('textbox', { name: 'Sides' }).fill('5');
  await bar.getByRole('textbox', { name: 'Sides' }).press('Enter');
  expect((await editor(page))!.part!.shape!.params.sides).toBe(5);
  expect(await steps(page)).toContain('Change part');

  // With the gizmo, from the front: the X arrow drags it right, snapped to the 20 px grid.
  await page.keyboard.press('1');
  const g = (await page.evaluate(() => window.__pigmentoTest!.editorGizmo()))!;
  const box = (await page.locator('.canvas-host').boundingBox())!;
  const scale = (await editor(page))!.camera.scale;
  const from = { x: box.x + (g.centre.x + g.tips[0].x) / 2, y: box.y + g.centre.y };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 47 * scale, from.y, { steps: 6 });
  await page.mouse.up();
  expect((await editor(page))!.part!.place.position[0]).toBe(200);
  expect(await steps(page)).toContain('Move part');

  // E and R pick turning and scaling; W moving again.
  await page.keyboard.press('e');
  await expect(ribbon.getByRole('button', { name: 'Turn' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('r');
  await expect(ribbon.getByRole('button', { name: 'Scale' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('w');
  await expect(ribbon.getByRole('button', { name: 'Move' })).toHaveAttribute('aria-pressed', 'true');

  // Ctrl+D copies it a grid step over; F2 renames the copy; Delete takes it out.
  await page.keyboard.press('Control+d');
  await expect(parts.getByRole('button')).toHaveText(['box', 'Cone', 'Cone']);
  expect((await editor(page))!.part!.place.position[0]).toBe(220);
  await page.keyboard.press('F2');
  const name = parts.getByRole('textbox', { name: 'Part name' });
  await name.fill('Nose');
  await name.press('Enter');
  await expect(parts.getByRole('button')).toHaveText(['box', 'Cone', 'Nose']);
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Delete');
  await expect(parts.getByRole('button')).toHaveText(['box', 'Cone']);

  // The last part can't go.
  await parts.getByRole('button', { name: 'box' }).click();
  await parts.getByRole('button', { name: 'Cone' }).click({ modifiers: ['Shift'] });
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('.toast', { hasText: 'A model needs at least one part.' })).toBeVisible();

  // Every change was its own step, and they stay after Done.
  const all = await steps(page);
  for (const s of ['Add part', 'Place part', 'Change part', 'Move part', 'Duplicate part', 'Rename part', 'Delete part']) expect(all).toContain(s);
  await page.keyboard.press('Control+z');
  await expect(parts.getByRole('button')).toHaveText(['box', 'Cone', 'Nose']);
  await page.keyboard.press('Escape');
  expect(await editor(page)).toBeNull();
  expect(await steps(page)).toEqual(all);
});

test('profiles: an outline clicked out is extruded, and a pen path from the picture spun, each a part in one step', async () => {
  const { page } = h;
  // A half-outline drawn with the Pen on a shape layer first: the profile of a nose cone.
  await page.getByRole('tab', { name: 'Shapes' }).click();
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  await page.getByRole('radio', { name: 'Shape layer (stays editable)' }).click();
  await clickDoc(page, 300, 200);
  await clickDoc(page, 360, 320);
  await clickDoc(page, 300, 440);
  await page.keyboard.press('Enter');
  await editBox(page);
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  const parts = page.getByRole('list', { name: 'Parts' });

  // Extrude: the view goes straight on, and four clicks on the grid make the outline.
  await ribbon.getByRole('button', { name: 'Extrude' }).click();
  expect((await editor(page))!.view).toBe('front');
  for (const [u, v] of [[-100, -20], [100, -20], [100, 20], [-100, 20]]) {
    const p = await onPage(page, u, v, 0);
    await page.mouse.click(p.x, p.y);
  }
  expect((await editor(page))!.draft).toMatchObject({ kind: 'extrude', points: 4, ready: true });
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Enter');
  await expect(parts.getByRole('button')).toHaveText(['box', 'Extrusion']);
  expect(await steps(page)).toContain('Extrude');
  // Its thickness, afterwards.
  await bar.getByRole('textbox', { name: 'Thickness' }).fill('40');
  await bar.getByRole('textbox', { name: 'Thickness' }).press('Enter');
  expect(await steps(page)).toContain('Change part');

  // Spin: the pen path from the picture, against the upright axis.
  await ribbon.getByRole('button', { name: 'Spin' }).click();
  await bar.getByRole('combobox', { name: 'Outline' }).selectOption({ index: 1 });
  expect((await editor(page))!.draft).toMatchObject({ kind: 'spin', ready: true });
  await bar.getByRole('textbox', { name: 'Sides' }).fill('7');
  await bar.getByRole('textbox', { name: 'Sides' }).press('Enter');
  await bar.getByRole('button', { name: 'Make' }).click();
  await expect(parts.getByRole('button')).toHaveText(['box', 'Extrusion', 'Spun part']);
  expect(await steps(page)).toContain('Spin');
  // The spun part stands on the axis: as wide as twice the path's reach from it (60 px each way).
  const nose = (await editor(page))!.part!;
  expect(nose.place.position[0]).toBe(0);
  const right = await pixelAt(page, 50, nose.place.position[1], 0);
  const left = await pixelAt(page, -50, nose.place.position[1], 0);
  const background = await pixelAt(page, 150, 130, 0);
  expect(same(right, background)).toBe(false);
  expect(same(left, background)).toBe(false);
});

test('mirror follows its part live; parts take a colour; the model’s ink goes on with its width', async () => {
  const { page } = h;
  await editBox(page);
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  const field = async (name: string, value: string) => {
    await bar.getByRole('textbox', { name, exact: true }).fill(value);
    await bar.getByRole('textbox', { name, exact: true }).press('Enter');
  };
  // From the front, the whole model in view; a small box out to the right, mirrored to the left.
  await page.keyboard.press('1');
  await page.keyboard.press('f');
  await ribbon.getByRole('button', { name: 'Add part' }).click();
  await page.getByRole('menuitem', { name: 'Box' }).click();
  for (const [name, v] of [['Width', '40'], ['Height', '40'], ['Depth', '40'], ['X', '130']]) await field(name, v);
  // Off the grid's lines and axes.
  const background = await pixelAt(page, 70, 70, 0);
  expect(same(await pixelAt(page, -130, 10, 0), background)).toBe(true);
  await ribbon.getByRole('button', { name: 'Mirror', exact: true }).click();
  await expect(ribbon.getByRole('button', { name: 'Mirror', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(same(await pixelAt(page, -130, 10, 0), background)).toBe(false);
  // Moved, its copy goes the other way.
  await field('X', '170');
  expect(same(await pixelAt(page, -170, 10, 0), background)).toBe(false);
  expect(same(await pixelAt(page, -130, 10, 0), background)).toBe(true);
  expect(await steps(page)).toContain('Mirror part');

  // Its colour: colour 1 (black) from the swatch's popover.
  const before = await pixelAt(page, 170, 10, 0);
  await bar.getByRole('button', { name: /^Colour: / }).click();
  await page.getByRole('button', { name: 'Use colour 1' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await pixelAt(page, 170, 10, 0)).r).toBeLessThan(before.r - 60);
  expect(await steps(page)).toContain('Part colour');

  // Ink, with nothing selected: its width in the options bar.
  const box = (await page.locator('.canvas-host').boundingBox())!;
  await page.mouse.click(box.x + 8, box.y + 8);
  await ribbon.getByRole('button', { name: 'Ink' }).click();
  await expect(ribbon.getByRole('button', { name: 'Ink' })).toHaveAttribute('aria-pressed', 'true');
  await field('Ink width', '6');
  expect((await page.evaluate(() => window.__pigmentoTest!.modelEditor()))).not.toBeNull();
  expect((await steps(page)).filter((s) => s === 'Ink outline')).toHaveLength(2);
});

test('moving parts: a spinning one and a keyed one, rows in the timeline, posed in the picture', async () => {
  const { page } = h;
  await editBox(page);
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  const field = async (name: string, value: string) => {
    await bar.getByRole('textbox', { name, exact: true }).fill(value);
    await bar.getByRole('textbox', { name, exact: true }).press('Enter');
  };
  const timeline = page.getByRole('region', { name: 'Timeline' });
  await expect(timeline).toBeHidden();
  await page.evaluate(() => window.__pigmentoTest!.setFrame(0));

  // A thin blade in front of the box, spinning twice a second round its own z.
  await ribbon.getByRole('button', { name: 'Add part' }).click();
  await page.getByRole('menuitem', { name: 'Box' }).click();
  for (const [name, v] of [['Width', '160'], ['Height', '16'], ['Depth', '8'], ['Z', '-70']]) await field(name, v);
  await bar.getByRole('button', { name: 'Spin' }).click();
  await page.getByRole('textbox', { name: 'Spin speed' }).fill('2');
  await page.getByRole('textbox', { name: 'Spin speed' }).press('Enter');
  await page.keyboard.press('Escape');
  expect((await editor(page))!.part!.spin.spin).toBe(2);
  // A part that moves brings up the timeline.
  await expect(timeline).toBeVisible();
  expect(await steps(page)).toContain('Part spin');

  // Its pivot moved to its left end: it stays where it is.
  const was = (await editor(page))!.part!.place.position;
  await field('Pivot X', '-80');
  const now = (await editor(page))!.part!.place.position;
  expect(now[0]).toBeCloseTo(was[0] - 80, 6);
  expect(await steps(page)).toContain('Part pivot');

  // The box keyed at frame 1 and, moved, at frame 13.
  await page.getByRole('list', { name: 'Parts' }).getByRole('button', { name: 'box', exact: true }).click();
  await bar.getByRole('button', { name: 'Key part' }).click();
  await expect(bar.getByRole('button', { name: 'Keyed at this frame' })).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.__pigmentoTest!.setFrame(12));
  await field('X', '100');
  expect((await editor(page))!.part!.keyed).toBe(true);
  await page.evaluate(() => window.__pigmentoTest!.setFrame(6));
  await expect.poll(async () => (await editor(page))!.part!.place.position[0]).toBeCloseTo(50, 6);

  // Rows under the model in the timeline: the box with its two keys, the blade spinning.
  await expect(timeline).toContainText('Model 1: box');
  await expect(timeline).toContainText('Model 1: Box (spins)');
  await expect(page.locator('.tl-part-row').first().locator('button')).toHaveCount(2);

  // In the picture, the blade turns between frames.
  await page.keyboard.press('Escape');
  const look = (f: number) =>
    page.evaluate((frame) => {
      const c = window.__pigmentoTest!.exportFrameCanvas(frame);
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4 * 97) sum = (sum * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) % 1000003;
      return sum;
    }, f);
  expect(await look(0)).not.toBe(await look(2));
});

test('polygons: Tab edits a part’s points, edges and faces; click, Shift, box, X-ray and select all; Esc back out', async () => {
  const { page } = h;
  await editBox(page);
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  await page.keyboard.press('1');
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Tab');
  await expect(ribbon.getByRole('button', { name: 'Edit polygons' })).toHaveAttribute('aria-pressed', 'true');
  await expect(ribbon.getByRole('button', { name: 'Faces', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.statusbar')).toContainText('Alt+click for a loop');

  // Alt+click on the front face, nearer its right side: the ring of faces round the box across that side.
  const nearRight = await onPage(page, 30, 0, -50);
  await page.keyboard.down('Alt');
  await page.mouse.click(nearRight.x, nearRight.y);
  await page.keyboard.up('Alt');
  await expect(bar).toContainText('Faces selected: 4');
  // The face in front, clicked (off its middle, where the ring's gizmo now is).
  const mid = await onPage(page, -30, -30, -50);
  await page.mouse.click(mid.x, mid.y);
  await expect(bar).toContainText('Faces selected: 1');
  // As points: its four corners.
  await page.keyboard.press('Alt+1');
  await expect(ribbon.getByRole('button', { name: 'Points' })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar).toContainText('Points selected: 4');
  // A box round all of it: the four in front (the four behind don't show) — or all eight in X-ray.
  const a = await onPage(page, -80, -80, 0);
  const b = await onPage(page, 80, 80, 0);
  const boxAll = async () => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
  };
  await page.mouse.click(a.x - 30, a.y - 30);
  await expect(bar).toContainText('Points selected: 0');
  await boxAll();
  await expect(bar).toContainText('Points selected: 4');
  await page.keyboard.press('Alt+z');
  await expect(ribbon.getByRole('button', { name: 'X-ray' })).toHaveAttribute('aria-pressed', 'true');
  await boxAll();
  await expect(bar).toContainText('Points selected: 8');
  // Ctrl+A: none when all are selected, all again after.
  await page.keyboard.press('Control+a');
  await expect(bar).toContainText('Points selected: 0');
  await page.keyboard.press('Control+a');
  await expect(bar).toContainText('Points selected: 8');
  // Edges: those the points make.
  await page.keyboard.press('Alt+2');
  await expect(bar).toContainText('Edges selected: 12');

  // Esc: back to parts, then out of the editor.
  await page.keyboard.press('Escape');
  await expect(ribbon.getByRole('button', { name: 'Edit polygons' })).toHaveAttribute('aria-pressed', 'false');
  expect(await editor(page)).not.toBeNull();
  await page.keyboard.press('Escape');
  expect(await editor(page)).toBeNull();
});

test('polygons: the gizmo, numbers and arrow keys move what’s selected, each one step; the part becomes a plain mesh', async () => {
  const { page } = h;
  await editBox(page);
  const bar = page.locator('.optionsbar');
  await page.keyboard.press('1');
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Tab');
  const mid = await onPage(page, 0, 0, -50);
  await page.mouse.click(mid.x, mid.y);
  await expect(bar).toContainText('Faces selected: 1');
  await expect(bar.getByRole('textbox', { name: 'Middle X' })).toHaveValue('0.0');

  // The gizmo's X arrow drags the face right, snapped to the grid.
  const g = (await page.evaluate(() => window.__pigmentoTest!.editorGizmo()))!;
  const box = (await page.locator('.canvas-host').boundingBox())!;
  const scale = (await editor(page))!.camera.scale;
  const from = { x: box.x + (g.centre.x + g.tips[0].x) / 2, y: box.y + g.centre.y };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 38 * scale, from.y, { steps: 6 });
  await page.mouse.up();
  await expect(bar.getByRole('textbox', { name: 'Middle X' })).toHaveValue('40.0');
  expect(await steps(page)).toContain('Move points');

  // By numbers, and by the arrows (a grid step).
  await bar.getByRole('textbox', { name: 'Middle Y' }).fill('-10');
  await bar.getByRole('textbox', { name: 'Middle Y' }).press('Enter');
  await expect(bar.getByRole('textbox', { name: 'Middle Y' })).toHaveValue('-10.0');
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('ArrowRight');
  await expect(bar.getByRole('textbox', { name: 'Middle X' })).toHaveValue('60.0');

  // Back to parts: no library sizes any more (a plain mesh), and undo brings them back.
  await page.keyboard.press('Tab');
  await expect(bar.getByRole('textbox', { name: 'Width' })).toHaveCount(0);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await expect(bar.getByRole('textbox', { name: 'Width' })).toHaveValue('100');
});

test('polygon operations: apply at once, adjust in place, each one step; a closed mesh stays closed', async () => {
  const { page } = h;
  await editBox(page);
  const bar = page.locator('.optionsbar');
  const mesh = () => page.evaluate(() => window.__pigmentoTest!.editorMesh());
  await page.keyboard.press('7');
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Tab');
  // From above: the top face (y = −50) in the middle.
  const topMid = await onPage(page, 0, -50, 0);
  await page.mouse.click(topMid.x, topMid.y);
  await expect(bar).toContainText('Faces selected: 1');

  // Extrude, then another distance in place of its step.
  await page.keyboard.press('Control+e');
  expect(await mesh()).toMatchObject({ faces: 10, open: 0 });
  await expect(bar.getByRole('textbox', { name: 'Distance' })).toHaveValue('20.0');
  await bar.getByRole('textbox', { name: 'Distance' }).fill('35');
  await bar.getByRole('textbox', { name: 'Distance' }).press('Enter');
  expect((await steps(page)).filter((s) => s === 'Extrude faces')).toHaveLength(1);

  // Inset and bevel the same face; flip it and back.
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('i');
  expect(await mesh()).toMatchObject({ faces: 14, open: 0 });
  await page.keyboard.press('Control+b');
  expect(await mesh()).toMatchObject({ open: 0 });
  for (const label of ['Inset faces', 'Bevel']) expect(await steps(page)).toContain(label);
  await page.keyboard.press('Shift+n');
  expect((await mesh())!.open).toBeGreaterThan(0);
  await page.keyboard.press('Shift+n');
  expect((await mesh())!.open).toBe(0);

  // Triangulate, delete a face (a hole), fill it again.
  const before = (await mesh())!.faces;
  await page.keyboard.press('Control+t');
  expect((await mesh())!.faces).toBeGreaterThan(before);
  await page.keyboard.press('x');
  expect((await mesh())!.open).toBeGreaterThan(0);
  await page.keyboard.press('Alt+1');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Alt+f');
  expect((await mesh())!.open).toBe(0);
  for (const label of ['Flip faces', 'Triangulate', 'Delete', 'Fill']) expect(await steps(page)).toContain(label);

  // An operation with nothing to work on says why.
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+r');
  await expect(page.locator('.toast', { hasText: 'Select an edge to cut across' })).toBeVisible();
});

test('faces’ colours: a colour for the selected faces, back to the part’s, and Same colour selecting them', async () => {
  const { page } = h;
  await editBox(page);
  const bar = page.locator('.optionsbar');
  await page.keyboard.press('1');
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Tab');
  const front = await onPage(page, -30, -30, -50);
  await page.mouse.click(front.x, front.y);
  await expect(bar).toContainText('Faces selected: 1');

  // Colour 1 (black) for it, one step.
  await bar.getByRole('button', { name: /^Face colour: / }).click();
  await page.getByRole('button', { name: 'Use colour 1' }).click();
  await page.keyboard.press('Escape');
  expect(await steps(page)).toContain('Face colour');
  await expect(bar.getByRole('button', { name: /^Face colour: #000000/ })).toBeVisible();

  // All faces, then Same colour (Shift+G) from the black one: just that one.
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Control+a');
  await expect(bar).toContainText('Faces selected: 6');
  await page.mouse.click(front.x, front.y);
  await page.keyboard.press('Shift+g');
  await expect(bar).toContainText('Faces selected: 1');

  // Back to the part's colour.
  await bar.getByRole('button', { name: 'Part’s colour' }).click();
  await expect(bar.getByRole('button', { name: /^Face colour: #000000/ })).toHaveCount(0);
  expect((await steps(page)).filter((s) => s === 'Face colour')).toHaveLength(2);
});

test('painting: strokes land where the faces show, erase back to the colour, fill whole faces, stay on selected faces, and are saved', async () => {
  const { page, app } = h;
  // Colour 1 blue.
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #1E88E5/ }).click();
  const id = await editBox(page);
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  const paint = () => page.evaluate((pid) => window.__pigmentoTest!.modelPaint(pid), id);
  const blue = (c: Rgba) => c.b > c.r + 60;
  const red = (c: Rgba) => c.r > c.b + 60;
  const drag = async (from: [number, number, number], to: [number, number, number]) => {
    const a = await onPage(page, ...from);
    const b = await onPage(page, ...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await page.mouse.up();
  };
  // Paint (P) from the front, with the Brush's options in the options bar.
  const key = async (k: string) => {
    await page.locator('.canvas-host').focus();
    await page.keyboard.press(k);
  };
  await key('1');
  await key('p');
  await expect(ribbon.getByRole('button', { name: 'Paint', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // The Brush's size, set here, paints here.
  const size = bar.getByRole('textbox', { name: 'Size' });
  await size.fill('24');
  await size.press('Enter');
  await expect(bar.getByRole('combobox', { name: 'Texture' })).toHaveValue('512');
  expect(await paint()).toEqual([{ size: null, painted: 0 }]);
  await drag([-35, 0, -50], [35, 0, -50]);
  expect(await steps(page)).toContain('Paint');
  expect(blue(await pixelAt(page, 0, 0, -50))).toBe(true);
  expect(red(await pixelAt(page, 0, 35, -50))).toBe(true);
  const [first] = (await paint())!;
  expect(first.size).toBe(512);
  expect(first.painted).toBeGreaterThan(200);

  // Erase paint (Shift+P) shows the face's own colour again.
  await key('Shift+p');
  await drag([-35, 0, -50], [35, 0, -50]);
  expect(await steps(page)).toContain('Erase paint');
  expect(red(await pixelAt(page, 0, 0, -50))).toBe(true);

  // Fill faces (Alt+P): the face clicked, all of it.
  await key('Alt+p');
  const c = await onPage(page, 20, 20, -50);
  await page.mouse.click(c.x, c.y);
  expect(await steps(page)).toContain('Fill faces');
  for (const [x, y] of [[-44, -44], [44, 44], [0, 0]]) expect(blue(await pixelAt(page, x, y, -50))).toBe(true);
  await key('Control+z');
  expect(red(await pixelAt(page, 0, 0, -50))).toBe(true);

  // With the top face selected (seen from the corner), a stroke across the front and top paints only the top.
  await key('Escape');
  expect((await editor(page))!.paint).toBeNull();
  await key('5');
  await key('Tab');
  await key('Alt+3');
  const top = await onPage(page, 0, -50, 0);
  await page.mouse.click(top.x, top.y);
  await expect(bar).toContainText('Faces selected: 1');
  await key('p');
  await expect(bar).toContainText('Painting only the selected faces');
  await drag([0, 10, -50], [0, -50, 0]);
  expect(blue(await pixelAt(page, 0, -50, 0))).toBe(true);
  expect(red(await pixelAt(page, 0, 10, -50))).toBe(true);
  await expect(bar).toContainText('Painting only the selected faces');

  // A bigger texture keeps the paint, scaled.
  await key('Escape');
  await key('Escape');
  await key('p');
  const before = (await paint())![0].painted;
  await bar.getByRole('combobox', { name: 'Texture' }).selectOption('1024');
  expect(await steps(page)).toContain('Texture size');
  const after = (await paint())![0];
  expect(after.size).toBe(1024);
  expect(after.painted).toBeGreaterThan(before * 3);
  expect(blue(await pixelAt(page, 0, -50, 0))).toBe(true);

  // Saved and opened again: the same paint.
  const file = tempFile('painted.pigm');
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as typeof dialog.showSaveDialog;
  }, file);
  await key('Escape');
  await key('Control+Shift+s');
  await expect.poll(() => existsSync(file)).toBe(true);
  await page.evaluate((f) => window.__pigmentoTest!.openPath(f), file);
  await expect.poll(() => page.evaluate(() => window.__pigmentoTest!.history().length)).toBe(0);
  const pid = (await page.evaluate(() => window.__pigmentoTest!.anim())).pieces[0].id;
  expect(await page.evaluate((p) => window.__pigmentoTest!.modelPaint(p), pid)).toEqual([after]);
});

test('the texture flat: the view splits, painting either half shows on both, the faces’ colours under the paint', async () => {
  const { page } = h;
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #1E88E5/ }).click();
  const id = await editBox(page);
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  const host = (await page.locator('.canvas-host').boundingBox())!;
  const blue = (c: Rgba) => c.b > c.r + 60;
  const red = (c: Rgba) => c.r > c.b + 60;
  const key = async (k: string) => {
    await page.locator('.canvas-host').focus();
    await page.keyboard.press(k);
  };
  // A model point's place on the flat texture, on the page and as a pixel.
  const flatAt = async (x: number, y: number, z: number) => {
    const uv = (await page.evaluate(([a, b, c]) => window.__pigmentoTest!.editorUvAt(a, b, c), [x, y, z] as const))!;
    const p = (await page.evaluate(([u, v]) => window.__pigmentoTest!.editorFlatPoint(u, v), uv))!;
    return { x: host.x + p.x, y: host.y + p.y, view: p };
  };
  const flatPixel = async (x: number, y: number, z: number) => {
    const p = (await flatAt(x, y, z)).view;
    return page.evaluate(([a, b]) => window.__pigmentoTest!.editorPixel(a, b), [p.x, p.y] as const);
  };
  const drag = async (a: { x: number; y: number }, b: { x: number; y: number }) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await page.mouse.up();
  };

  // Flat texture (U): the model moves to the right half, its texture lies on the left with the faces' colours.
  await key('1');
  await key('u');
  await expect(ribbon.getByRole('button', { name: 'Flat texture' })).toHaveAttribute('aria-pressed', 'true');
  expect((await editor(page))!.flat).toBe(true);
  const front = await onPage(page, 0, 0, -50);
  expect(front.x - host.x).toBeGreaterThan(host.width / 2);
  expect(red(await pixelAt(page, 0, 0, -50))).toBe(true);
  expect((await flatAt(0, 0, -50)).x - host.x).toBeLessThan(host.width / 2);
  expect(red(await flatPixel(0, 0, -50))).toBe(true);

  // Painted flat, across the front face's place: the model shows it, live and after.
  await key('p');
  const size = bar.getByRole('textbox', { name: 'Size' });
  await size.fill('16');
  await size.press('Enter');
  await drag(await flatAt(-35, 0, -50), await flatAt(35, 0, -50));
  expect(await steps(page)).toContain('Paint');
  expect(blue(await flatPixel(0, 0, -50))).toBe(true);
  expect(blue(await pixelAt(page, 0, 0, -50))).toBe(true);
  expect(red(await pixelAt(page, 0, 30, -50))).toBe(true);

  // Painted on the model: the flat texture shows it.
  await drag(await onPage(page, -35, 30, -50), await onPage(page, 35, 30, -50));
  expect(blue(await flatPixel(0, 30, -50))).toBe(true);
  expect(red(await flatPixel(0, -30, -50))).toBe(true);

  // Filling the top face's place flat: the model's top is filled, seen from the corner.
  await key('Alt+p');
  const top = await flatAt(0, -50, 0);
  await page.mouse.click(top.x, top.y);
  expect(await steps(page)).toContain('Fill faces');
  await key('5');
  expect(blue(await pixelAt(page, 20, -50, 20))).toBe(true);
  const painted = (await page.evaluate((pid) => window.__pigmentoTest!.modelPaint(pid), id))![0].painted;
  expect(painted).toBeGreaterThan(1000);

  // The wheel zooms the flat texture about the pointer; the model stays put.
  const before = await flatAt(0, 0, -50);
  const modelBefore = await onPage(page, 0, 0, -50);
  await page.mouse.move(host.x + 40, host.y + 40);
  await page.mouse.wheel(0, -300);
  const after = await flatAt(0, 0, -50);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(20);
  expect(await onPage(page, 0, 0, -50)).toEqual(modelBefore);

  // U again: the model has the whole view back.
  await key('u');
  expect((await editor(page))!.flat).toBe(false);
  expect(await page.evaluate(() => window.__pigmentoTest!.editorFlatPoint(0.5, 0.5))).toBeNull();
});

test('painting with an airbrush: held still, it keeps spraying, as on the picture', async () => {
  const { page } = h;
  await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #1E88E5/ }).click();
  await editBox(page);
  const bar = page.locator('.optionsbar');
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('1');
  await page.keyboard.press('p');
  await bar.locator('.brush-pick').click();
  const lib = page.getByRole('dialog', { name: 'Brushes' });
  await lib.getByRole('searchbox', { name: 'Search brushes' }).fill('airbrush');
  await lib.getByRole('listbox', { name: 'Brushes' }).getByRole('option', { name: 'Airbrush', exact: true }).click();
  await expect(bar.locator('.brush-pick')).toContainText('Airbrush');
  const blueness = async (x: number, y: number) => {
    const c = await pixelAt(page, x, y, -50);
    return c.b - c.r;
  };
  // A quick press, then a long one held still.
  const quick = await onPage(page, -25, -25, -50);
  await page.mouse.move(quick.x, quick.y);
  await page.mouse.down();
  await page.mouse.up();
  const held = await onPage(page, 25, 25, -50);
  await page.mouse.move(held.x, held.y);
  await page.mouse.down();
  await page.waitForTimeout(1200);
  await page.mouse.up();
  expect((await steps(page)).filter((s) => s === 'Paint')).toHaveLength(2);
  expect(await blueness(25, 25)).toBeGreaterThan((await blueness(-25, -25)) + 40);
});
