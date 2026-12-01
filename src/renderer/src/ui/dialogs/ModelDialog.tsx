import { useEffect, useMemo, useRef, useState } from 'react';
import type { RGBA } from '@engine/core/color';
import { MODEL_SHADE } from '@engine/anim/AnimationController';
import { MODEL_SHAPES, modelFromShape, modelShape, shapeParams, type ModelShapeId } from '@engine/model/library';
import { DEFAULT_LOOK, type Model, type ModelLook } from '@engine/model/model';
import { modelPreview } from '@engine/model/modelDraw';
import { t } from '../../i18n';
import { Dialog } from '../components/Dialog';
import { Checkbox, NumberField } from '../components/Controls';
import { ColorSwatchField } from '../components/ColorPicker';
import { engine } from '../state/engine';
import { closeDialog, updateSettings, useUi } from '../state/store';

const PREVIEW_W = 280;
const PREVIEW_H = 180;
/** The preview's tilt, and how fast it turns (radians a second). */
const PREVIEW_TILT = (-20 * Math.PI) / 180;
const PREVIEW_SPEED = 0.8;

/** A new model's colour: light enough for its faces' shading to show. */
const CLAY: RGBA = { r: 188, g: 196, b: 214, a: 255 };

const sameColor = (a: RGBA, b: RGBA) => a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;

/**
 * Model maker: a 3D shape from the library, with its sizes, sides, colour and ink, made a model
 * in the middle of the picture on the active layer, turned a little so it shows in 3D (one undo
 * step). Given a model piece, it edits that model instead (one undo step), its place and moves
 * kept. A preview shows the model turning (still, with reduced motion).
 */
export function ModelDialog({ piece }: { piece?: string }) {
  const primary = useUi((s) => s.colors.primary);
  // The model being edited, as it was when the dialog opened.
  const [editing] = useState<Model | null>(() => (piece ? (engine.anim.piece(piece)?.model ?? null) : null));
  const part = editing && editing.parts.length === 1 ? editing.parts[0] : null;
  // Its shape and colour can be set again while it's one part made from the library.
  const reshapable = !editing || !!part?.shape;
  const [shape, setShape] = useState<ModelShapeId>(part?.shape?.id ?? 'box');
  const [values, setValues] = useState<Record<string, number>>(() => ({ ...(part?.shape?.params ?? {}) }));
  const [color, setColor] = useState<RGBA>(() => (part ? { ...part.color } : { ...CLAY }));
  const [look, setLook] = useState<ModelLook>(() => ({ ...(editing?.look ?? DEFAULT_LOOK) }));
  const def = modelShape(shape)!;
  const params = shapeParams(def, values);
  const paramsKey = JSON.stringify(params);

  // The model as the dialog has it now (the edited one keeps its mesh while its shape is unchanged).
  const model = useMemo((): Model | null => {
    if (editing && !part) return { parts: editing.parts, look };
    if (editing && part && !part.shape) return { parts: [{ ...part, color }], look };
    const made = modelFromShape(shape, JSON.parse(paramsKey) as Record<string, number>, color, t(def.labelKey));
    if (!part) return { ...made, look };
    const same = part.shape?.id === shape && JSON.stringify(part.shape.params) === paramsKey;
    const p = made.parts[0];
    return { parts: [{ ...part, color, mesh: same ? part.mesh : p.mesh, shape: p.shape, name: same ? part.name : p.name }], look };
  }, [editing, part, shape, paramsKey, color, look, def]);

  const ok = () => {
    closeDialog();
    if (!model) return;
    if (piece && editing) {
      const unchanged =
        (!part || (sameColor(part.color, color) && (!part.shape || (part.shape.id === shape && JSON.stringify(part.shape.params) === paramsKey)))) &&
        look.outline === editing.look.outline &&
        look.outlineWidth === editing.look.outlineWidth &&
        sameColor(look.outlineColor, editing.look.outlineColor);
      if (!unchanged) engine.anim.setModel(piece, model);
      return;
    }
    if (!engine.addModel(model)) return;
    // Straight on to turning it, with the timeline showing (as for a new box).
    engine.setTool('plane');
    const anim = useUi.getState().settings.anim;
    if (!anim.timeline) updateSettings({ anim: { ...anim, timeline: true } });
  };
  return (
    <Dialog
      title={t(editing ? 'dialog.model.editTitle' : 'dialog.model.title')}
      className="model-dialog"
      onCancel={closeDialog}
      onSubmit={ok}
      submitLabel={editing ? undefined : t('dialog.model.make')}
    >
      <p className="dialog-note">{t(editing ? 'dialog.model.editNote' : 'dialog.model.note')}</p>
      {model ? <ModelPreview model={model} /> : null}
      {reshapable ? (
        <>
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
        </>
      ) : null}
      {!editing || part ? (
        <div className="field">
          <label>{t('dialog.model.color')}</label>
          <div className="model-color">
            <ColorSwatchField value={color} onChange={setColor} label={t('dialog.model.color')} primary={primary} />
          </div>
        </div>
      ) : null}
      <div className="field">
        <span />
        <Checkbox checked={look.outline} label={t('dialog.model.outline')} onChange={(v) => setLook((l) => ({ ...l, outline: v }))} />
      </div>
      {look.outline ? (
        <>
          <div className="field">
            <label>{t('dialog.model.outlineWidth')}</label>
            <div className="row">
              <NumberField value={look.outlineWidth} min={0.5} max={50} decimals={1} label={t('dialog.model.outlineWidth')} onChange={(v) => setLook((l) => ({ ...l, outlineWidth: v }))} />
              <span className="unit">px</span>
            </div>
          </div>
          <div className="field">
            <label>{t('dialog.model.outlineColor')}</label>
            <div className="model-color">
              <ColorSwatchField value={look.outlineColor} onChange={(c) => setLook((l) => ({ ...l, outlineColor: c }))} label={t('dialog.model.outlineColor')} primary={primary} />
            </div>
          </div>
        </>
      ) : null}
    </Dialog>
  );
}

/** The model turning slowly, lit by the picture's light (still with reduced motion). */
function ModelPreview({ model }: { model: Model }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // It keeps turning from where it was when the model changes.
  const t0 = useRef(performance.now());
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const light = { ...engine.doc.light };
    const draw = (turn: number) => {
      const data = modelPreview(model, PREVIEW_W, PREVIEW_H, PREVIEW_TILT, turn, light, MODEL_SHADE);
      ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, PREVIEW_W, PREVIEW_H), 0, 0);
    };
    const start = (-30 * Math.PI) / 180;
    if (engine.reducedMotion) {
      draw(start);
      return;
    }
    let frame = 0;
    const tick = (now: number) => {
      draw(start + ((now - t0.current) / 1000) * PREVIEW_SPEED);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [model]);
  return <canvas ref={ref} className="model-preview" width={PREVIEW_W} height={PREVIEW_H} role="img" aria-label={t('dialog.model.preview')} />;
}
