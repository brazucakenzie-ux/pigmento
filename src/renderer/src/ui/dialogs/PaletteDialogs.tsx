import { useState } from 'react';
import { t } from '../../i18n';
import { Dialog } from '../components/Dialog';
import { closeDialog, useUi } from '../state/store';
import { changeColors, paletteName } from '../services/palette';
import { addPalette, deletePalette, duplicatePalette, renamePalette } from '../services/paletteOps';

/** New, Rename or Duplicate a palette of custom colours: its name. */
export function PaletteNameDialog({ mode, index }: { mode: 'new' | 'rename' | 'duplicate'; index: number }) {
  const colors = useUi((s) => s.settings.colors);
  const p = colors.palettes[index];
  const [name, setName] = useState(() =>
    mode === 'rename' && p ? paletteName(p, index) : mode === 'duplicate' && p ? t('palette.copyName', { name: paletteName(p, index) }) : t('palette.newName', { n: colors.palettes.length + 1 }),
  );
  const submit = () => {
    const v = name.trim();
    if (!v) return;
    const now = useUi.getState().settings.colors;
    changeColors(mode === 'rename' ? renamePalette(now, index, v) : mode === 'duplicate' ? duplicatePalette(now, index, v) : addPalette(now, v));
    closeDialog();
  };
  return (
    <Dialog title={t(`dialog.paletteName.${mode}`)} onCancel={closeDialog} onSubmit={submit} submitDisabled={!name.trim()}>
      <div className="field">
        <label htmlFor="palette-name">{t('dialog.paletteName.name')}</label>
        <input id="palette-name" className="text-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </div>
    </Dialog>
  );
}

/** Delete a palette of custom colours, after saying it can't be undone. */
export function DeletePaletteDialog({ index }: { index: number }) {
  const colors = useUi((s) => s.settings.colors);
  const p = colors.palettes[index];
  const submit = () => {
    changeColors(deletePalette(useUi.getState().settings.colors, index));
    closeDialog();
  };
  return (
    <Dialog title={t('dialog.deletePalette.title')} onCancel={closeDialog} onSubmit={submit} submitLabel={t('dialog.deletePalette.confirm')}>
      <p>{t('dialog.deletePalette.body', { name: p ? paletteName(p, index) : '', count: p?.colors.length ?? 0 })}</p>
    </Dialog>
  );
}
