import { useEffect, useRef, useState } from 'react';
import { MODEL_SHAPES, modelShape } from '@engine/model/library';
import { TEXTURE_SIZES } from '@engine/model/unwrap';
import type { PartPlace } from '@engine/model/model';
import type { ExtrudeSettings, ModelEditorDraft, ModelEditorPart, PolyOp, PolyOpParams, SpinSettings } from '@engine/model/editor/ModelEditor';
import type { Vec3 } from '@engine/anim/space';
import { t, type I18nKey } from '../../i18n';
import { Icon } from '../icons/Icon';
import { NumberField } from '../components/Controls';
import { ColorFields, ColorPicker } from '../components/ColorPicker';
import { Popover } from '../components/Popover';
import { toHex6, type RGBA } from '@engine/core/color';
import { MenuItem } from '../components/Menu';
import { engine } from '../state/engine';
import { updateSettings, useUi } from '../state/store';
import { ActionButton, MenuButton, RibbonGroup } from './RibbonButton';

/**
 * The model editor's chrome: the Model tab (the ribbon while it's open), the parts list in the
 * side panel, and the options bar with the selected part's numbers. The editor itself (the view,
 * picking, the gizmo, every change) is the engine's ModelEditor.
 */

/** The selected part's texture size. */
function TextureSizeField({ size }: { size: number }) {
  return (
    <label className="opt" data-tip={t('model.textureSizeTip')}>
      <span>{t('model.textureSize')}</span>
      <select className="select" aria-label={t('model.textureSize')} value={size} onChange={(e) => engine.modelEditor?.setTextureSize(Number(e.target.value))}>
        {TEXTURE_SIZES.map((s) => (
          <option key={s} value={s}>
            {s} px
          </option>
        ))}
      </select>
    </label>
  );
}

/** The Model tab: the only tab while the model editor is open. */
export function ModelTab() {
  const polygons = useUi((s) => s.modelEditor?.polygons != null);
  return (
    <>
      <RibbonGroup label={t('group.modelEditor')}>
        <ActionButton id="model.done" />
      </RibbonGroup>
      {/* While editing polygons, the groups for whole parts step aside. */}
      {polygons ? null : (
      <RibbonGroup label={t('group.modelParts')}>
        <MenuButton label={t('model.addPart')} icon="plus" variant="large">
          {(close) =>
            MODEL_SHAPES.map((s) => <MenuItem key={s.id} label={t(s.labelKey)} icon="box" close={close} onSelect={() => engine.modelEditor?.addPart(s.id, t(s.labelKey))} />)
          }
        </MenuButton>
        <div className="rb-stack">
          <ActionButton id="model.duplicate" variant="small" />
          <ActionButton id="model.delete" variant="small" />
          <ActionButton id="model.rename" variant="small" />
        </div>
      </RibbonGroup>
      )}
      <RibbonGroup label={t('group.modelPolygons')}>
        <ActionButton id="model.polygons" />
        <div className="rb-stack">
          <ActionButton id="model.points" variant="small" />
          <ActionButton id="model.edges" variant="small" />
          <ActionButton id="model.faces" variant="small" />
        </div>
        <div className="rb-stack">
          <ActionButton id="model.selectAll" variant="small" />
          <ActionButton id="model.xray" variant="small" />
          <ActionButton id="model.mirrorEdits" variant="small" />
        </div>
        <div className="rb-stack">
          <ActionButton id="model.sameColor" variant="small" />
        </div>
      </RibbonGroup>
      {polygons ? (
        <RibbonGroup label={t('group.modelOps')}>
          <div className="rb-stack">
            <ActionButton id="model.op.extrude" variant="small" />
            <ActionButton id="model.op.inset" variant="small" />
            <ActionButton id="model.op.bevel" variant="small" />
          </div>
          <div className="rb-stack">
            <ActionButton id="model.op.loopCut" variant="small" />
            <ActionButton id="model.op.knife" variant="small" />
            <ActionButton id="model.op.merge" variant="small" />
          </div>
          <div className="rb-stack">
            <ActionButton id="model.op.split" variant="small" />
            <ActionButton id="model.op.fill" variant="small" />
            <ActionButton id="model.op.flip" variant="small" />
          </div>
          <div className="rb-stack">
            <ActionButton id="model.op.triangulate" variant="small" />
            <ActionButton id="model.op.delete" variant="small" />
          </div>
        </RibbonGroup>
      ) : null}
      {polygons ? null : (
        <>
          <RibbonGroup label={t('group.modelMake')}>
            <div className="rb-stack">
              <ActionButton id="model.extrude" variant="small" />
              <ActionButton id="model.spin" variant="small" />
            </div>
          </RibbonGroup>
          <RibbonGroup label={t('group.modelLook')}>
            <div className="rb-stack">
              <ActionButton id="model.mirror" variant="small" />
              <ActionButton id="model.ink" variant="small" />
            </div>
          </RibbonGroup>
        </>
      )}
      <RibbonGroup label={t('group.modelPaint')}>
        <div className="rb-stack">
          <ActionButton id="model.paint" variant="small" />
          <ActionButton id="model.erasePaint" variant="small" />
          <ActionButton id="model.fillFaces" variant="small" />
        </div>
        <div className="rb-stack">
          <ActionButton id="model.flatTexture" variant="small" />
        </div>
      </RibbonGroup>
      {/* Compact, so the tab fits with painting and polygon editing. */}
      <RibbonGroup label={t('group.modelGizmo')}>
        <div className="rb-stack">
          <ActionButton id="model.move" variant="small" />
          <ActionButton id="model.turn" variant="small" />
          <ActionButton id="model.scale" variant="small" />
        </div>
        <div className="rb-stack rb-fields">
          <ActionButton id="model.snap" variant="small" />
          <GridField />
        </div>
      </RibbonGroup>
      <RibbonGroup label={t('group.modelView')}>
        <div className="rb-stack">
          <ActionButton id="model.viewFront" variant="small" />
          <ActionButton id="model.viewSide" variant="small" />
          <ActionButton id="model.viewTop" variant="small" />
        </div>
        <div className="rb-stack">
          <ActionButton id="model.viewPerspective" variant="small" />
          <ActionButton id="model.frame" variant="small" />
          <ActionButton id="timeline" variant="small" />
        </div>
      </RibbonGroup>
    </>
  );
}

