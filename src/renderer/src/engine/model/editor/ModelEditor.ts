import type { RGBA } from '../../core/color';
import type { Point, Rect } from '../../core/geometry';
import { frameChain, frameInvert, IDENTITY_FRAME, type Frame } from '../../anim/frames';
import type { Piece } from '../../anim/piece';
import type { Light, Vec3 } from '../../anim/space';
import type { I18nKey, I18nParams } from '../../../i18n';
import type { Overlay } from '../../render/Overlay';
import type { ModelShapeId } from '../library';
import { modelBounds, partFrames, type Model, type PartPlace } from '../model';
import { modelPick, screenModelAt, type ScreenModel } from '../modelDraw';
import { focalLength, fitView, gridPlane, namedView, orbit, pan, projectPoint, startView, viewFrame, viewName, viewRotation, viewSpace, zoomAt, type ModelCamera, type ModelViewName } from './modelCamera';
import { alongLine, axisRotation, gizmoShape, hitGizmo, onViewPlane, viewDirection, type GizmoHandle, type GizmoMode, type GizmoShape } from './gizmo';
import { addPart, clonePlace, deleteParts, duplicateParts, partBoxes, placeFromFrame, placePart, renamePart, reshapePart } from './partOps';

/**
 * The model editor: one model piece's model, seen in a view of its own that turns, slides and
 * zooms, with a ground grid and axes, its parts to select, and a gizmo to move, turn and stretch
 * them. It never holds the model itself: every change goes to the piece as one undo step
 * (AnimationController.setModel), so undo, redo and the picture always agree with what it shows.
 * While a part is being dragged, the editor shows the change (its preview) and makes the step
 * when the drag ends.
 */

export interface ModelEditorHost {
  readonly anim: { piece(id: string | null): Piece | null; setModel(id: string, model: Model, label?: I18nKey): boolean };
  readonly doc: { readonly light: Light };
  /** Something the editor shows changed: draw it again and tell the interface. */
  editorChanged(): void;
  notify(kind: 'info' | 'error', key: I18nKey, params?: I18nParams): void;
}

export interface ModelEditorPart {
  id: string;
  name: string;
  place: PartPlace;
  color: RGBA;
  /** The library shape it's made from, with its settings, while it's still just that shape. */
  shape: { id: ModelShapeId; params: Record<string, number> } | null;
}

export interface ModelEditorInfo {
  pieceId: string;
  name: string;
  /** The named view it's looking from, or null when turned by hand. */
  view: ModelViewName | null;
  parts: { id: string; name: string; parent: string | null }[];
  selected: string[];
  /** The one part selected, for its numbers in the options bar. */
  part: ModelEditorPart | null;
  tool: GizmoMode;
  snap: boolean;
  /** The grid's spacing, in model pixels. */
  grid: number;
}

/** Colours for the editor's view (from the theme). */
export interface ModelEditorColors {
  grid: string;
  accent: string;
}

/** Draws a model's triangles onto the view (the GPU, or the CPU if it can't). */
export type PaintModel = (ctx: CanvasRenderingContext2D, sm: ScreenModel, area: Rect) => void;

const AXIS_COLORS = ['#e5484d', '#46a758', '#3e7bfa'];
const HOT = '#ffc53d';
/** A press that moves less than this is a click. */
const CLICK_SLOP = 4;
/** How near (view pixels) a part's side must come to another's to snap to it. */
const SNAP_PX = 8;
export const DEFAULT_GRID = 20;
export const MIN_GRID = 1;
export const MAX_GRID = 1000;
const TURN_STEP = (15 * Math.PI) / 180;
const SCALE_STEP = 0.05;
const WORLD_AXES: Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

interface ViewDrag {
  kind: 'orbit' | 'pan' | 'click';
  id: number;
  start: Point;
  last: Point;
  shift: boolean;
}

