import { test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { connectStdio, setAssistants } from './assistantClient';
import { clickDoc, drag, launchApp, ready } from './harness';

// Captures screenshots of key UI states for visual review (not an assertion test).
test('capture UI states', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  const shot = (name: string) => page.screenshot({ path: path.join(out, `${name}.png`) });
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    await page.getByRole('button', { name: 'Rulers' }).click();
    await page.getByRole('tab', { name: 'Home' }).click();

    await page.keyboard.press('b');
    await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #4B4BE0/ }).click();
    await drag(page, [
      [200, 300],
      [300, 250],
      [420, 320],
      [520, 260],
    ]);
    await page.keyboard.press('o');
    await page.getByRole('radio', { name: 'Outline and fill' }).click();
    await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #FFC914/ }).click({ button: 'right' });
    await drag(page, [
      [700, 150],
      [950, 400],
    ]);
    await shot('light-live-shape');
    await page.keyboard.press('Enter');

    await page.keyboard.press('t');
    await drag(page, [
      [120, 520],
      [400, 600],
    ]);
    await page.keyboard.type('Hello Pigmento!\nSecond line');
    await shot('text-editing');
    await page.keyboard.press('Escape');

    await page.keyboard.press('s');
    await drag(page, [
      [180, 220],
      [560, 360],
    ]);
    await drag(page, [
      [300, 300],
      [360, 420],
    ]);
    await shot('floating-selection');
    await page.keyboard.press('Escape');

    // Selection modes: an ellipse added to a rectangle, then a hole subtracted.
    await drag(page, [
      [600, 450],
      [900, 650],
    ]);
    await page.keyboard.press('s');
    await page.keyboard.down('Shift');
    await drag(page, [
      [820, 400],
      [1050, 600],
    ]);
    await page.keyboard.up('Shift');
    await page.keyboard.down('Alt');
    await drag(page, [
      [650, 500],
      [720, 560],
    ]);
    await page.keyboard.up('Alt');
    await shot('selection-modes');
    await page.locator('.rb-split', { has: page.getByRole('button', { name: 'Select', exact: true }) }).locator('[aria-haspopup="menu"]').click();
    await page.getByRole('menuitem', { name: 'Modify selection' }).hover();
    await page.waitForTimeout(250);
    await shot('select-menu');
    await page.getByRole('menuitem', { name: 'Feather…' }).click();
    await page.waitForTimeout(200);
    await shot('feather-dialog');
    await page.keyboard.press('Escape');
    await page.locator('.rb-split', { has: page.getByRole('button', { name: 'Select', exact: true }) }).locator('[aria-haspopup="menu"]').click();
    await page.getByRole('menuitem', { name: 'Colour range…' }).click();
    await page.waitForTimeout(300);
    await shot('color-range-dialog');
    await page.keyboard.press('Escape');
    await page.locator('.rb-split', { has: page.getByRole('button', { name: 'Select', exact: true }) }).locator('[aria-haspopup="menu"]').click();
    await page.getByRole('menuitem', { name: 'Save selection…' }).click();
    await page.keyboard.press('Enter');
    await page.locator('.rb-split', { has: page.getByRole('button', { name: 'Select', exact: true }) }).locator('[aria-haspopup="menu"]').click();
    await page.getByRole('menuitem', { name: 'Load selection…' }).click();
    await page.waitForTimeout(200);
    await shot('load-selection-dialog');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+d');

    // Free transform of the whole layer, with some perspective.
    await page.keyboard.press('Control+t');
    await page.getByRole('radio', { name: 'Perspective' }).click();
    const c = await page.evaluate(() => window.__pigmentoTest!.transformCorners());
    await drag(page, [
      [c![0].x, c![0].y],
      [c![0].x + 120, c![0].y],
    ]);
    await page.mouse.move(700, 700);
    await page.waitForTimeout(150);
    await shot('free-transform');
    await page.keyboard.press('Escape');

    // Gradient: a live radial gradient with its options, then the editor.
    await page.keyboard.press('g');
    await page.getByRole('radio', { name: 'Radial' }).click();
    await drag(page, [
      [900, 600],
      [1150, 760],
    ]);
    await page.mouse.move(700, 700);
    await page.waitForTimeout(150);
    await shot('gradient-live');
    await page.getByRole('button', { name: /^Colours:/ }).click();
    await page.getByRole('dialog', { name: 'Edit gradient' }).getByRole('button', { name: 'Dusk' }).click();
    await page.waitForTimeout(200);
    await shot('gradient-dialog');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('f');
    await page.getByRole('radio', { name: 'Pattern', exact: true }).click();
    await page.getByRole('button', { name: /^Pattern: / }).click();
    await page.waitForTimeout(200);
    await shot('pattern-picker');
    await page.keyboard.press('Escape');
    await page.getByRole('radio', { name: 'Colour', exact: true }).click();

    // Guides, and a smart alignment line while moving a selection onto the canvas centre.
    await page.evaluate(() => {
      const k = window.__pigmentoTest!;
      k.addGuide('x', 200);
      k.addGuide('y', 150);
      k.selectRect(120, 360, 160, 120);
    });
    await page.keyboard.press('s');
    await page.getByRole('tab', { name: 'View' }).click();
    const from = await page.evaluate(() => window.__pigmentoTest!.docToScreen(200, 420));
    const to = await page.evaluate(() => window.__pigmentoTest!.docToScreen(636, 420));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.waitForTimeout(150);
    await shot('guides-smart');
    await page.mouse.up();
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Home' }).click();

    // Shape layer: two editable shapes, selected with Move.
    await page.keyboard.press('r');
    await page.getByRole('radio', { name: 'Shape layer (stays editable)' }).click();
    await page.getByRole('radio', { name: 'Outline and fill' }).click();
    await drag(page, [
      [620, 560],
      [820, 700],
    ]);
    await page.keyboard.press('Enter');
    await shot('shape-tool-options');
    await page.keyboard.press('o');
    await drag(page, [
      [860, 560],
      [1000, 700],
    ]);
    await page.keyboard.press('Enter');
    await page.keyboard.press('v');
    await page.evaluate(() => {
      const k = window.__pigmentoTest!;
      k.setVectorSelection((k.vectorObjects() ?? []).map((o) => o.id));
    });
    await page.waitForTimeout(150);
    await shot('move-shapes');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'File' }).click();
    await page.waitForTimeout(250);
    await shot('file-menu');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Edit colours' }).last().click();
    await page.waitForTimeout(250);
    await shot('edit-colors');
    await page.keyboard.press('Escape');

    await page.getByRole('tab', { name: 'Image' }).click();
    await page.keyboard.press('Control+w');
    await page.waitForTimeout(250);
    await shot('resize-dialog');
    await page.keyboard.press('Escape');
    await page.locator('.rb-split', { has: page.getByRole('button', { name: 'Crop', exact: true }) }).locator('[aria-haspopup="menu"]').click();
    await page.waitForTimeout(200);
    await shot('image-tab');
    await page.keyboard.press('Escape');

    await page.evaluate(() => window.__pigmentoTest!.addLayer());
    await page.keyboard.press('Control+Alt+Shift+S');
    await page.getByRole('radio', { name: '2×' }).click();
    await page.getByRole('radio', { name: 'Selected layer' }).click();
    await page.waitForTimeout(250);
    await shot('export-dialog');
    await page.getByLabel('Format').selectOption('jpeg');
    await page.waitForTimeout(150);
    await shot('export-dialog-jpeg');
    await page.keyboard.press('Escape');

    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Theme' }).click();
    await page.getByRole('menuitemradio', { name: 'High contrast' }).click();
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    await page.waitForTimeout(150);
    await shot('contrast-view-tab');
    await page.getByRole('button', { name: 'Theme' }).click();
    await page.getByRole('menuitemradio', { name: 'Pigmento' }).click();
    await page.getByRole('tab', { name: 'Home' }).click();
    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+=');
    await shot('dark-zoomed');
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