/** The grid's spacing (what moves snap to). */
function GridField() {
  const grid = useUi((s) => s.modelEditor?.grid ?? 20);
  return (
    <span className="opt tf-field" data-tip={t('model.gridTip')}>
      <span>{t('model.grid')}</span>
      <NumberField className="num tf-num" value={grid} min={1} max={1000} label={t('model.grid')} onChange={(v) => engine.modelEditor?.setGrid(v)} />
      <span className="unit">px</span>
    </span>
  );
}

/** The model's parts, in order; click one to select it (Shift or Ctrl adds it), double-click or F2 to rename it. */
export function PartsPanel() {
  const parts = useUi((s) => s.modelEditor?.parts ?? []);
  const selected = useUi((s) => s.modelEditor?.selected ?? []);
  const renaming = useUi((s) => s.partRename);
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
          {renaming === p.id ? (
            <RenameField id={p.id} name={p.name} />
          ) : (
            <button
              type="button"
              className={selected.includes(p.id) ? 'selected' : ''}
              aria-pressed={selected.includes(p.id)}
              onClick={(e) => pick(p.id, e.shiftKey || e.ctrlKey)}
              onDoubleClick={() => useUi.setState({ partRename: p.id })}
            >
              <Icon name="box" size={14} />
              <span className="part-name">{p.name}</span>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** A part's name being typed: Enter (or leaving it) keeps it, Esc doesn't. */
function RenameField({ id, name }: { id: string; name: string }) {
  const [value, setValue] = useState(name);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    if (keep && value.trim() && value !== name) engine.modelEditor?.rename(id, value);
    useUi.setState({ partRename: null });
  };
  return (
    <input
      ref={ref}
      className="text-input part-rename"
      aria-label={t('model.partName')}
      value={value}
      maxLength={200}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}

const DEG = 180 / Math.PI;

/** The options bar's name while the model editor is open. */
export function ModelEditorTitle() {
  const name = useUi((s) => s.modelEditor?.name ?? '');
  return (
    <span className="tool-name">
      <Icon name="cone" size={18} />
      {t('modelEditor.title', { name })}
    </span>
  );
}

/** The options bar's fields while the model editor is open: the selected part's place and settings by numbers. */
export function ModelEditorFields() {
  const part = useUi((s) => s.modelEditor?.part ?? null);
  const count = useUi((s) => s.modelEditor?.selected.length ?? 0);
  const draft = useUi((s) => s.modelEditor?.draft ?? null);
  const color = useUi((s) => s.modelEditor?.color ?? null);
  const look = useUi((s) => s.modelEditor?.look);
  const polygons = useUi((s) => s.modelEditor?.polygons ?? null);
  const paint = useUi((s) => s.modelEditor?.paint ?? null);
  const textureSize = useUi((s) => s.modelEditor?.textureSize ?? null);
  const flat = useUi((s) => s.modelEditor?.flat === true);
  if (draft) return <DraftFields draft={draft} />;
  if (flat && textureSize === null && (paint || !polygons)) return <span className="opt-hint">{t('model.flatPickPart')}</span>;
  if (paint)
    return (
      <>
        {textureSize !== null ? <TextureSizeField size={textureSize} /> : null}
        {polygons?.mode === 'faces' && polygons.count > 0 ? <span className="opt-hint">{t('model.paintFacesHint')}</span> : null}
      </>
    );
  if (polygons)
    return (
      <>
        <span className="opt-hint">{t(polygons.mode === 'points' ? 'model.selectedPoints' : polygons.mode === 'edges' ? 'model.selectedEdges' : 'model.selectedFaces', { n: polygons.count })}</span>
        {polygons.op ? <OpFields kind={polygons.op.kind} params={polygons.op.params} /> : null}
        {polygons.faceColor ? (
          <>
            <SwatchField label={t('model.faceColor')} value={polygons.faceColor} onChange={(c) => engine.modelEditor?.colorFaces(c)} />
            <button type="button" className="btn" data-tip={t('model.partColorTip')} onClick={() => engine.modelEditor?.colorFaces(null)}>
              {t('model.partColor')}
            </button>
          </>
        ) : null}
        {polygons.middle ? <MiddleFields middle={polygons.middle} /> : null}
      </>
    );
  if (part) return <PartFields part={part} />;
  if (count > 1 && color)
    return (
      <>
        <SwatchField label={t('model.color')} value={color} onChange={(c) => engine.modelEditor?.setColor(c)} />
        <span className="opt-hint">{t('model.partsSelected', { n: count })}</span>
      </>
    );
  return (
    <>
      {look?.outline ? (
        <>
          <span className="opt tf-field">
            <span>{t('model.inkWidth')}</span>
            <NumberField className="num tf-num" value={look.outlineWidth} min={0.5} max={50} decimals={1} label={t('model.inkWidth')} onChange={(v) => engine.modelEditor?.setLook({ outlineWidth: v })} onEnter={() => (document.activeElement as HTMLElement | null)?.blur()} />
            <span className="unit">px</span>
          </span>
          <SwatchField label={t('model.inkColor')} value={look.outlineColor} onChange={(c) => engine.modelEditor?.setLook({ outlineColor: c })} />
        </>
      ) : null}
      <span className="opt-hint">{t('model.noPart')}</span>
    </>
  );
}

/** The last operation's amounts: changing one does it again that way, in place of its step. */
function OpFields({ kind, params }: { kind: PolyOp; params: PolyOpParams }) {
  const num = (key: 'distance' | 'amount' | 'cuts', label: I18nKey, unit: string, min: number, max: number, decimals: number) => (
    <span className="opt tf-field" key={key}>
      <span>{t(label)}</span>
      <NumberField className="num tf-num" value={params[key]} min={min} max={max} decimals={decimals} label={t(label)} onChange={(v) => engine.modelEditor?.adjustOp({ [key]: v })} onEnter={() => (document.activeElement as HTMLElement | null)?.blur()} />
      <span className="unit">{unit}</span>
    </span>
  );
  return (
    <>
      <span className="opt tf-label">{t(`action.modelOp.${kind}`)}</span>
      {kind === 'extrude' ? num('distance', 'model.op.distance', 'px', -10000, 10000, 1) : null}
      {kind === 'inset' || kind === 'bevel' ? num('amount', 'model.op.amount', 'px', 0.1, 10000, 1) : null}
      {kind === 'loopCut' ? num('cuts', 'model.op.cuts', '', 1, 16, 0) : null}
      {kind === 'loopCut' && params.cuts === 1 ? (
        <span className="opt tf-field">
          <span>{t('model.op.position')}</span>
          <NumberField className="num tf-num" value={Math.round(params.position * 100)} min={2} max={98} label={t('model.op.position')} onChange={(v) => engine.modelEditor?.adjustOp({ position: v / 100 })} />
          <span className="unit">%</span>
        </span>
      ) : null}
      {kind === 'merge' ? (
        <label className="opt">
          <span>{t('model.op.merge')}</span>
          <select className="select" aria-label={t('model.op.merge')} value={params.merge} onChange={(e) => engine.modelEditor?.adjustOp({ merge: e.target.value === 'nearby' ? 'nearby' : 'middle' })}>
            <option value="middle">{t('model.op.merge.middle')}</option>
            <option value="nearby">{t('model.op.merge.nearby')}</option>
          </select>
        </label>
      ) : null}
      {kind === 'merge' && params.merge === 'nearby' ? num('distance', 'model.op.distance', 'px', 0.1, 10000, 1) : null}
    </>
  );
}

/** Where the selected points' middle is (in the part's own space): typing a number moves them all. */
function MiddleFields({ middle }: { middle: Vec3 }) {
  return (
    <>
      {(['x', 'y', 'z'] as const).map((a, i) => (
        <span className="opt tf-field" key={a}>
          <span>{t(`model.middle.${a}`)}</span>
          <NumberField className="num tf-num" value={Math.round(middle[i] * 10) / 10} min={-100000} max={100000} decimals={1} label={t(`model.middle.${a}`)} onChange={(v) => engine.modelEditor?.movePointsTo(i as 0 | 1 | 2, v)} onEnter={() => (document.activeElement as HTMLElement | null)?.blur()} />
          <span className="unit">px</span>
        </span>
      ))}
    </>
  );
}

/** The timeline showing (a part that moves has a row in it). */
function showTimeline(): void {
  const anim = useUi.getState().settings.anim;
  if (!anim.timeline) updateSettings({ anim: { ...anim, timeline: true } });
}

/** A part's spin: its speeds (turns a second) round its own axes, in a popover. */
function SpinField({ part }: { part: ModelEditorPart }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const s = part.spin;
  const spinning = s.spin !== 0 || s.tilt !== 0 || s.turn !== 0;
  const set = (key: 'spin' | 'tilt' | 'turn', v: number) => engine.modelEditor?.spinPart(part.id, { ...s, [key]: v }) && showTimeline();
  return (
    <span className="opt">
      <button ref={ref} type="button" className="btn opt-pop-btn" aria-pressed={spinning} aria-expanded={open} data-tip={t('model.spinTip')} onClick={() => setOpen((o) => !o)}>
        <Icon name="rotate-cw" size={14} />
        {t('model.spin')}
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} label={t('model.spin')} className="opt-popover">
        <div className="model-spin">
          {(['spin', 'tilt', 'turn'] as const).map((k) => (
            <span className="opt tf-field" key={k}>
              <span>{t(`model.spin.${k}`)}</span>
              <NumberField className="num tf-num" value={s[k]} min={-100} max={100} decimals={2} step={0.25} label={t(`model.spin.${k}`)} onChange={(v) => set(k, v)} />
              <span className="unit">{t('spin.unit')}</span>
            </span>
          ))}
        </div>
      </Popover>
    </span>
  );
}

/** A colour in the options bar: a swatch that opens the picker in a popover (Use colour 1 there too). */
function SwatchField({ label, value, onChange }: { label: string; value: RGBA; onChange: (c: RGBA) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const primary = useUi((s) => s.colors.primary);
  return (
    <span className="opt">
      <span>{label}</span>
      <button
        ref={ref}
        type="button"
        className="filter-swatch"
        aria-label={`${label}: ${toHex6(value)}`}
        aria-expanded={open}
        onClick={() => {
          // Picking makes one undo step however long it goes on.
          if (!open) engine.modelEditor?.startLiveChange();
          else engine.modelEditor?.endLiveChange();
          setOpen((o) => !o);
        }}
      >
        <span style={{ background: toHex6(value) }} />
      </button>
      <Popover
        anchor={ref}
        open={open}
        onClose={() => {
          engine.modelEditor?.endLiveChange();
          setOpen(false);
        }}
        label={label}
        className="opt-popover"
      >
        <div className="model-color-pop">
          <ColorPicker value={value} onChange={(c) => onChange({ ...c, a: 255 })} />
          <ColorFields value={value} onChange={(c) => onChange({ ...c, a: 255 })} />
          <button type="button" className="btn small" onClick={() => onChange({ ...primary, a: 255 })}>
            {t('filterDialog.usePrimary')}
          </button>
        </div>
      </Popover>
    </span>
  );
}

function PartFields({ part }: { part: ModelEditorPart }) {
  const place = part.place;
  const set = (change: Partial<PartPlace>) => engine.modelEditor?.setPlace(part.id, { ...place, ...change });
  const with3 = (v: Vec3, i: number, x: number): Vec3 => v.map((c, k) => (k === i ? x : c)) as Vec3;
  const field = (key: string, label: I18nKey, unit: string, value: number, min: number, max: number, decimals: number, change: (v: number) => void) => (
    <span className="opt tf-field" key={key}>
      <span>{t(label)}</span>
      <NumberField className="num tf-num" value={Math.round(value * 10 ** decimals) / 10 ** decimals} min={min} max={max} decimals={decimals} label={t(label)} onChange={change} onEnter={() => (document.activeElement as HTMLElement | null)?.blur()} />
      <span className="unit">{unit}</span>
    </span>
  );
  const def = part.shape ? modelShape(part.shape.id) : undefined;
  return (
    <>
      <button type="button" className="icon-btn" aria-pressed={part.keyed} aria-label={t(part.keyed ? 'model.keyedPart' : 'model.keyPart')} data-tip={t(part.keyed ? 'model.keyedPart' : 'model.keyPart')} onClick={() => !part.keyed && engine.modelEditor?.keyPart() && showTimeline()}>
        <Icon name={part.keyed ? 'keyframe' : 'keyframe-add'} size={16} />
      </button>
      <button type="button" className="icon-btn" aria-label={t('model.unkeyPart')} data-tip={t('model.unkeyPart')} disabled={!part.keyed} onClick={() => engine.modelEditor?.unkeyPart()}>
        <Icon name="keyframe-delete" size={16} />
      </button>
      {(['x', 'y', 'z'] as const).map((a, i) => field(`p${a}`, `model.pos.${a}` as I18nKey, 'px', place.position[i], -100000, 100000, 1, (v) => set({ position: with3(place.position, i, v) })))}
      {(['tilt', 'turn', 'spin'] as const).map((a, i) => field(`r${a}`, `model.rot.${a}` as I18nKey, '°', place.rotation[i] * DEG, -36000, 36000, 1, (v) => set({ rotation: with3(place.rotation, i, v / DEG) })))}
      {(['x', 'y', 'z'] as const).map((a, i) => field(`s${a}`, `model.scale.${a}` as I18nKey, '%', place.scale[i] * 100, -100000, 100000, 1, (v) => set({ scale: with3(place.scale, i, Math.abs(v) < 1 ? (v < 0 ? -0.01 : 0.01) : v / 100) })))}
      {def && part.shape
        ? def.params.map((p) => field(`k${p.key}`, p.labelKey, p.unit ?? '', part.shape!.params[p.key], p.min, p.max, 0, (v) => engine.modelEditor?.reshape(part.id, { [p.key]: Math.round(v) })))
        : null}
      {(['x', 'y', 'z'] as const).map((a, i) => field(`v${a}`, `model.pivot.${a}` as I18nKey, 'px', part.pivot[i], -100000, 100000, 1, (v) => engine.modelEditor?.setPivot(part.id, with3(part.pivot, i, v))))}
      <SpinField part={part} />
      <SwatchField label={t('model.color')} value={part.color} onChange={(c) => engine.modelEditor?.setColor(c)} />
      {part.profile ? <ProfileSettings settings={part.profile} onChange={(change) => engine.modelEditor?.reprofile(part.id, change)} /> : null}
    </>
  );
}

type ProfileChange = Partial<ExtrudeSettings> | Partial<SpinSettings>;

/** Thickness and bevel (Extrude), or sides, angle and axis (Spin). */
function ProfileSettings({ settings, onChange }: { settings: (ExtrudeSettings & { kind: 'extrude' }) | (SpinSettings & { kind: 'spin' }); onChange: (change: ProfileChange) => void }) {
  const num = (key: string, label: I18nKey, unit: string, value: number, min: number, max: number, change: (v: number) => ProfileChange) => (
    <span className="opt tf-field" key={key}>
      <span>{t(label)}</span>
      <NumberField className="num tf-num" value={Math.round(value)} min={min} max={max} label={t(label)} onChange={(v) => onChange(change(v))} onEnter={() => (document.activeElement as HTMLElement | null)?.blur()} />
      <span className="unit">{unit}</span>
    </span>
  );
  if (settings.kind === 'extrude')
    return (
      <>
        {num('depth', 'model.depth', 'px', settings.depth, 1, 4096, (v) => ({ depth: v }))}
        {num('bevel', 'model.bevel', 'px', settings.bevel, 0, 1024, (v) => ({ bevel: v }))}
        {num('bevelSteps', 'model.bevelSteps', '', settings.bevelSteps, 1, 8, (v) => ({ bevelSteps: Math.round(v) }))}
      </>
    );
  return (
    <>
      {num('sides', 'model.sides', '', settings.sides, 3, 64, (v) => ({ sides: Math.round(v) }))}
      {num('angle', 'model.angle', '°', settings.angle * DEG, 1, 360, (v) => ({ angle: v / DEG }))}
      <label className="opt">
        <span>{t('model.axis')}</span>
        <select className="select" aria-label={t('model.axis')} value={settings.axis} onChange={(e) => onChange({ axis: e.target.value === 'horizontal' ? 'horizontal' : 'vertical' })}>
          <option value="vertical">{t('model.axis.vertical')}</option>
          <option value="horizontal">{t('model.axis.horizontal')}</option>
        </select>
      </label>
    </>
  );
}

/** While an outline is made: where it comes from, the settings, and Make or Cancel. */
function DraftFields({ draft }: { draft: ModelEditorDraft }) {
  // Shapes come and go with the picture.
  useUi((s) => s.history);
  const extrude = useUi((s) => s.modelEditor?.extrude);
  const spin = useUi((s) => s.modelEditor?.spin);
  const choices = engine.anim.pathChoices();
  const key = (c: { layerId: string; objectId: string; sub: number }) => `${c.layerId}/${c.objectId}/${c.sub}`;
  const current = draft.source === null ? '' : String(choices.findIndex((c) => key(c) === draft.source));
  return (
    <>
      <span className="opt tf-label">{t(draft.kind === 'extrude' ? 'model.draft.extrude' : 'model.draft.spin')}</span>
      <label className="opt">
        <span>{t('model.outline')}</span>
        <select
          className="select"
          aria-label={t('model.outline')}
          value={current}
          onChange={(e) => {
            const c = e.target.value === '' ? null : choices[Number(e.target.value)];
            if (c) engine.outlineForModel({ layerId: c.layerId, objectId: c.objectId, sub: c.sub });
          }}
        >
          <option value="">{t('model.outlineDrawn')}</option>
          {choices.map((c, i) => (
            <option key={key(c)} value={String(i)}>
              {c.part === null ? t('piece.pathItem', { layer: c.layerName, n: c.shape }) : t('piece.pathPart', { layer: c.layerName, n: c.shape, part: c.part })}
            </option>
          ))}
        </select>
      </label>
      {draft.kind === 'extrude' && extrude ? <ProfileSettings settings={{ kind: 'extrude', ...extrude }} onChange={(c) => engine.modelEditor?.setExtrude(c as Partial<ExtrudeSettings>)} /> : null}
      {draft.kind === 'spin' && spin ? <ProfileSettings settings={{ kind: 'spin', ...spin }} onChange={(c) => engine.modelEditor?.setSpin(c as Partial<SpinSettings>)} /> : null}
      <button type="button" className="btn primary" disabled={!draft.ready} onClick={() => engine.modelEditor?.finishProfile()}>
        {t('model.make')}
      </button>
      <button type="button" className="btn" onClick={() => engine.modelEditor?.cancelProfile()}>
        {t('dialog.cancel')}
      </button>
    </>
  );
}