interface GizmoDrag {
  kind: 'gizmo';
  id: number;
  handle: GizmoHandle;
  mode: GizmoMode;
  start: Point;
  /** The model and its parts' frames when the drag began. */
  model: Model;
  frames: Map<string, Frame>;
  /** The parts that move (selected ones that don't sit on another selected one). */
  moving: string[];
  pivot: Vec3;
  axes: Vec3[];
  gizmo: GizmoShape;
  along: number;
  onPlane: Vec3;
}

export class ModelEditor {
  camera: ModelCamera;
  selected: string[] = [];
  grid = DEFAULT_GRID;
  tool: GizmoMode = 'move';
  snap = true;
  private w: number;
  private h: number;
  private drag: ViewDrag | GizmoDrag | null = null;
  /** The model as a drag has it, until the drag ends. */
  private preview: Model | null = null;
  private hover: GizmoHandle | null = null;

  constructor(
    private readonly host: ModelEditorHost,
    readonly pieceId: string,
    w: number,
    h: number,
  ) {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    const m = this.model;
    this.camera = m ? startView(m, this.w, this.h) : { yaw: 0, pitch: 0, scale: 1, target: [0, 0, 0], ortho: false };
  }

  get piece(): Piece | null {
    const p = this.host.anim.piece(this.pieceId);
    return p?.model ? p : null;
  }

  /** The piece's model (not a drag's preview). */
  get model(): Model | null {
    return this.piece?.model ?? null;
  }

  /** What the view shows: a drag's preview, or the model. */
  get shown(): Model | null {
    return this.preview ?? this.model;
  }

  get size(): { w: number; h: number } {
    return { w: this.w, h: this.h };
  }