// The Shapes tab, the full gallery and library shapes on the canvas (light and dark).
test('capture shape library', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  const shot = (name: string) => page.screenshot({ path: path.join(out, `${name}.png`) });
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    await page.getByRole('tab', { name: 'Shapes' }).click();
    const gallery = page.getByRole('listbox', { name: 'Shape gallery' });
    const names = ['5-point star', 'Heart', 'Right arrow', 'Speech bubble', 'Decision', 'Gear', 'Ribbon banner', 'Left brace', 'Flower', 'Cloud', 'Lightning bolt', 'Cube'];
    await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #4B4BE0/ }).click();
    await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #FFC914/ }).click({ button: 'right' });
    for (let i = 0; i < names.length; i++) {
      await gallery.getByRole('option', { name: names[i], exact: true }).click();
      if (i === 0) await page.getByRole('radio', { name: 'Outline and fill' }).click();
      const x = 60 + (i % 6) * 190;
      const y = 60 + Math.floor(i / 6) * 220;
      await drag(page, [
        [x, y],
        [x + 160, y + 170],
      ]);
      if (i < names.length - 1) await page.keyboard.press('Enter');
    }
    await shot('shapes-tab');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Show all shapes' }).click();
    await page.waitForTimeout(200);
    await shot('shapes-menu');
    await page.keyboard.press('Escape');
    await gallery.getByRole('option', { name: 'Right arrow', exact: true }).click();
    await page.getByRole('radio', { name: 'Shape layer (stays editable)' }).click();
    await drag(page, [
      [300, 560],
      [700, 700],
    ]);
    await page.keyboard.press('Enter');
    await page.keyboard.press('v');
    await clickDoc(page, 500, 630);
    await page.waitForTimeout(150);
    await shot('shapes-move');
    await page.getByRole('combobox', { name: 'Category' }).selectOption('callouts');
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    await page.getByRole('tab', { name: 'Shapes' }).click();
    await page.waitForTimeout(150);
    await shot('shapes-tab-dark');
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

// Fill and outline styles: gradient, pattern and dashed shapes, arrowheads and the popovers.
test('capture shape styles', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  const shot = (name: string) => page.screenshot({ path: path.join(out, `${name}.png`) });
  const popover = (name: 'Fill' | 'Outline') => page.locator('.opt-pop-btn', { hasText: name });
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    await page.getByRole('tab', { name: 'Home' }).click();
    await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #4B4BE0/ }).click();
    await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #FFC914/ }).click({ button: 'right' });
    await page.keyboard.press('r');
    await page.getByRole('radio', { name: 'Outline and fill' }).click();
    await popover('Fill').click();
    await page.getByRole('dialog', { name: 'Fill' }).getByRole('radio', { name: 'Gradient' }).click();
    await page.waitForTimeout(150);
    await shot('style-fill-popover');
    await page.keyboard.press('Escape');
    await drag(page, [
      [80, 80],
      [380, 300],
    ]);
    await page.keyboard.press('Enter');
    await page.keyboard.press('o');
    await page.getByRole('radio', { name: 'Outline and fill' }).click();
    await popover('Fill').click();
    await page.getByRole('dialog', { name: 'Fill' }).getByRole('radio', { name: 'Pattern' }).click();
    await page.keyboard.press('Escape');
    await popover('Outline').click();
    await page.getByRole('dialog', { name: 'Outline' }).getByRole('radio', { name: 'Dashes' }).click();
    await page.waitForTimeout(150);
    await shot('style-outline-popover');
    await page.keyboard.press('Escape');
    await drag(page, [
      [460, 80],
      [760, 300],
    ]);
    await page.keyboard.press('Enter');
    await page.keyboard.press('l');
    await page.getByRole('button', { name: '8', exact: true }).click();
    await popover('Outline').click();
    const ol = page.getByRole('dialog', { name: 'Outline' });
    await ol.getByRole('radiogroup', { name: 'End' }).getByRole('radio', { name: 'Arrow' }).click();
    await ol.getByRole('radiogroup', { name: 'Start' }).getByRole('radio', { name: 'Dot' }).click();
    await ol.getByRole('radio', { name: 'Gradient' }).click();
    await page.keyboard.press('Escape');
    await drag(page, [
      [100, 420],
      [700, 560],
    ]);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    await shot('style-canvas');
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

// The Pen: a path being edited (points, handles, options bar) and the Save as my shape dialog.
test('capture pen and my shapes', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  const shot = (name: string) => page.screenshot({ path: path.join(out, `${name}.png`) });
  const at = async (x: number, y: number) => {
    const s = await page.evaluate(([dx, dy]) => window.__pigmentoTest!.docToScreen(dx, dy), [x, y] as const);
    await page.mouse.click(s.x, s.y);
  };
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    await page.getByRole('tab', { name: 'Shapes' }).click();
    await page.getByRole('button', { name: 'Pen', exact: true }).click();
    await page.getByRole('radio', { name: 'Outline and fill' }).click();
    await at(150, 400);
    await drag(page, [
      [350, 150],
      [450, 150],
    ]);
    await at(550, 400);
    await at(350, 330);
    await at(150, 400);
    await page.waitForTimeout(150);
    await shot('pen-editing');
    await page.locator('.ribbon').getByRole('button', { name: 'Save as my shape…' }).click();
    await page.waitForTimeout(200);
    await shot('pen-save-dialog');
    await page.getByRole('dialog', { name: 'Save as my shape' }).getByRole('button', { name: 'Save' }).click();
    await page.getByRole('combobox', { name: 'Category' }).selectOption('custom');
    await page.waitForTimeout(200);
    await shot('pen-my-shapes');
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

// An imported palette bigger than the ribbon, its popover, and the Edit colours dialog.
test('capture palettes', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  const shot = (name: string) => page.screenshot({ path: path.join(out, `${name}.png`) });
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    await page.getByRole('tab', { name: 'Home' }).click();
    const rows = Array.from({ length: 40 }, (_, i) => `${(i * 37) % 256} ${(i * 91) % 256} ${(i * 53) % 256}\tC${i}`).join('\n');
    const file = path.join(out, 'shot.gpl');
    writeFileSync(file, `GIMP Palette\nName: Shot\n${rows}\n`);
    await h.app.evaluate(({ dialog }, fp) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [fp] })) as typeof dialog.showOpenDialog;
    }, file);
    await page.getByRole('button', { name: 'Edit colours' }).click();
    await page.getByRole('dialog', { name: 'Edit colours' }).getByRole('button', { name: 'Import palette…' }).click();
    await page.waitForTimeout(300);
    await shot('palette-dialog');
    await page.getByRole('dialog', { name: 'Edit colours' }).getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'All 40 custom colours' }).click();
    await page.waitForTimeout(200);
    await shot('palette-more');
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

