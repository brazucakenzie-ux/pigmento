import { t } from '../../i18n';
import { Icon } from '../icons/Icon';
import { engine } from '../state/engine';
import { useUi } from '../state/store';
import { ActionButton, RibbonGroup } from './RibbonButton';

/**
 * The model editor's chrome: the Model tab (the ribbon while it's open), the parts list in the
 * side panel, and the options bar. The editor itself (the view, picking, every change) is the
 * engine's ModelEditor.
 */

/** The Model tab: the only tab while the model editor is open. */
export function ModelTab() {
  return (
    <>
      <RibbonGroup label={t('group.modelEditor')}>
        <ActionButton id="model.done" />
      </RibbonGroup>
      <RibbonGroup label={t('group.modelView')}>
        <ActionButton id="model.viewFront" />
        <ActionButton id="model.viewSide" />
        <ActionButton id="model.viewTop" />
        <ActionButton id="model.viewPerspective" />
        <ActionButton id="model.frame" />
      </RibbonGroup>
    </>
  );
}

/** The model's parts, in order; click one to select it (Shift or Ctrl adds it to the selection). */
export function PartsPanel() {
  const parts = useUi((s) => s.modelEditor?.parts ?? []);
  const selected = useUi((s) => s.modelEditor?.selected ?? []);
  const pick = (id: string, add: boolean) => {
    const ed = engine.modelEditor;
    if (!ed) return;
    if (!add) ed.select([id]);
    else ed.select(selected.includes(id) ? selected.filter((p) => p !== id) : [...selected, id]);
  };
  return (
    <ul className="parts-list" aria-label={t('panel.parts')}>
      {parts.map((p) => (
        <li key={p.id}>
          <button type="button" className={selected.includes(p.id) ? 'selected' : ''} aria-pressed={selected.includes(p.id)} onClick={(e) => pick(p.id, e.shiftKey || e.ctrlKey)}>
            <Icon name="box" size={14} />
            <span className="part-name">{p.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The options bar while the model editor is open. */
export function ModelEditorBar() {
  const name = useUi((s) => s.modelEditor?.name ?? '');
  return (
    <div className="optionsbar" role="toolbar" aria-label={t('a11y.toolOptions')}>
      <span className="tool-name">
        <Icon name="cone" size={18} />
        {t('modelEditor.title', { name })}
      </span>
    </div>
  );
}
