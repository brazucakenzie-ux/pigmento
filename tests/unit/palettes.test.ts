import { describe, expect, it } from 'vitest';
import { paletteToJson, parsePalette } from '@engine/io/palette';
import { MAX_PALETTE_COLORS, MAX_PALETTES, parseSettings } from '@shared/settings';
import { activeIndex, addColor, addPalette, deletePalette, duplicatePalette, inUse, moveColor, removeColor, renamePalette, setActivePalette, topRowsFrom, type ColorSettings } from '../../src/renderer/src/ui/services/paletteOps';

const colors = (palettes: { name: string; colors: string[] }[], active = 0): ColorSettings => ({ primary: '#000000ff', secondary: '#ffffffff', recent: [], palettes, active, swatchSize: 'medium' });
const hex = (i: number) => `#${i.toString(16).padStart(6, '0')}ff`;

describe('palettes of custom colours in the settings', () => {
  it('moves the custom colours of earlier settings into the first palette', () => {
    const s = parseSettings({ colors: { primary: '#112233ff', secondary: '#ffffffff', recent: [], custom: ['#ff0000ff', '#00ff00ff'] } });
    expect(s.colors.palettes).toEqual([{ name: '', colors: ['#ff0000ff', '#00ff00ff'] }]);
    expect(s.colors.active).toBe(0);
    expect('custom' in s.colors).toBe(false);
    expect(s.colors.primary).toBe('#112233ff');
  });

  it('starts with one empty palette, and keeps palettes as saved', () => {
    expect(parseSettings({}).colors.palettes).toEqual([{ name: '', colors: [] }]);
    const saved = { primary: '#000000ff', secondary: '#ffffffff', recent: [], palettes: [{ name: '', colors: [] }, { name: 'Sea', colors: ['#003366ff'] }], active: 1, swatchSize: 'large' };
    expect(parseSettings({ colors: saved }).colors).toEqual(saved);
  });

  it('holds up to 256 colours a palette and 64 palettes', () => {
    const full = colors([{ name: '', colors: Array.from({ length: MAX_PALETTE_COLORS }, (_, i) => hex(i)) }]);
    expect(addColor(full, '#abcdefff')).toBeNull();
    // A colour it has already just moves to the start.
    expect(inUse(addColor(full, hex(200))!).colors[0]).toBe(hex(200));
    const many = colors(Array.from({ length: MAX_PALETTES }, () => ({ name: 'x', colors: [] })));
    expect(addPalette(many, 'one more')).toBeNull();
    // Too many in a file: the first 256 are kept.
    const big = addPalette(colors([{ name: '', colors: [] }]), 'Big', Array.from({ length: 300 }, (_, i) => hex(i)))!;
    expect(inUse(big).colors).toHaveLength(MAX_PALETTE_COLORS);
  });
});

describe('changing palettes', () => {
  const start = colors([{ name: '', colors: ['#111111ff', '#222222ff', '#333333ff'] }]);

  it('adds a colour at the start, once', () => {
    const c = addColor(start, '#ABCDEFFF')!;
    expect(inUse(c).colors).toEqual(['#abcdefff', '#111111ff', '#222222ff', '#333333ff']);
    expect(inUse(addColor(c, '#222222ff')!).colors).toEqual(['#222222ff', '#abcdefff', '#111111ff', '#333333ff']);
  });

  it('removes and moves colours', () => {
    expect(inUse(removeColor(start, 1)!).colors).toEqual(['#111111ff', '#333333ff']);
    expect(removeColor(start, 5)).toBeNull();
    expect(inUse(moveColor(start, 0, 2)!).colors).toEqual(['#222222ff', '#333333ff', '#111111ff']);
    expect(inUse(moveColor(start, 2, 0)!).colors).toEqual(['#333333ff', '#111111ff', '#222222ff']);
    // Past the end stays at the end; nowhere to go changes nothing.
    expect(inUse(moveColor(start, 0, 99)!).colors).toEqual(['#222222ff', '#333333ff', '#111111ff']);
    expect(moveColor(start, 1, 1)).toBeNull();
  });

  it('makes new palettes and copies, puts them in use, renames and switches', () => {
    const c = addPalette(start, '  Sea  ', ['#003366FF', '#003366ff', '#006699ff'])!;
    expect(c.palettes[1]).toEqual({ name: 'Sea', colors: ['#003366ff', '#006699ff'] });
    expect(activeIndex(c)).toBe(1);
    const d = duplicatePalette(c, 0, 'Copy')!;
    expect(d.palettes[2]).toEqual({ name: 'Copy', colors: start.palettes[0].colors });
    expect(activeIndex(d)).toBe(2);
    expect(renamePalette(d, 1, 'x'.repeat(80))!.palettes[1].name).toHaveLength(60);
    expect(activeIndex(setActivePalette(d, 0)!)).toBe(0);
    expect(setActivePalette(d, 2)).toBeNull();
    expect(setActivePalette(d, 9)).toBeNull();
  });

  it('deletes a palette, keeping the right one in use, but never the last', () => {
    const three = colors([{ name: 'a', colors: [] }, { name: 'b', colors: [] }, { name: 'c', colors: [] }], 2);
    // Deleting the one in use brings the one before it into use.
    const a = deletePalette(three, 2)!;
    expect(a.palettes.map((p) => p.name)).toEqual(['a', 'b']);
    expect(activeIndex(a)).toBe(1);
    // Deleting one before it keeps the same palette in use.
    const b = deletePalette(three, 0)!;
    expect(inUse(b).name).toBe('c');
    expect(deletePalette(colors([{ name: '', colors: [] }]), 0)).toBeNull();
  });

  it('puts a palette in the top rows (#rrggbb, repeats dropped), but not an empty one', () => {
    const c = colors([{ name: '', colors: ['#112233ff', '#11223380', '#445566ff'] }, { name: 'empty', colors: [] }]);
    expect(topRowsFrom(c, 0)!.palette).toEqual(['#112233', '#445566']);
    expect(topRowsFrom(c, 1)).toBeNull();
  });

  it('keeps a palette in use that a list grown or shrunk elsewhere would leave out', () => {
    expect(activeIndex(colors([{ name: '', colors: [] }], 5))).toBe(0);
  });

  it('exports a palette and imports it back as a new one with the same colours and name', () => {
    const c = colors([{ name: 'Sea', colors: ['#003366ff', '#0099ccff', '#ffffffff'] }]);
    const p = inUse(c);
    const json = paletteToJson({ name: p.name, colors: p.colors.map((h) => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16), a: 255 })) });
    const back = parsePalette('sea.json', new TextEncoder().encode(json));
    const hex8 = (x: { r: number; g: number; b: number }) => `#${[x.r, x.g, x.b].map((v) => v.toString(16).padStart(2, '0')).join('')}ff`;
    const d = addPalette(c, back.name, back.colors.map(hex8))!;
    expect(inUse(d)).toEqual({ name: 'Sea', colors: p.colors });
  });
});