// Brushes: symmetry axes and strokes, the options bar with the Symmetry popover.
test('capture brushes', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  const shot = (name: string) => page.screenshot({ path: path.join(out, `${name}.png`) });
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    await page.getByRole('tab', { name: 'Home' }).click();
    await page.getByRole('group', { name: 'Palette', exact: true }).getByRole('button', { name: /Colour #4B4BE0/ }).click();
    await page.keyboard.press('b');
    await page.locator('.opt-pop-btn', { hasText: 'Symmetry' }).click();
    await page.getByRole('dialog', { name: 'Symmetry' }).getByRole('radio', { name: 'Radial' }).click();
    await page.waitForTimeout(150);
    await shot('brush-symmetry-popover');
    await page.keyboard.press('Escape');
    await drag(page, [
      [640, 250],
      [700, 300],
      [680, 360],
      [760, 330],
    ]);
    await page.mouse.move(900, 700);
    await page.waitForTimeout(150);
    await shot('brush-symmetry');
    await page.locator('.opt-pop-btn', { hasText: 'Symmetry' }).click();
    await page.getByRole('dialog', { name: 'Symmetry' }).getByRole('radio', { name: 'Off' }).click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Escape');
    await page.keyboard.press('b');
    // A row of strokes, each with a different brush at its own size.
    const names = ['Oil', 'Watercolour', 'Chalk', 'Charcoal', 'Crayon', 'Calligraphy', 'Ink pen', 'Graphite pencil', 'Marker', 'Highlighter', 'Airbrush', 'Spray can', 'Splatter', 'Grass', 'Stars', 'Sparkles', 'Fur', 'Leaves', 'Confetti', 'Sponge', 'Soft pastel', 'Canvas', 'Dither (ordered)', 'Pixel round'];
    for (let i = 0; i < names.length; i++) {
      await page.locator('.brush-pick').click();
      await page.getByRole('dialog', { name: 'Brushes' }).getByRole('option', { name: names[i], exact: true }).click();
      const col = i % 4;
      const row = Math.floor(i / 4);
      const x = 30 + col * 310;
      const y = 50 + row * 125;
      await drag(page, [
        [x, y + 40],
        [x + 80, y],
        [x + 160, y + 60],
        [x + 260, y + 20],
      ]);
    }
    await page.mouse.move(1300, 850);
    await shot('brush-strokes');
    await page.locator('.brush-pick').click();
    await page.waitForTimeout(300);
    await shot('brush-picker');
    await page.keyboard.press('Escape');
    // The Retouch tools, and a smudge across the first row of strokes.
    await page.locator('.ribbon').getByRole('button', { name: 'Retouch' }).click();
    await page.waitForTimeout(150);
    await shot('retouch-menu');
    await page.getByRole('menu', { name: 'Retouch' }).locator('[role^="menuitem"]', { hasText: 'Smudge' }).click();
    await drag(page, [
      [60, 30],
      [80, 80],
      [100, 130],
    ]);
    await drag(page, [
      [380, 30],
      [400, 80],
      [420, 130],
    ]);
    await page.mouse.move(700, 600);
    await page.waitForTimeout(150);
    await shot('retouch-smudge');
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

test('capture brush designer', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  const shot = (name: string) => page.screenshot({ path: path.join(out, `${name}.png`) });
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'Brushes' }).click();
    await page.waitForTimeout(150);
    await shot('brushes-tab');
    await page.locator('.ribbon').getByRole('button', { name: 'New brush…' }).click();
    const dlg = page.getByRole('dialog', { name: 'New brush' });
    await dlg.getByRole('radio', { name: 'Charcoal' }).click();
    await page.waitForTimeout(150);
    await shot('designer-tip');
    await dlg.getByRole('button', { name: 'Draw a tip' }).click();
    const grid = dlg.getByRole('img', { name: 'Tip drawing grid' });
    const b = (await grid.boundingBox())!;
    await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.8);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.8, b.y + b.height * 0.2, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    await shot('designer-draw');
    await dlg.getByRole('tab', { name: 'Grain' }).click();
    await dlg.getByRole('radio', { name: 'Canvas' }).click();
    await page.waitForTimeout(150);
    await shot('designer-texture');
    await dlg.getByRole('tab', { name: 'Dynamics' }).click();
    await dlg.getByRole('combobox', { name: 'Controlled by' }).selectOption('pressure');
    await dlg.getByRole('button', { name: 'S-curve' }).click();
    await page.waitForTimeout(150);
    await shot('designer-dynamics');
    await dlg.getByRole('tab', { name: 'Stroke' }).click();
    await page.waitForTimeout(150);
    await shot('designer-stroke');
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

test('capture effects', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  const shot = (name: string) => page.screenshot({ path: path.join(out, `${name}.png`) });
  try {
    await ready(page);
    await page.evaluate(() => {
      const t = window.__pigmentoTest!;
      t.fillLayer(t.layers().activeId, { r: 40, g: 110, b: 200, a: 255 }, { x: 200, y: 150, w: 600, h: 400 });
      t.fillLayer(t.layers().activeId, { r: 255, g: 140, b: 60, a: 255 }, { x: 450, y: 300, w: 300, h: 200 });
    });
    await page.getByRole('tab', { name: 'Effects' }).click();
    await page.locator('.ribbon').getByRole('button', { name: 'Curves…' }).click();
    await page.waitForTimeout(600);
    await shot('effects-curves');
    await page.keyboard.press('Escape');
    await page.locator('.ribbon').getByRole('button', { name: 'Drop shadow…' }).click();
    await page.waitForTimeout(800);
    await shot('effects-shadow');
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

test('capture turned view', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  try {
    await ready(page);
    await page.evaluate(() => {
      const t = window.__pigmentoTest!;
      t.fillLayer(t.layers().activeId, { r: 40, g: 110, b: 200, a: 255 }, { x: 100, y: 100, w: 500, h: 300 });
      t.addGuide('x', 640);
      t.selectRect(700, 200, 300, 200);
    });
    await page.getByRole('tab', { name: 'View' }).click();
    for (let i = 0; i < 2; i++) await page.locator('.ribbon').getByRole('button', { name: 'Right 15°' }).click();
    await page.locator('.ribbon').getByRole('button', { name: 'Turn view' }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, 'view-turned.png') });
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

test('capture animate tool', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  try {
    await ready(page);
    const layerId = await page.evaluate(() => window.__pigmentoTest!.layers().activeId);
    await page.evaluate((id) => window.__pigmentoTest!.fillLayer(id, { r: 230, g: 120, b: 40, a: 255 }, { x: 160, y: 300, w: 120, h: 80 }), layerId);
    await page.evaluate(() => window.__pigmentoTest!.selectRect(160, 300, 120, 80));
    await page.getByRole('tab', { name: 'Animate' }).click();
    await page.locator('.ribbon').getByRole('button', { name: 'Animate selection' }).click();
    const id = (await page.evaluate(() => window.__pigmentoTest!.anim())).pieces[0].id;
    await page.evaluate((pid) => window.__pigmentoTest!.setPieceKey(pid, 12, { x: 760, y: 260, angle: Math.PI / 3, sx: 1.4, sy: 0.8 }), id);
    await page.evaluate(() => window.__pigmentoTest!.setFrame(6));
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(out, 'animate-tool.png') });
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

test('capture frame by frame', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  try {
    await ready(page);
    const layerId = await page.evaluate(() => window.__pigmentoTest!.layers().activeId);
    await page.getByRole('tab', { name: 'Animate' }).click();
    // A ball falling over four drawings.
    for (let i = 0; i < 4; i++) {
      await page.evaluate((f) => window.__pigmentoTest!.setFrame(f), i * 3);
      if (i > 0) await page.locator('.ribbon').getByRole('button', { name: 'New drawing' }).click();
      await page.evaluate(([id, y]) => window.__pigmentoTest!.fillLayer(id, { r: 40, g: 40, b: 60, a: 255 }, { x: 560, y, w: 90, h: 90 }), [layerId, 120 + i * 120] as const);
    }
    await page.evaluate(() => window.__pigmentoTest!.setFrame(6));
    const timeline = page.getByRole('region', { name: 'Timeline' });
    await timeline.getByRole('button', { name: 'Onion skin' }).click();
    await timeline.getByRole('combobox', { name: 'Drawings to show each way' }).selectOption('2');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(out, 'frame-by-frame.png') });
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

test('capture timeline rows', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  try {
    await ready(page);
    const base = await page.evaluate(() => window.__pigmentoTest!.layers().activeId);
    await page.evaluate((id) => window.__pigmentoTest!.fillLayer(id, { r: 230, g: 120, b: 40, a: 255 }, { x: 160, y: 300, w: 120, h: 80 }), base);
    await page.evaluate(() => window.__pigmentoTest!.selectRect(160, 300, 120, 80));
    await page.getByRole('tab', { name: 'Animate' }).click();
    await page.locator('.ribbon').getByRole('button', { name: 'Animate selection' }).click();
    const id = (await page.evaluate(() => window.__pigmentoTest!.anim())).pieces[0].id;
    await page.evaluate((pid) => window.__pigmentoTest!.setPieceKey(pid, 6, { x: 500, y: 200 }), id);
    await page.evaluate((pid) => window.__pigmentoTest!.setPieceKey(pid, 14, { x: 760, y: 360, angle: 1 }), id);
    for (let i = 0; i < 3; i++) await page.evaluate(() => window.__pigmentoTest!.addLayer());
    const timeline = page.getByRole('region', { name: 'Timeline' });
    const key = timeline.getByRole('button', { name: /^Frame 15: keyframe/ });
    await key.scrollIntoViewIfNeeded();
    const box = (await key.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 5 * 14, box.y + box.height / 2, { steps: 4 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(out, 'timeline-rows.png') });
    await page.mouse.up();
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

test('capture export dialog and timeline at 200 %', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  try {
    await ready(page);
    const layerId = await page.evaluate(() => window.__pigmentoTest!.layers().activeId);
    await page.evaluate((id) => window.__pigmentoTest!.fillLayer(id, { r: 230, g: 120, b: 40, a: 255 }, { x: 160, y: 300, w: 120, h: 80 }), layerId);
    await page.evaluate(() => window.__pigmentoTest!.selectRect(160, 300, 120, 80));
    await page.getByRole('tab', { name: 'Animate' }).click();
    await page.locator('.ribbon').getByRole('button', { name: 'Animate selection' }).click();
    const id = (await page.evaluate(() => window.__pigmentoTest!.anim())).pieces[0].id;
    await page.evaluate((pid) => window.__pigmentoTest!.setPieceKey(pid, 10, { x: 700 }), id);
    await page.locator('.ribbon').getByRole('button', { name: 'Export', exact: true }).click();
    const dlg = page.getByRole('dialog', { name: 'Export animation' });
    await dlg.getByRole('radio', { name: 'MP4 video' }).click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(out, 'anim-export-dialog.png') });
    await page.keyboard.press('Escape');
    // The biggest interface size, through Settings.
    await page.keyboard.press('Control+Alt+s');
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const size = settings.getByRole('textbox', { name: 'Interface size' });
    await size.fill('200');
    await size.press('Tab');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const png = await h.app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
    writeFileSync(path.join(out, 'timeline-200.png'), Buffer.from(png, 'base64'));
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

test('capture settings', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  try {
    await ready(page);
    await page.keyboard.press('Control+Alt+s');
    const dlg = page.getByRole('dialog', { name: 'Settings' });
    await dlg.getByRole('tab', { name: 'Keyboard shortcuts' }).click();
    await dlg.getByRole('group', { name: 'Pencil', exact: true }).getByRole('button', { name: 'Add a shortcut for Pencil' }).click();
    await page.keyboard.press('b');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(out, 'settings-shortcuts.png') });
    // The biggest interface size.
    await page.keyboard.press('Escape');
    await dlg.getByRole('tab', { name: 'General' }).click();
    const size = dlg.getByRole('textbox', { name: 'Interface size' });
    await size.fill('200');
    await size.press('Tab');
    await page.waitForTimeout(300);
    // Playwright's screenshot keeps the old viewport size after a zoom, so capture the window itself.
    const capture = async (name: string): Promise<void> => {
      const png = await h.app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
      writeFileSync(path.join(out, name), Buffer.from(png, 'base64'));
    };
    await capture('settings-scale-200.png');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await capture('scale-200.png');
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

test('capture welcome tour', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  process.env.PIGMENTO_E2E_TOUR = '1';
  const h = await launchApp();
  delete process.env.PIGMENTO_E2E_TOUR;
  const { page } = h;
  try {
    await ready(page);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, 'tour-welcome.png') });
    await page.locator('dialog.tour').getByRole('button', { name: 'Next' }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, 'tour-tools.png') });
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

// Pieces in 3D (README): a shaded box over a sky and a field, its group's handles, and the timeline.
test('capture 3D', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    const ids = await page.evaluate(() => {
      const t = window.__pigmentoTest!;
      const layer = t.layers().activeId;
      t.fillLayer(layer, { r: 200, g: 226, b: 246, a: 255 }, { x: 0, y: 0, w: 1280, h: 520 });
      t.fillLayer(layer, { r: 176, g: 214, b: 160, a: 255 }, { x: 0, y: 520, w: 1280, h: 280 });
      return t.addTestBox(640, 380, { w: 240, h: 200, d: 200 }, -0.32, -0.62, false, false, true)!;
    });
    await page.getByRole('tab', { name: 'Animate' }).click();
    await page.locator('.ribbon').getByRole('button', { name: 'Timeline' }).click();
    await page.locator('.canvas-host').focus();
    await page.keyboard.press('m');
    await page.evaluate((id) => window.__pigmentoTest!.selectPiece(id), ids.group);
    await page.mouse.move(1200, 120);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, 'pieces-3d.png') });
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

