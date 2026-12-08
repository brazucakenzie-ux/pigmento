// Stop 10C: the Retouch menu, the retouch tools' options and Liquify's options bar meet WCAG 2.1
// AA in light, dark and high contrast (axe).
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

async function audit(page: Page, where: string, include: string): Promise<Finding[]> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axeSource);
  await page.waitForTimeout(120);
  const found = await page.evaluate(async (sel) => {
    const axe = (window as unknown as { axe: { run(ctx: unknown, opts: unknown): Promise<{ violations: { id: string; impact: string; help: string; nodes: { target: string[] }[] }[] }> } }).axe;
    const res = await axe.run({ include: [[sel]] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.map((v) => ({ rule: v.id, impact: v.impact, help: v.help, targets: v.nodes.slice(0, 4).map((n) => n.target.join(' ')) }));
  }, include);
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

test('the Retouch menu, the retouch tools’ options and Liquify meet WCAG 2.1 AA in light, dark and high-contrast themes', async () => {
  test.setTimeout(300_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const findings: Finding[] = [];
  const ribbon = page.locator('.ribbon');
  for (const [family, mode] of [
    [null, 'Light'],
    [null, 'Dark'],
    ['High contrast', 'Dark'],
  ] as const) {
    await theme(page, family, mode);
    const label = `${family ?? 'Pigmento'} ${mode}`;
    await page.getByRole('tab', { name: 'Home' }).click();
    // The Retouch menu, open.
    await ribbon.getByRole('button', { name: 'Retouch' }).click();
    const menu = page.getByRole('menu', { name: 'Retouch' });
    await expect(menu).toBeVisible();
    await expect(menu.locator('[role^="menuitem"]', { hasText: 'Liquify' })).toBeVisible();
    findings.push(...(await audit(page, `${label} · Retouch menu`, '[role="menu"]')));
    await page.keyboard.press('Escape');
    // Each retouch tool's options, every option shown (Sponge in both modes, Finger painting on).
    for (const [tool, options] of [
      ['smudge', { finger: true, sampleAll: true }],
      ['blur', { sampleAll: true }],
      ['sharpen', {}],
      ['dodgeBurn', { protectTones: true }],
      ['sponge', { mode: 'desaturate' }],
    ] as const) {
      await page.evaluate(([id, o]) => window.__pigmentoTest!.useTool(id as string, o as Record<string, unknown>), [tool, options] as const);
      findings.push(...(await audit(page, `${label} · ${tool} options`, '.optionsbar')));
    }
    // Liquify: its modes, size, strength, Apply and Cancel.
    await page.keyboard.press('Control+Shift+W');
    await expect(page.locator('.optionsbar').getByRole('button', { name: 'Apply' })).toBeVisible();
    findings.push(...(await audit(page, `${label} · Liquify options`, '.optionsbar')), ...(await audit(page, `${label} · ribbon while liquifying`, '.ribbon')));
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.__pigmentoTest!.liveKind())).toBeNull();
    await page.keyboard.press('b');
  }
  for (const f of findings) console.warn(`[a11y] ${f.where} — ${f.rule} (${f.impact}): ${f.help} :: ${f.targets.join(' | ')}`);
  expect(findings.map((f) => `${f.where}: ${f.rule}`)).toEqual([]);
});

test('Liquify’s modes, size and strength can be set by keyboard, and Enter applies', async () => {
  h = await launchApp();
  const { page } = h;
  await ready(page);
  await page.keyboard.press('Control+Shift+W');
  const bar = page.locator('.optionsbar');
  // The modes are named buttons; picking one by keyboard changes the mode.
  const twirl = bar.getByRole('radio', { name: /Twirl/ }).or(bar.getByRole('button', { name: /Twirl/ }));
  await twirl.focus();
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.__pigmentoTest!.toolOptions('liquify').mode)).toBe('twirl');
  const size = bar.getByRole('textbox', { name: 'Size' });
  await size.fill('240');
  await size.press('Enter');
  expect(await page.evaluate(() => window.__pigmentoTest!.toolOptions('liquify').size)).toBe(240);
  const strength = bar.getByRole('textbox', { name: 'Strength' });
  await strength.fill('80');
  await strength.press('Enter');
  expect(await page.evaluate(() => window.__pigmentoTest!.toolOptions('liquify').strength)).toBe(80);
  await page.locator('.canvas-host').focus();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.__pigmentoTest!.liveKind())).toBeNull();
});
