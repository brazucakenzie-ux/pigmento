import { parseHex, type RGBA } from '@engine/core/color';
import { PaletteError, paletteToJson, parsePalette } from '@engine/io/palette';
import type { CustomPalette } from '@shared/settings';
import { t } from '../../i18n';
import { PALETTE } from '../app/paletteDefaults';
import { showToast, updateSettings, useUi } from '../state/store';
import { addColor, addPalette, inUse, topRowsFrom, type ColorSettings } from './paletteOps';

const hex6 = (c: RGBA) => `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const hex8 = (c: RGBA) => `${hex6(c)}${c.a.toString(16).padStart(2, '0')}`;

/** The top rows of the Colours group: a palette chosen for them, or Pigmento's 24. */
export function activePalette(): string[] {
  return useUi.getState().settings.colors.palette ?? PALETTE;
}

/** A palette of custom colours' name as shown: its own, or "My colours" for the first one unnamed. */
export function paletteName(p: CustomPalette, index: number): string {
  return p.name || (index === 0 ? t('palette.mine') : t('palette.untitled'));
}

/** Applies a change to the colour settings; false when it couldn't be made. */
export function changeColors(next: ColorSettings | null): boolean {
  if (!next) return false;
  updateSettings({ colors: next });
  return true;
}

/** Adds a colour to the start of the palette in use (one it has moves there), or says it's full. */
export function addCustomColor(c: RGBA): boolean {
  if (changeColors(addColor(useUi.getState().settings.colors, hex8(c)))) return true;
  showToast({ kind: 'info', key: 'notice.paletteFull' });
  return false;
}

/** A new palette of custom colours from a palette file (JSON, GIMP .gpl or Adobe .ase), put in use. */
export async function importPaletteFile(): Promise<boolean> {
  let file: { name: string; bytes: Uint8Array } | null;
  try {
    file = await window.pigmento.files.openAsset('palette');
  } catch {
    showToast({ kind: 'error', key: 'error.paletteInvalid', params: { name: '' } });
    return false;
  }
  if (!file) return false;
  try {
    const p = parsePalette(file.name, file.bytes);
    const name = p.name.trim() || file.name.replace(/\.[^.]+$/, '');
    const next = addPalette(useUi.getState().settings.colors, name, p.colors.map(hex8));
    if (!next) {
      showToast({ kind: 'info', key: 'notice.palettesFull' });
      return false;
    }
    changeColors(next);
    showToast({ kind: 'info', key: 'notice.paletteImported', params: { name: file.name, count: Math.min(p.colors.length, inUse(next).colors.length) } });
    return true;
  } catch (err) {
    showToast({ kind: 'error', key: 'error.paletteInvalid', params: { name: file.name } });
    if (!(err instanceof PaletteError)) console.error(err);
    return false;
  }
}

/** Saves the palette in use as a Pigmento palette (.json). */
export async function exportPaletteFile(): Promise<boolean> {
  const s = useUi.getState().settings.colors;
  const p = inUse(s);
  const name = paletteName(p, s.palettes.indexOf(p));
  const colors = p.colors.map((h) => parseHex(h)).filter((c): c is RGBA => c !== null);
  const bytes = new TextEncoder().encode(paletteToJson({ name, colors }));
  let saved: string | null;
  try {
    saved = await window.pigmento.files.saveAsset('palette', `${name}.json`, bytes);
  } catch {
    showToast({ kind: 'error', key: 'error.paletteSave' });
    return false;
  }
  if (!saved) return false;
  showToast({ kind: 'info', key: 'notice.paletteExported', params: { name: saved.split(/[\\/]/).pop() ?? saved } });
  return true;
}

/** A palette's colours in the top rows, in place of Pigmento's 24. */
export function useForTopRows(index: number): boolean {
  return changeColors(topRowsFrom(useUi.getState().settings.colors, index));
}

/** Pigmento's 24 colours back in the top rows. */
export function resetPalette(): void {
  const colors = useUi.getState().settings.colors;
  const next = { ...colors };
  delete next.palette;
  updateSettings({ colors: next });
}
