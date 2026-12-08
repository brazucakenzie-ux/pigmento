// 1.7.0: the Colours panel, its menus and dialogs meet WCAG 2.1 AA in light, dark and high
// contrast (axe).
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

test('the Colours panel, its menus and its dialogs meet WCAG 2.1 AA in light, dark and high-contrast themes', async () => {
  test.setTimeout(300_000);
  h = await launchApp();
  const { page } = h;
  await ready(page);
  const findings: Finding[] = [];
  const panel = page.locator('.panel-section-colors');
  // Some custom colours to show.
  for (const hex of ['#D7263D', '#FFC914', '#2BB24C']) {
    await panel.getByRole('group', { name: 'Top rows' }).getByRole('button', { name: new RegExp(`^Colour ${hex}`) }).click();
    await panel.getByRole('button', { name: 'Add colour 1' }).click();
  }
  for (const [family, mode] of [
    [null, 'Light'],
    [null, 'Dark'],
    ['High contrast', 'Dark'],
  ] as const) {
    await theme(page, family, mode);
    const label = `${family ?? 'Pigmento'} ${mode}`;
    findings.push(...(await audit(page, `${label} · Colours panel`, '.panel-section-colors')));
    await panel.getByRole('button', { name: 'Palette options' }).click();
    await expect(page.getByRole('menu', { name: 'Palette options' })).toBeVisible();
    findings.push(...(await audit(page, `${label} · palette menu`, '[role="menu"]')));
    await page.keyboard.press('Escape');
    await panel.getByRole('group', { name: 'Custom colours' }).getByRole('button').first().click({ button: 'right' });
    await expect(page.getByRole('menu', { name: /^Colour #/ })).toBeVisible();
    findings.push(...(await audit(page, `${label} · custom colour menu`, '[role="menu"]')));
    await page.keyboard.press('Escape');
    await panel.getByRole('button', { name: 'Palette options' }).click();
    await page.getByRole('menuitem', { name: 'Rename palette…' }).click();
    await expect(page.getByRole('dialog', { name: 'Rename palette' })).toBeVisible();
    findings.push(...(await audit(page, `${label} · palette name dialog`, 'dialog[open]')));
    await page.keyboard.press('Escape');
  }
  for (const f of findings) console.warn(`[a11y] ${f.where} — ${f.rule} (${f.impact}): ${f.help} :: ${f.targets.join(' | ')}`);
  expect(findings.map((f) => `${f.where}: ${f.rule}`)).toEqual([]);
});