// Paths, trails and loops (README): a rocket following a drawn path and leaving smoke, the path
// erased behind it, and a windmill turning for ever, with the timeline.
test('capture trails', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    const ids = await page.evaluate(() => {
      const t = window.__pigmentoTest!;
      const sky = t.layers().activeId;
      t.fillLayer(sky, { r: 200, g: 226, b: 246, a: 255 }, { x: 0, y: 0, w: 1280, h: 640 });
      t.fillLayer(sky, { r: 176, g: 214, b: 160, a: 255 }, { x: 0, y: 640, w: 1280, h: 160 });
      // The windmill's tower, painted on the background.
      t.fillLayer(sky, { r: 236, g: 236, b: 240, a: 255 }, { x: 1052, y: 500, w: 16, h: 180 });
      const lift = (r: { x: number; y: number; w: number; h: number }) => {
        t.selectRect(r.x, r.y, r.w, r.h);
        t.animateSelection(false);
        return t.anim().pieces.at(-1)!.id;
      };
      // The rocket on a layer of its own: a body, a pale nose and dark fins, pointing right.
      const layer = t.addLayer();
      const red = { r: 226, g: 64, b: 52, a: 255 };
      t.fillLayer(layer, red, { x: 120, y: 104, w: 110, h: 32 });
      for (let i = 0; i < 6; i++) t.fillLayer(layer, { r: 244, g: 242, b: 236, a: 255 }, { x: 230 + i * 5, y: 106 + Math.round(i * 2.5), w: 5, h: 28 - 2 * Math.round(i * 2.5) });
      t.fillLayer(layer, { r: 150, g: 34, b: 34, a: 255 }, { x: 110, y: 92, w: 30, h: 12 });
      t.fillLayer(layer, { r: 150, g: 34, b: 34, a: 255 }, { x: 110, y: 136, w: 30, h: 12 });
      t.fillLayer(layer, { r: 70, g: 120, b: 200, a: 255 }, { x: 196, y: 112, w: 14, h: 14 });
      const rocket = lift({ x: 110, y: 92, w: 150, h: 56 });
      // The windmill's sails: a cross of two bars about the hub.
      t.fillLayer(layer, { r: 120, g: 90, b: 70, a: 255 }, { x: 980, y: 492, w: 160, h: 16 });
      t.fillLayer(layer, { r: 120, g: 90, b: 70, a: 255 }, { x: 1052, y: 420, w: 16, h: 160 });
      const sails = lift({ x: 980, y: 420, w: 160, h: 160 });
      // The path goes on a shape layer just above the sky, under the rocket.
      t.setActiveLayer(sky);
      return { rocket, sails };
    });
    // A curving path to fly along, drawn with the Pen on a shape layer.
    await page.getByRole('tab', { name: 'Shapes' }).click();
    await page.getByRole('button', { name: 'Pen', exact: true }).click();
    await page.getByRole('radio', { name: 'Shape layer (stays editable)' }).click();
    await clickDoc(page, 120, 600);
    await drag(page, [
      [520, 160],
      [640, 160],
      [760, 160],
    ]);
    await clickDoc(page, 1180, 340);
    await page.keyboard.press('Enter');
    const bar = page.locator('.optionsbar');
    // The rocket follows it, facing its way, with smoke from its tail.
    await page.evaluate((id) => window.__pigmentoTest!.selectPiece(id), ids.rocket);
    await page.locator('.canvas-host').focus();
    await page.keyboard.press('a');
    await bar.getByRole('combobox', { name: 'Path' }).selectOption({ index: 1 });
    await bar.getByRole('checkbox', { name: 'Face its way' }).check();
    await bar.locator('.opt-pop-btn', { hasText: 'Trail' }).click();
    const trail = page.getByRole('dialog', { name: 'Trail' });
    await trail.getByRole('button', { name: 'Add a trail' }).click();
    for (const [name, v] of [
      ['Emitter X', '0'],
      ['Emitter Y', '28'],
    ]) {
      await trail.getByRole('textbox', { name, exact: true }).fill(v);
      await trail.getByRole('textbox', { name, exact: true }).press('Enter');
    }
    await page.keyboard.press('Escape');
    // The sails turn for ever, fitted to the timeline.
    await page.evaluate((id) => window.__pigmentoTest!.selectPiece(id), ids.sails);
    await bar.locator('.opt-pop-btn', { hasText: 'Spin' }).click();
    const spin = page.getByRole('dialog', { name: 'Spin' });
    await spin.getByRole('textbox', { name: 'Spin', exact: true }).fill('0.3');
    await spin.getByRole('textbox', { name: 'Spin', exact: true }).press('Enter');
    await spin.getByRole('button', { name: 'Fit to the timeline' }).click();
    await page.keyboard.press('Escape');
    // The path erased behind the rocket.
    await page.locator('.canvas-host').focus();
    await page.keyboard.press('v');
    await page.evaluate(() => {
      const t = window.__pigmentoTest!;
      const shapes = t.layers().tree.find((l) => l.kind === 'vector')!.id;
      t.setActiveLayer(shapes);
      t.setVectorSelection([(t.vectorObjects(shapes) as { id: string }[])[0].id]);
    });
    await bar.getByRole('combobox', { name: 'Tie' }).selectOption({ label: 'Erase behind Piece 1' });
    await page.evaluate(() => window.__pigmentoTest!.setVectorSelection([]));
    await page.getByRole('tab', { name: 'Animate' }).click();
    if (!(await page.locator('.tl-names').isVisible())) await page.locator('.ribbon').getByRole('button', { name: 'Timeline', exact: true }).click();
    await page.evaluate(() => {
      window.__pigmentoTest!.selectPiece(null);
      window.__pigmentoTest!.setFrame(14);
    });
    await page.mouse.move(1260, 120);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, 'trails.png') });
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await h.close();
  }
});

