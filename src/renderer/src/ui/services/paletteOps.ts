import { MAX_PALETTE_COLORS, MAX_PALETTES, type CustomPalette, type Settings } from '@shared/settings';

/**
 * Changes to the colour settings' palettes of custom colours, as plain functions: each takes the
 * colour settings and gives new ones, or null when the change can't be made (a full palette, the
 * last palette deleted…). The store and the UI apply them (palette.ts).
 */
export type ColorSettings = Settings['colors'];

/** The index of the palette in use (kept inside the list). */
export const activeIndex = (c: ColorSettings): number => Math.min(Math.max(0, c.active), c.palettes.length - 1);

/** The palette in use. */
export const inUse = (c: ColorSettings): CustomPalette => c.palettes[activeIndex(c)];

const withPalette = (c: ColorSettings, i: number, p: CustomPalette): ColorSettings => ({ ...c, palettes: c.palettes.map((q, k) => (k === i ? p : q)) });

const norm = (hex: string): string => hex.toLowerCase();

/**
 * Adds a colour (#rrggbbaa) to the start of the palette in use; one it already has moves to the
 * start. Null when the palette is full.
 */
export function addColor(c: ColorSettings, hex: string): ColorSettings | null {
  const i = activeIndex(c);
  const p = c.palettes[i];
  const h = norm(hex);
  const rest = p.colors.filter((x) => norm(x) !== h);
  if (rest.length >= MAX_PALETTE_COLORS) return null;
  return withPalette(c, i, { ...p, colors: [h, ...rest] });
}

/** Takes the colour at `index` out of the palette in use. */
export function removeColor(c: ColorSettings, index: number): ColorSettings | null {
  const i = activeIndex(c);
  const p = c.palettes[i];
  if (index < 0 || index >= p.colors.length) return null;
  return withPalette(c, i, { ...p, colors: p.colors.filter((_, k) => k !== index) });
}

/** Moves the colour at `from` to `to` (both in the palette in use; `to` is kept inside it). */
export function moveColor(c: ColorSettings, from: number, to: number): ColorSettings | null {
  const i = activeIndex(c);
  const p = c.palettes[i];
  if (from < 0 || from >= p.colors.length) return null;
  const dest = Math.min(p.colors.length - 1, Math.max(0, to));
  if (dest === from) return null;
  const colors = [...p.colors];
  const [moved] = colors.splice(from, 1);
  colors.splice(dest, 0, moved);
  return withPalette(c, i, { ...p, colors });
}

const nameOf = (name: string): string => name.trim().slice(0, 60);

/** A new palette with these colours (an empty one, a copy or an imported file), put in use. Null when there are as many as can be. */
export function addPalette(c: ColorSettings, name: string, colors: readonly string[] = []): ColorSettings | null {
  if (c.palettes.length >= MAX_PALETTES) return null;
  const seen = new Set<string>();
  const kept = colors.map(norm).filter((h) => (seen.has(h) ? false : (seen.add(h), true))).slice(0, MAX_PALETTE_COLORS);
  return { ...c, palettes: [...c.palettes, { name: nameOf(name), colors: kept }], active: c.palettes.length };
}

export function renamePalette(c: ColorSettings, index: number, name: string): ColorSettings | null {
  const p = c.palettes[index];
  if (!p) return null;
  return withPalette(c, index, { ...p, name: nameOf(name) });
}

/** A copy of a palette, named `name`, put in use. */
export function duplicatePalette(c: ColorSettings, index: number, name: string): ColorSettings | null {
  const p = c.palettes[index];
  if (!p) return null;
  return addPalette(c, name, p.colors);
}

/** Deletes a palette; the one before it (or the first) comes into use if it was. Null for the last one left. */
export function deletePalette(c: ColorSettings, index: number): ColorSettings | null {
  if (c.palettes.length <= 1 || !c.palettes[index]) return null;
  const was = activeIndex(c);
  const active = was > index ? was - 1 : was === index ? Math.max(0, index - 1) : was;
  return { ...c, palettes: c.palettes.filter((_, k) => k !== index), active };
}

export function setActivePalette(c: ColorSettings, index: number): ColorSettings | null {
  if (!c.palettes[index] || index === activeIndex(c)) return null;
  return { ...c, active: index };
}

/** A palette's colours for the top rows, in place of Pigmento's 24 (#rrggbb, repeats dropped). Null for an empty palette. */
export function topRowsFrom(c: ColorSettings, index: number): ColorSettings | null {
  const p = c.palettes[index];
  if (!p || p.colors.length === 0) return null;
  const seen = new Set<string>();
  const rows = p.colors.map((h) => norm(h).slice(0, 7)).filter((h) => (seen.has(h) ? false : (seen.add(h), true)));
  return { ...c, palette: rows };
}
