import { useState } from 'react';
import { MODEL_SHAPES, modelFromShape, modelShape, shapeParams, type ModelShapeId } from '@engine/model/library';
import { t } from '../../i18n';
import { Dialog } from '../components/Dialog';
import { NumberField } from '../components/Controls';
import { ColorFields } from '../components/ColorPicker';
import { engine } from '../state/engine';
import { closeDialog, updateSettings, useUi } from '../state/store';

/**
 * Model maker: a 3D shape from the library, with its sizes, sides and colour, made a model in the
 * middle of the picture on the active layer, turned a little so it shows in 3D (one undo step).
 */
export function ModelDialog() {
  const primary = useUi((s) => s.colors.primary);
  const [shape, setShape] = useState<ModelShapeId>('box');
  const [values, setValues] = useState<Record<string, number>>({});
  const [color, setColor] = useState({ ...primary, a: 255 });
  const def = modelShape(shape)!;
  const params = shapeParams(def, values);
  const ok = () => {
    closeDialog();
    if (!engine.addModel(modelFromShape(shape, params, color, t(def.labelKey)))) return;
    // Straight on to turning it, with the timeline showing (as for a new box).
    engine.setTool('plane');
    const anim = useUi.getState().settings.anim;
    if (!anim.timeline) updateSettings({ anim: { ...anim, timeline: true } });
  };
  return (
    <Dialog title={t('dialog.model.title')} onCancel={closeDialog} onSubmit={ok} submitLabel={t('dialog.model.make')}>
      <p className="dialog-note">{t('dialog.model.note')}</p>
      <div className="field">
        <label htmlFor="model-shape">{t('dialog.model.shape')}</label>
        <select id="model-shape" className="select" value={shape} onChange={(e) => setShape(e.target.value as ModelShapeId)}>
          {MODEL_SHAPES.map((s) => (
            <option key={s.id} value={s.id}>
              {t(s.labelKey)}
            </option>
          ))}
        </select>
      </div>
      {def.params.map((p) => (
        <div className="field" key={p.key}>
          <label>{t(p.labelKey)}</label>
          <div className="row">
            <NumberField value={params[p.key]} min={p.min} max={p.max} label={t(p.labelKey)} onChange={(v) => setValues((old) => ({ ...old, [p.key]: Math.round(v) }))} />
            {p.unit ? <span className="unit">{p.unit}</span> : null}
          </div>
        </div>
      ))}
      <div className="field">
        <label>{t('dialog.model.color')}</label>
        <ColorFields value={color} onChange={(c) => setColor({ ...c, a: 255 })} />
      </div>
    </Dialog>
  );
}