test('capture assistants', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  const clients: Client[] = [];
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    await page.getByRole('tab', { name: 'Home' }).click();
    // An assistant (by a plain name) paints a scene, as one undo step a call.
    const client = await connectStdio(h, clients, 'AI assistant');
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    await setAssistants(h, { pace: 'instant' });
    await call('new_picture', { width: 1280, height: 800, where: 'this', unsaved: 'discard' });
    await call('add_layer', { name: 'Sky' });
    await call('fill', { color: '#8cc8ff' });
    await call('add_layer', { name: 'Hills' });
    await call('draw_path', {
      points: [
        { x: 0, y: 800 },
        { x: 0, y: 560, out: { x: 300, y: 400 } },
        { x: 700, y: 600, in: { x: 520, y: 470 }, out: { x: 900, y: 700 } },
        { x: 1280, y: 520, in: { x: 1100, y: 420 } },
        { x: 1280, y: 800 },
      ],
      closed: true,
      fill: '#4a9f52',
      outline: 'none',
    });
    const sun = await call('add_layer', { name: 'Sun' });
    await call('draw_shape', { shape: 'circle', x: 940, y: 90, width: 170, height: 170, fill: '#ffd23f', outline: 'none' });
    await call('apply_effect', { effect: 'gaussianBlur', settings: { radius: 14 }, layer: (sun.structuredContent as { layer: string }).layer });
    await call('add_layer', { name: 'Words' });
    await call('add_text', { text: 'Painted by an AI assistant', x: 90, y: 110, size: 44, bold: true, color: '#1d1b2b' });
    await call('get_picture_image', { maxSize: 1024 });
    await call('select', { shape: 'none' });
    // History and Assistant activity in view.
    const panel = page.locator('.sidepanel, aside').first();
    for (const name of ['Navigator', 'Layers']) await panel.getByRole('button', { name, exact: true }).first().click();
    await page.mouse.move(640, 790);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(out, 'assistants.png') });
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await Promise.all(clients.map((c) => c.close().catch(() => undefined)));
    await h.close();
  }
});

