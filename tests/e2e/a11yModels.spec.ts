// Stop 9F: the model editor, its panels and dialogs meet WCAG 2.1 AA in light, dark and high contrast
// (axe), and every editor action works by keyboard.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, ready, type AppHandle } from './harness';

let h: AppHandle;

test.afterEach(async () => {
  if (!h) return;
  expect(h.errors).toEqual([]);
  await h.close();
  h = undefined as unknown as AppHandle;
});

const axeSource = readFileSync(createRequire(__filename).resolve('axe-core/axe.min.js'), 'utf8');

interface Finding {
  where: string;
  rule: string;
  impact: string;
  help: string;
  targets: string[];
}

async function audit(page: Page, where: string, include?: string): Promise<Finding[]> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axeSource);
  await page.waitForTimeout(120);
  const found = await page.evaluate(async (sel) => {
    const axe = (window as unknown as { axe: { run(ctx: unknown, opts: unknown): Promise<{ violations: { id: string; impact: string; help: string; nodes: { target: string[] }[] }[] }> } }).axe;
    const res = await axe.run(sel ? { include: [[sel]] } : document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.map((v) => ({ rule: v.id, impact: v.impact, help: v.help, targets: v.nodes.slice(0, 4).map((n) => n.target.join(' ')) }));
  }, include ?? null);
  return found.map((f) => ({ where, ...f }));
}

async function theme(page: Page, family: string | null, mode: 'Light' | 'Dark'): Promise<void> {
  await page.getByRole('tab', { name: 'View' }).click();
  if (family) {
    await page.locator('.ribbon').getByRole('button', { name: /^Theme/ }).click();
    await page.getByRole('menuitemradio', { name: family }).click();
  }
  await page.locator('.ribbon').getByRole('button', { name: mode, exact: true }).click();
  await page.waitForTimeout(150);
}

const editor = (page: Page) => page.evaluate(() => window.__pigmentoTest!.modelEditor());