  /** The view's size changed (CSS px). */
  resize(w: number, h: number): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
  }

  /** After undo, redo or any change to the picture: false when the model is gone (the editor closes). */
  refresh(): boolean {
    const m = this.model;
    if (!m) return false;
    const ids = new Set(m.parts.map((p) => p.id));
    this.selected = this.selected.filter((id) => ids.has(id));
    return true;
  }

  info(): ModelEditorInfo {
    const p = this.piece;
    const m = this.shown;
    const one = m && this.selected.length === 1 ? m.parts.find((q) => q.id === this.selected[0]) : undefined;
    return {
      pieceId: this.pieceId,
      name: p?.name ?? '',
      view: viewName(this.camera),
      parts: m ? m.parts.map((q) => ({ id: q.id, name: q.name, parent: q.parent })) : [],
      selected: [...this.selected],
      part: one ? { id: one.id, name: one.name, place: clonePlace(one.place), color: { ...one.color }, shape: one.shape ? { id: one.shape.id, params: { ...one.shape.params } } : null } : null,
      tool: this.tool,
      snap: this.snap,
      grid: this.grid,
    };
  }

  private changed(): void {
    this.host.editorChanged();
  }

  // ---- the view ---------------------------------------------------------------------------

  setView(name: ModelViewName): void {
    this.camera = namedView(this.camera, name);
    this.changed();
  }

  /** Bring the selected parts (or the whole model) into view. */
  frame(): void {
    const m = this.model;
    if (!m) return;
    const chosen = this.selected.length ? { ...m, parts: m.parts.filter((p) => this.selected.includes(p.id)) } : m;
    this.camera = fitView(this.camera, this.w, this.h, modelBounds(chosen) ?? modelBounds(m));
    this.changed();
  }

  select(ids: readonly string[]): void {
    const m = this.model;
    const known = new Set(m?.parts.map((p) => p.id) ?? []);
    const next = ids.filter((id, i) => known.has(id) && ids.indexOf(id) === i);
    if (next.length === this.selected.length && next.every((id, i) => id === this.selected[i])) return;
    this.selected = next;
    this.changed();
  }

  setTool(mode: GizmoMode): void {
    if (this.tool === mode) return;
    this.tool = mode;
    this.hover = null;
    this.changed();
  }

  setSnap(on: boolean): void {
    this.snap = on;
    this.changed();
  }

  setGrid(size: number): void {
    const g = Math.max(MIN_GRID, Math.min(MAX_GRID, Math.round(size)));
    if (!Number.isFinite(g) || g === this.grid) return;
    this.grid = g;
    this.changed();
  }

  // ---- changes (each one undo step) -----------------------------------------------------------

  private apply(next: Model, label: I18nKey): boolean {
    const m = this.model;
    if (!m || next === m) return false;
    return this.host.anim.setModel(this.pieceId, next, label);
  }

  /** A library part in the middle of the view, on the grid, selected. */
  addPart(shape: ModelShapeId, name: string, params: Readonly<Record<string, number>> = {}): boolean {
    const m = this.model;
    if (!m) return false;
    const g = this.grid;
    const at = this.camera.target.map((v) => Math.round(v / g) * g) as Vec3;
    const like = m.parts.find((p) => p.id === this.selected[0]) ?? m.parts[0];
    const { model, id } = addPart(m, shape, params, like?.color ?? { r: 188, g: 196, b: 214, a: 255 }, name, { position: at, rotation: [0, 0, 0], scale: [1, 1, 1] });
    if (!this.apply(model, 'history.modelAddPart')) return false;
    this.select([id]);
    return true;
  }

  /** Copies of the selected parts, a grid step to the right, selected. */
  duplicate(): boolean {
    const m = this.model;
    if (!m || !this.selected.length) return false;
    const { model, ids } = duplicateParts(m, this.selected, [this.grid, 0, 0]);
    if (!ids.length || !this.apply(model, 'history.modelDuplicatePart')) return false;
    this.select(ids);
    return true;
  }

  /** The selected parts taken out (never the last one: a model needs a part, and says so). */
  deleteSelected(): boolean {
    const m = this.model;
    if (!m || !this.selected.length) return false;
    const next = deleteParts(m, this.selected);
    if (!next) {
      this.host.notify('error', 'notice.modelLastPart');
      return false;
    }
    if (!this.apply(next, 'history.modelDeletePart')) return false;
    this.select([]);
    return true;
  }

  rename(id: string, name: string): boolean {
    const m = this.model;
    return m ? this.apply(renamePart(m, id, name), 'history.modelRenamePart') : false;
  }

  /** A part placed by numbers (the options bar). */
  setPlace(id: string, place: PartPlace): boolean {
    const m = this.model;
    const p = m?.parts.find((q) => q.id === id);
    if (!m || !p || samePlace(p.place, place)) return false;
    return this.apply(placePart(m, id, place), 'history.modelPlacePart');
  }

  /** A library part's settings (sizes, sides). */
  reshape(id: string, params: Readonly<Record<string, number>>): boolean {
    const m = this.model;
    if (!m) return false;
    const next = reshapePart(m, id, params);
    const before = m.parts.find((p) => p.id === id);
    const after = next.parts.find((p) => p.id === id);
    if (!before || !after || before === after || JSON.stringify(before.shape) === JSON.stringify(after.shape)) return false;
    return this.apply(next, 'history.modelReshapePart');
  }

  // ---- pointer ------------------------------------------------------------------------------

  get busy(): boolean {
    return this.drag !== null && this.drag.kind !== 'click';
  }

  /** The gizmo for the selection as the view sees it now, or null with nothing selected. */
  gizmo(model: Model | null = this.shown): { shape: GizmoShape; pivot: Vec3; axes: Vec3[]; frames: Map<string, Frame> } | null {
    if (!model || !this.selected.length) return null;
    const frames = partFrames(model);
    const origins = this.selected.map((id) => frames.get(id)).filter((f): f is Frame => !!f);
    if (!origins.length) return null;
    const pivot = [3, 7, 11].map((k) => origins.reduce((s, f) => s + f[k], 0) / origins.length) as Vec3;
    // Stretching goes along the (first) part's own axes; moving and turning along the model's.
    const first = origins[0];
    const axes =
      this.tool === 'scale'
        ? [0, 1, 2].map((i) => {
            const c: Vec3 = [first[i], first[4 + i], first[8 + i]];
            const l = Math.hypot(c[0], c[1], c[2]) || 1;
            return c.map((v) => v / l) as Vec3;
          })
        : WORLD_AXES;
    const shape = gizmoShape(this.camera, this.w, this.h, pivot, axes);
    return shape ? { shape, pivot, axes, frames } : null;
  }

  /** Right button turns the view, middle (or Space with the left) slides it; the left one drags the gizmo or selects. */
  pointerDown(sp: Point, button: number, id: number, mods: { shift: boolean; space: boolean }): void {
    if (this.drag) return;
    if (button === 0 && !mods.space) {
      const g = this.gizmo();
      const m = this.model;
      const handle = g ? hitGizmo(g.shape, this.tool, sp) : null;
      if (g && m && handle) {
        const moving = this.selected.filter((pid) => !this.ancestorSelected(m, pid));
        const dir = handle.kind === 'axis' ? g.axes[handle.axis] : viewDirection(this.camera);
        this.drag = {
          kind: 'gizmo',
          id,
          handle,
          mode: this.tool,
          start: sp,
          model: m,
          frames: g.frames,
          moving,
          pivot: g.pivot,
          axes: g.axes,
          gizmo: g.shape,
          along: alongLine(this.camera, this.w, this.h, g.pivot, dir, sp),
          onPlane: onViewPlane(this.camera, this.w, this.h, g.pivot, sp),
        };
        this.hover = handle;
        this.changed();
        return;
      }
    }
    const kind = button === 2 ? 'orbit' : button === 1 || (button === 0 && mods.space) ? 'pan' : button === 0 ? 'click' : null;
    if (!kind) return;
    this.drag = { kind, id, start: sp, last: sp, shift: mods.shift };
  }

  pointerMove(sp: Point, id: number, mods: { ctrl: boolean } = { ctrl: false }): void {
    const d = this.drag;
    if (!d) {
      // Not pressed: which handle is under the pointer.
      const g = this.gizmo();
      const over = g ? hitGizmo(g.shape, this.tool, sp) : null;
      if (JSON.stringify(over) !== JSON.stringify(this.hover)) {
        this.hover = over;
        this.changed();
      }
      return;
    }
    if (d.id !== id) return;
    if (d.kind === 'gizmo') {
      this.preview = this.dragged(d, sp, this.snap && !mods.ctrl);
      this.changed();
      return;
    }
    const dx = sp.x - d.last.x;
    const dy = sp.y - d.last.y;
    d.last = sp;
    if (d.kind === 'orbit') this.camera = orbit(this.camera, dx, dy);
    else if (d.kind === 'pan') this.camera = pan(this.camera, dx, dy);
    else return;
    this.changed();
  }

  pointerUp(sp: Point, id: number): void {
    const d = this.drag;
    if (!d || d.id !== id) return;
    this.drag = null;
    if (d.kind === 'gizmo') {
      const next = this.preview;
      this.preview = null;
      // A click on the gizmo, or a drag that came back to where it was, isn't a change.
      const moved = Math.hypot(sp.x - d.start.x, sp.y - d.start.y) > CLICK_SLOP;
      const changed = next !== null && d.moving.some((pid) => {
        const a = d.model.parts.find((p) => p.id === pid);
        const b = next.parts.find((p) => p.id === pid);
        return a && b && !samePlace(a.place, b.place);
      });
      if (next && moved && changed) this.apply(next, d.mode === 'move' ? 'history.modelMovePart' : d.mode === 'turn' ? 'history.modelTurnPart' : 'history.modelScalePart');
      this.changed();
      return;
    }
    if (d.kind !== 'click' || Math.hypot(sp.x - d.start.x, sp.y - d.start.y) > CLICK_SLOP) return;
    const part = this.partAt(sp);
    if (d.shift) {
      if (part) this.select(this.selected.includes(part) ? this.selected.filter((p) => p !== part) : [...this.selected, part]);
    } else this.select(part ? [part] : []);
  }

  /** Stop a drag (Esc): a part being dragged goes back. True if there was one. */
  cancel(): boolean {
    if (!this.drag) return false;
    this.drag = null;
    this.preview = null;
    this.changed();
    return true;
  }

  /** The wheel zooms about the pointer. */
  wheel(sp: Point, deltaY: number): void {
    this.camera = zoomAt(this.camera, this.w, this.h, Math.exp(-deltaY / 300), sp.x, sp.y);
    this.changed();
  }

  /** The part under view point sp, nearest first, or null. */
  partAt(sp: Point): string | null {
    const m = this.shown;
    if (!m) return null;
    const i = modelPick(this.screen(m, null), sp);
    return i >= 0 ? m.parts[i].id : null;
  }

  private ancestorSelected(m: Model, id: string): boolean {
    const byId = new Map(m.parts.map((p) => [p.id, p]));
    const seen = new Set<string>();
    let at = byId.get(id)?.parent ?? null;
    while (at && !seen.has(at)) {
      if (this.selected.includes(at)) return true;
      seen.add(at);
      at = byId.get(at)?.parent ?? null;
    }
    return false;
  }

  /** The model as a gizmo drag to view point sp leaves it (snapped unless `snap` is false). */
  private dragged(d: GizmoDrag, sp: Point, snap: boolean): Model {
    const cam = this.camera;
    const m = d.model;
    const parentInverse = (pid: string): Frame => {
      const parent = m.parts.find((p) => p.id === pid)?.parent;
      const f = parent ? d.frames.get(parent) : undefined;
      return (f ? frameInvert(f) : null) ?? ([...IDENTITY_FRAME] as Frame);
    };
    // Each moving part's frame in the model changed by T (applied in the model's space).
    const transformed = (T: Frame): Model => {
      let next = m;
      for (const pid of d.moving) {
        const f = d.frames.get(pid);
        if (f) next = placePart(next, pid, placeFromFrame(frameChain(parentInverse(pid), frameChain(T, f))));
      }
      return next;
    };
    if (d.mode === 'move') {
      let offset: Vec3;
      if (d.handle.kind === 'axis') {
        const a = d.axes[d.handle.axis];
        let t = alongLine(cam, this.w, this.h, d.pivot, a, sp) - d.along;
        if (snap) t = this.snapAlong(d, d.handle.axis, t);
        offset = [a[0] * t, a[1] * t, a[2] * t];
      } else {
        const P = onViewPlane(cam, this.w, this.h, d.pivot, sp);
        offset = [0, 1, 2].map((i) => P[i] - d.onPlane[i]) as Vec3;
        if (snap) {
          // On the grid in the view's plane (not along the way it looks).
          const look = viewDirection(cam);
          offset = offset.map((v, i) => (Math.abs(look[i]) < 0.9 ? Math.round((d.pivot[i] + v) / this.grid) * this.grid - d.pivot[i] : v)) as Vec3;
        }
      }
      return transformed([1, 0, 0, offset[0], 0, 1, 0, offset[1], 0, 0, 1, offset[2]]);
    }
    if (d.mode === 'turn') {
      const axis = d.handle.kind === 'axis' ? d.axes[d.handle.axis] : viewDirection(cam);
      const c = d.gizmo.centre;
      let angle = Math.atan2(sp.y - c.y, sp.x - c.x) - Math.atan2(d.start.y - c.y, d.start.x - c.x);
      // Clockwise on the view is a positive turn round an axis pointing away from you.
      const look = viewDirection(cam);
      if (axis[0] * look[0] + axis[1] * look[1] + axis[2] * look[2] < 0) angle = -angle;
      if (snap) angle = Math.round(angle / TURN_STEP) * TURN_STEP;
      const R = axisRotation(axis, angle);
      const p = d.pivot;
      // Round the pivot: T(p) · R · T(−p).
      const tx = (i: number) => p[i] - (R[i][0] * p[0] + R[i][1] * p[1] + R[i][2] * p[2]);
      return transformed([R[0][0], R[0][1], R[0][2], tx(0), R[1][0], R[1][1], R[1][2], tx(1), R[2][0], R[2][1], R[2][2], tx(2)]);
    }
    // Stretching: each moving part's own scale, along one of its axes or all three.
    const c = d.gizmo.centre;
    let factor: number;
    if (d.handle.kind === 'axis') {
      const dir = d.gizmo.axes[d.handle.axis].dir;
      const a0 = (d.start.x - c.x) * dir.x + (d.start.y - c.y) * dir.y;
      const a1 = (sp.x - c.x) * dir.x + (sp.y - c.y) * dir.y;
      factor = Math.abs(a0) > 2 ? a1 / a0 : 1;
    } else {
      const r0 = Math.hypot(d.start.x - c.x, d.start.y - c.y);
      factor = r0 > 2 ? Math.hypot(sp.x - c.x, sp.y - c.y) / r0 : 1;
    }
    let next = m;
    for (const pid of d.moving) {
      const part = m.parts.find((p) => p.id === pid);
      if (!part) continue;
      const scale = part.place.scale.map((s, i) => {
        if (d.handle.kind === 'axis' && d.handle.axis !== i) return s;
        let v = s * factor;
        if (snap) v = Math.round(v / SCALE_STEP) * SCALE_STEP;
        // Never flattened to nothing.
        return Math.abs(v) < 0.01 ? (v < 0 ? -0.01 : 0.01) : v;
      }) as Vec3;
      next = placePart(next, pid, { ...part.place, scale });
    }
    return next;
  }

  /**
   * A move of t along model axis `axis`, snapped: the moving parts' sides (or middles) to another
   * part's when one is within a few view pixels, otherwise their origin to the grid.
   */
  private snapAlong(d: GizmoDrag, axis: 0 | 1 | 2, t: number): number {
    const boxes = partBoxes(d.model);
    const moving = new Set(d.moving);
    let lo = Infinity;
    let hi = -Infinity;
    for (const [id, b] of boxes) {
      if (!moving.has(id)) continue;
      lo = Math.min(lo, b.min[axis]);
      hi = Math.max(hi, b.max[axis]);
    }
    const reach = SNAP_PX * d.gizmo.unit;
    let best = t;
    let near = reach;
    if (Number.isFinite(lo)) {
      const mine = [lo, hi, (lo + hi) / 2];
      for (const [id, b] of boxes) {
        if (moving.has(id)) continue;
        for (const theirs of [b.min[axis], b.max[axis], (b.min[axis] + b.max[axis]) / 2]) {
          for (const v of mine) {
            const want = theirs - v;
            if (Math.abs(want - t) < near) {
              near = Math.abs(want - t);
              best = want;
            }
          }
        }
      }
    }
    if (near < reach) return best;
    const g = this.grid;
    return Math.round((d.pivot[axis] + t) / g) * g - d.pivot[axis];
  }

  // ---- drawing --------------------------------------------------------------------------

  /** The model as the view sees it (with the light, or without for picking), the selection inked. */
  screen(m: Model, light: Light | null, accent?: RGBA): ScreenModel {
    const shade = this.piece?.shade ?? 0;
    const chosen = new Set(this.selected);
    return screenModelAt(m, shade, viewFrame(this.camera, this.w, this.h), viewSpace(this.w, this.h), light, {
      ortho: this.camera.ortho,
      inkFor: accent ? (part) => (chosen.has(part.id) ? { color: accent, width: 2.5 } : null) : undefined,
    });
  }

  /** The view: the grid, then the model (`ctx` is in CSS px). */
  draw(ctx: CanvasRenderingContext2D, paint: PaintModel, colors: ModelEditorColors, accent: RGBA): void {
    this.drawGrid(ctx, colors);
    const m = this.shown;
    if (m) paint(ctx, this.screen(m, this.host.doc.light, accent), { x: 0, y: 0, w: this.w, h: this.h });
  }

  /** Over the view: the gizmo, and which way the axes go in the corner. */
  drawOverlay(ov: Overlay): void {
    const c = ov.ctx;
    this.drawGizmo(c);
    const R = viewRotation(this.camera);
    const o = { x: 44, y: this.h - 44 };
    c.save();
    c.lineWidth = 2;
    c.font = '600 11px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    // Furthest first, so the nearest axis is on top.
    const axes = [0, 1, 2].map((i) => ({ i, d: [R[0][i], R[1][i], R[2][i]] })).sort((a, b) => b.d[2] - a.d[2]);
    for (const { i, d } of axes) {
      const tip = { x: o.x + d[0] * 26, y: o.y + d[1] * 26 };
      c.strokeStyle = AXIS_COLORS[i];
      c.fillStyle = AXIS_COLORS[i];
      c.beginPath();
      c.moveTo(o.x, o.y);
      c.lineTo(tip.x, tip.y);
      c.stroke();
      c.fillText('XYZ'[i], o.x + d[0] * 36, o.y + d[1] * 36);
    }
    c.restore();
  }

  private drawGizmo(c: CanvasRenderingContext2D): void {
    const g = this.gizmo();
    if (!g) return;
    const s = g.shape;
    const active = this.drag?.kind === 'gizmo' ? this.drag.handle : this.hover;
    const hot = (h: GizmoHandle) => (active ? JSON.stringify(active) === JSON.stringify(h) : false);
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const box = (p: Point, r: number, fill: string) => {
      c.fillStyle = fill;
      c.strokeStyle = 'rgba(0, 0, 0, 0.6)';
      c.lineWidth = 1;
      c.fillRect(p.x - r, p.y - r, r * 2, r * 2);
      c.strokeRect(p.x - r + 0.5, p.y - r + 0.5, r * 2 - 1, r * 2 - 1);
    };
    if (this.tool === 'turn') {
      c.lineWidth = 2;
      c.strokeStyle = hot({ kind: 'free' }) ? HOT : 'rgba(230, 230, 240, 0.75)';
      c.beginPath();
      c.arc(s.centre.x, s.centre.y, s.outer, 0, Math.PI * 2);
      c.stroke();
      s.rings.forEach((ring, i) => {
        if (ring.length < 2) return;
        c.strokeStyle = hot({ kind: 'axis', axis: i as 0 | 1 | 2 }) ? HOT : AXIS_COLORS[i];
        c.lineWidth = hot({ kind: 'axis', axis: i as 0 | 1 | 2 }) ? 3 : 2;
        c.beginPath();
        c.moveTo(ring[0].x, ring[0].y);
        for (const p of ring.slice(1)) c.lineTo(p.x, p.y);
        c.stroke();
      });
    } else {
      s.axes.forEach((a, i) => {
        if (!a.shown) return;
        const color = hot({ kind: 'axis', axis: i as 0 | 1 | 2 }) ? HOT : AXIS_COLORS[i];
        c.strokeStyle = color;
        c.fillStyle = color;
        c.lineWidth = 2.5;
        c.beginPath();
        c.moveTo(s.centre.x, s.centre.y);
        c.lineTo(a.tip.x, a.tip.y);
        c.stroke();
        if (this.tool === 'move') {
          // An arrowhead.
          const { x: dx, y: dy } = a.dir;
          c.beginPath();
          c.moveTo(a.tip.x + dx * 10, a.tip.y + dy * 10);
          c.lineTo(a.tip.x - dy * 6, a.tip.y + dx * 6);
          c.lineTo(a.tip.x + dy * 6, a.tip.y - dx * 6);
          c.closePath();
          c.fill();
        } else box(a.tip, 5, color);
      });
      box(s.centre, 5, hot({ kind: 'free' }) ? HOT : 'rgba(240, 240, 248, 0.9)');
    }
    c.restore();
  }

  /** The ground grid (in the plane facing the camera, for Front and Side) and its two axes through the middle. */
  private drawGrid(ctx: CanvasRenderingContext2D, colors: ModelEditorColors): void {
    const cam = this.camera;
    const plane = gridPlane(viewName(cam));
    const [ui, vi] = plane === 'xz' ? [0, 2] : plane === 'xy' ? [0, 1] : [2, 1];
    let step = this.grid;
    while (step * cam.scale < 8) step *= 5;
    const reach = (Math.max(this.w, this.h) / cam.scale) * (cam.ortho ? 0.75 : 1.5);
    const n = Math.min(160, Math.ceil(reach / step));
    const cu = Math.round(cam.target[ui] / step) * step;
    const cv = Math.round(cam.target[vi] / step) * step;
    const at = (u: number, v: number): Vec3 => {
      const P: Vec3 = [0, 0, 0];
      P[ui] = u;
      P[vi] = v;
      return P;
    };
    const line = (a: Vec3, b: Vec3, color: string, width: number, alpha: number) => {
      const seg = this.clipped(a, b);
      if (!seg) return;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(seg[0].x, seg[0].y);
      ctx.lineTo(seg[1].x, seg[1].y);
      ctx.stroke();
    };
    ctx.save();
    const lo = -n * step;
    const hi = n * step;
    for (let k = -n; k <= n; k++) {
      const major = Math.round((cu + k * step) / step) % 5 === 0;
      const fade = cam.ortho ? 1 : 1 - Math.abs(k) / (n + 1);
      const u = cu + k * step;
      const v = cv + k * step;
      // The lines where u or v is 0 are the axes, drawn after.
      if (Math.abs(u) > 1e-9) line(at(u, cv + lo), at(u, cv + hi), colors.grid, 1, (major ? 0.55 : 0.25) * fade);
      if (Math.abs(v) > 1e-9) line(at(cu + lo, v), at(cu + hi, v), colors.grid, 1, (major ? 0.55 : 0.25) * fade);
    }
    // The axes in the plane: the line v = 0 runs along u, and u = 0 along v.
    line(at(cu + lo, 0), at(cu + hi, 0), AXIS_COLORS[ui], 1.5, 0.9);
    line(at(0, cv + lo), at(0, cv + hi), AXIS_COLORS[vi], 1.5, 0.9);
    ctx.restore();
  }

  /** A model-space segment on the view, cut where it goes behind the camera; null when none of it shows. */
  private clipped(a: Vec3, b: Vec3): [Point, Point] | null {
    const cam = this.camera;
    if (cam.ortho) {
      const pa = projectPoint(cam, this.w, this.h, a);
      const pb = projectPoint(cam, this.w, this.h, b);
      return pa && pb ? [pa, pb] : null;
    }
    // In front of the camera: distance (view z + f) over a small minimum.
    const F = viewFrame(cam, this.w, this.h);
    const f = focalLength(this.w, this.h);
    const zOf = (P: Vec3) => F[8] * P[0] + F[9] * P[1] + F[10] * P[2] + F[11] + f;
    const min = f * 0.02;
    let [p, q] = [a, b];
    const za = zOf(p);
    const zb = zOf(q);
    if (za < min && zb < min) return null;
    const cut = (from: Vec3, to: Vec3, zf: number, zt: number): Vec3 => {
      const t = (min - zf) / (zt - zf);
      return [0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * t) as Vec3;
    };
    if (za < min) p = cut(p, q, za, zb);
    else if (zb < min) q = cut(q, p, zb, za);
    const pa = projectPoint(cam, this.w, this.h, p);
    const pb = projectPoint(cam, this.w, this.h, q);
    return pa && pb ? [pa, pb] : null;
  }
}

function samePlace(a: PartPlace, b: PartPlace): boolean {
  return [0, 1, 2].every((i) => a.position[i] === b.position[i] && a.rotation[i] === b.rotation[i] && a.scale[i] === b.scale[i]);
}