test('capture models', async () => {
  test.skip(!process.env.PIGMENTO_SCREENSHOT, 'Set PIGMENTO_SCREENSHOT=1 to capture screenshots');
  const out = process.env.PIGMENTO_SCREENSHOT_DIR ?? path.resolve('test-results');
  const h = await launchApp();
  const { page } = h;
  const clients: Client[] = [];
  try {
    await ready(page);
    await page.getByRole('tab', { name: 'View' }).click();
    await page.getByRole('button', { name: 'Light' }).click();
    await page.getByRole('tab', { name: 'Home' }).click();
    // A low-poly plane, built and painted (a stripe on both sides, a number by the nose).
    const client = await connectStdio(h, clients, 'AI assistant');
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    await setAssistants(h, { pace: 'instant' });
    const made = await call('make_model', { shape: 'box', params: { width: 10, height: 10, depth: 10 }, name: 'Plane' });
    const plane = (made.structuredContent as { model: string }).model;
    const box = (made.structuredContent as { parts: { id: string }[] }).parts[0].id;
    // A point on the body's right side, `deg` degrees up round it from level, at z (just under its 10 flat sides).
    const radius = (z: number) => {
      const pts = [[-140, 0], [-120, 20], [-40, 30], [80, 20], [140, 0]];
      for (let i = 0; i + 1 < pts.length; i++) if (z >= pts[i][0] && z <= pts[i + 1][0]) return (pts[i][1] + ((z - pts[i][0]) / (pts[i + 1][0] - pts[i][0])) * (pts[i + 1][1] - pts[i][1])) * Math.cos(Math.PI / 10) * 0.97;
      return 0;
    };
    const on = (deg: number, z: number) => [radius(z) * Math.cos((deg * Math.PI) / 180), -radius(z) * Math.sin((deg * Math.PI) / 180), z];
    const stripe = [-110, -70, -30, 10, 50, 85].map((z) => on(-4, z));
    await call('edit_model', {
      model: plane,
      changes: [
        { do: 'add_profile', kind: 'spin', plane: 'side', outline: [[-140, 0], [-120, -20], [-40, -30], [80, -20], [140, 0]], axis: 'horizontal', sides: 10, color: '#d7263d', name: 'Body' },
        { do: 'add_profile', kind: 'extrude', plane: 'top', outline: [[20, -40], [170, -15], [170, 5], [20, 20]], depth: 6, position: [0, 4, 0], mirror: true, color: '#1e88e5', name: 'Wing' },
        { do: 'add_profile', kind: 'extrude', plane: 'side', outline: [[95, -20], [135, -20], [135, -75], [118, -75]], depth: 4, color: '#d7263d', name: 'Fin' },
        { do: 'delete_part', part: box },
        { do: 'set_part', part: 'Body', textureSize: 1024 },
        { do: 'paint', part: 'Body', view: 'perspective', stroke: stripe, size: 6, color: '#ffffff' },
        { do: 'paint', part: 'Body', view: 'perspective', stroke: [on(48, -104), on(48, -80), on(14, -92)], size: 4, color: '#1d1b2b' },
        { do: 'fill', part: 'Fin', faces: 'all', color: '#ffc914' },
      ],
    });
    await call('set_keyframe', { piece: plane, frame: 1, x: 640, y: 400, tilt: -15, turn: -60 });
    await Promise.all(clients.splice(0).map((c) => c.close().catch(() => undefined)));
    // The panels tidied: the timeline hidden, the assistants' panels folded.
    if (await page.locator('.timeline').isVisible()) await page.keyboard.press('Control+Shift+t').catch(() => undefined);
    const panel = page.locator('.sidepanel, aside').first();
    for (const name of ['History', 'Assistant activity']) {
      const head = panel.getByRole('button', { name, exact: true }).first();
      if ((await head.getAttribute('aria-expanded')) === 'true') await head.click();
    }
    // Its editor, split: the body's texture flat on the left, the plane on the right, being painted.
    await page.locator('.canvas-host').focus();
    await page.keyboard.press('a');
    await page.locator('.optionsbar').getByRole('button', { name: 'Edit model' }).click();
    await page.getByRole('list', { name: 'Parts' }).getByRole('button', { name: 'Body' }).click();
    await page.locator('.canvas-host').focus();
    if (await page.locator('.timeline').isVisible()) await page.locator('.ribbon').getByRole('button', { name: 'Timeline' }).click();
    await page.getByRole('list', { name: 'Parts' }).getByRole('button', { name: 'Body' }).click();
    await page.locator('.canvas-host').focus();
    for (const k of ['5', 'u', 'f', 'p']) await page.keyboard.press(k);
    const host = (await page.locator('.canvas-host').boundingBox())!;
    await page.mouse.move(host.x + host.width * 0.75, host.y + host.height * 0.5);
    await page.mouse.wheel(0, -150);
    await page.mouse.move(host.x + host.width * 0.7, host.y + host.height * 0.47);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(out, 'models.png') });
    console.warn('errors:', JSON.stringify(h.errors));
  } finally {
    await Promise.all(clients.map((c) => c.close().catch(() => undefined)));
    await h.close();
  }
});