test('the model editor, its panels, popovers and the Model dialog meet WCAG 2.1 AA in light, dark and high-contrast themes', async () => {
  test.setTimeout(300_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const findings: Finding[] = [];
  const ribbon = page.locator('.ribbon');
  const bar = page.locator('.optionsbar');
  await page.evaluate(() => window.__pigmentoTest!.addModel('box', { width: 100, height: 100, depth: 100 }));
  const key = async (k: string) => {
    await page.locator('.canvas-host').focus();
    await page.keyboard.press(k);
  };
  let first = true;
  for (const [family, mode] of [
    [null, 'Light'],
    [null, 'Dark'],
    ['High contrast', 'Dark'],
  ] as const) {
    await theme(page, family, mode);
    const label = `${family ?? 'Pigmento'} ${mode}`;
    // Outside the editor: the Make a model dialog and a model's options.
    await page.getByRole('tab', { name: 'Animate' }).click();
    await ribbon.getByRole('button', { name: 'Model…' }).click();
    await expect(page.locator('dialog[open]')).toBeVisible();
    findings.push(...(await audit(page, `${label} · Make a model`, 'dialog[open]')));
    await page.keyboard.press('Escape');
    await key('a');
    await expect(bar.getByRole('button', { name: 'Edit model' })).toBeVisible();
    findings.push(...(await audit(page, `${label} · model options`, '.optionsbar')));
    // In the editor: parts (a spinning one, for its timeline row), the colour popover, the parts list.
    await bar.getByRole('button', { name: 'Edit model' }).click();
    await expect(page.getByRole('tab', { name: 'Model' })).toBeVisible();
    if (first) {
      await ribbon.getByRole('button', { name: 'Add part' }).click();
      await page.getByRole('menuitem', { name: 'Cone' }).click();
      await bar.getByRole('button', { name: 'Spin' }).click();
      await page.getByRole('textbox', { name: 'Spin speed' }).fill('1');
      await page.getByRole('textbox', { name: 'Spin speed' }).press('Enter');
      await page.keyboard.press('Escape');
      first = false;
    }
    await page.getByRole('list', { name: 'Parts' }).getByRole('button').first().click();
    findings.push(...(await audit(page, `${label} · Model tab`, '.ribbon')), ...(await audit(page, `${label} · part options`, '.optionsbar')), ...(await audit(page, `${label} · parts panel`, '.sidepanel')));
    await bar.getByRole('button', { name: /^Colour: / }).click();
    await expect(page.locator('.opt-popover').filter({ visible: true })).toHaveCount(1);
    findings.push(...(await audit(page, `${label} · colour popover`, '.opt-popover')));
    await page.keyboard.press('Escape');
    if (!(await page.locator('.timeline').isVisible())) await ribbon.getByRole('button', { name: 'Timeline' }).click();
    await expect(page.locator('.timeline')).toBeVisible();
    findings.push(...(await audit(page, `${label} · timeline with a part’s row`, '.timeline')));
    // An outline being drawn.
    await ribbon.getByRole('button', { name: 'Extrude' }).click();
    findings.push(...(await audit(page, `${label} · extrude options`, '.optionsbar')));
    await key('Escape');
    // Polygons (of the box, chosen again), and an operation's amount.
    await page.getByRole('list', { name: 'Parts' }).getByRole('button').first().click();
    await key('Tab');
    await key('Alt+3');
    await key('Control+a');
    await key('Control+e');
    await expect(bar.getByRole('textbox', { name: 'Distance' })).toBeVisible();
    findings.push(...(await audit(page, `${label} · Model tab, polygons`, '.ribbon')), ...(await audit(page, `${label} · operation options`, '.optionsbar')));
    // Painting, with the texture flat.
    await key('p');
    await key('u');
    findings.push(...(await audit(page, `${label} · Model tab, painting`, '.ribbon')), ...(await audit(page, `${label} · paint options`, '.optionsbar')));
    await key('u');
    for (let i = 0; i < 3 && (await editor(page)) !== null; i++) await key('Escape');
    expect(await editor(page)).toBeNull();
    await page.getByRole('tab', { name: 'Home' }).click();
  }
  for (const f of findings) console.warn(`[a11y] ${f.where} — ${f.rule} (${f.impact}): ${f.help} :: ${f.targets.join(' | ')}`);
  expect(findings.map((f) => `${f.where}: ${f.rule}`)).toEqual([]);
});

test('every model editor action works by keyboard: opening, views, parts by numbers and arrows, selecting, polygons, operations, painting', async () => {
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const bar = page.locator('.optionsbar');
  const ribbon = page.locator('.ribbon');
  const id = (await page.evaluate(() => window.__pigmentoTest!.addModel('box', { width: 100, height: 100, depth: 100 })))!;
  const key = async (k: string) => {
    await page.locator('.canvas-host').focus();
    await page.keyboard.press(k);
  };
  // Open it from the options bar with Enter.
  await key('a');
  await bar.getByRole('button', { name: 'Edit model' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Model' })).toBeVisible();

  // The view: straight on, turned by 15° steps, zoomed.
  await key('1');
  const front = (await editor(page))!.camera;
  await key('6');
  await key('6');
  await key('8');
  const turned = (await editor(page))!.camera;
  expect(turned.yaw - front.yaw).toBeCloseTo(-(30 * Math.PI) / 180, 6);
  expect(turned.pitch - front.pitch).toBeCloseTo(-(15 * Math.PI) / 180, 6);
  await key('Equal');
  expect((await editor(page))!.camera.scale).toBeCloseTo(turned.scale * 1.25, 6);
  await key('Minus');
  await key('1');

  // A part added from the ribbon's menu by keyboard, placed by typing its numbers, nudged with the arrows.
  await ribbon.getByRole('button', { name: 'Add part' }).focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  for (let i = 0; i < 8 && !(await menu.getByRole('menuitem', { name: 'Cone' }).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('list', { name: 'Parts' }).getByRole('button')).toHaveText(['box', 'Cone']);
  const x = bar.getByRole('textbox', { name: 'X', exact: true });
  await x.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('120');
  await page.keyboard.press('Enter');
  await key('ArrowRight');
  expect((await editor(page))!.part!.place.position[0]).toBe(140);

  // Parts selected in turn with ] and [, and both with }.
  await key(']');
  expect((await editor(page))!.part!.name).toBe('box');
  await key('}');
  expect((await editor(page))!.selected).toHaveLength(2);
  await key('[');
  expect((await editor(page))!.part!.name).toBe('box');

  // Rename (F2), polygons (Tab), faces (Alt+3), a face chosen with ] and another added with }, extruded (Ctrl+E) by a typed distance.
  await key('F2');
  await page.getByRole('list', { name: 'Parts' }).getByRole('textbox', { name: 'Part name' }).fill('Hull');
  await page.keyboard.press('Enter');
  await key('Tab');
  await key('Alt+3');
  await key(']');
  await key('}');
  await expect(bar).toContainText('Faces selected: 2');
  await key('Control+e');
  const distance = bar.getByRole('textbox', { name: 'Distance' });
  await distance.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('30');
  await page.keyboard.press('Enter');
  const mesh = await page.evaluate(() => window.__pigmentoTest!.editorMesh());
  expect(mesh).toMatchObject({ open: 0 });
  // Their colour by keyboard (the Hex field), instead of painting them.
  await bar.getByRole('button', { name: /^Face colour: / }).focus();
  await page.keyboard.press('Enter');
  await page.locator('.opt-popover').getByRole('textbox', { name: 'Hex' }).fill('1e88e5');
  await page.keyboard.press('Escape');
  await key('Escape');

  // Painting: P, a smaller brush with [, the flat texture with U; Esc stops painting, then leaves the editor.
  await key('p');
  const size = bar.getByRole('textbox', { name: 'Size' });
  const before = Number(await size.inputValue());
  await key('[');
  await expect.poll(async () => Number(await size.inputValue())).toBeLessThan(before);
  await key('u');
  expect((await editor(page))!.flat).toBe(true);
  await key('Escape');
  expect((await editor(page))!.paint).toBeNull();
  await key('Escape');
  expect(await editor(page)).toBeNull();
  const steps = await page.locator('.history-list button').allTextContents();
  for (const s of ['Add part', 'Rename part', 'Extrude faces', 'Face colour']) expect(steps).toContain(s);
  expect((await page.evaluate((pid) => window.__pigmentoTest!.modelParts(pid), id))!.map((p) => p.name)).toEqual(['Hull', 'Cone']);
});
