import type { RGBA } from '../../core/color';
import type { Point, Rect } from '../../core/geometry';
import { frameApply, frameChain, frameInvert, IDENTITY_FRAME, type Frame } from '../../anim/frames';
import type { Piece } from '../../anim/piece';
import type { Light, Vec3 } from '../../anim/space';
import type { I18nKey, I18nParams } from '../../../i18n';
import type { Overlay } from '../../render/Overlay';
import type { ModelShapeId } from '../library';
import { modelAt, modelBounds, partFrames, type Model, type ModelLook, type Part, type PartPlace } from '../model';
import { modelPick, modelPickFace, screenModelAt, type ScreenModel } from '../modelDraw';
import { focalLength, fitView, gridPlane, namedView, orbit, pan, projectPoint, startView, viewFrame, viewName, viewRay, viewRotation, viewSpace, zoomAt, type ModelCamera, type ModelViewName } from './modelCamera';
import { alongLine, axisRotation, gizmoShape, hitGizmo, onViewPlane, viewDirection, type GizmoHandle, type GizmoMode, type GizmoShape } from './gizmo';
import { addPart, addProfilePart, clonePlace, colorParts, setPartMesh, setTextureSize, deleteParts, keyPart, mirrorParts, placePartAt, setPartPivot, setPartSpin, unkeyPart, duplicateParts, partBoxes, placeFromFrame, placePart, renamePart, reprofilePart, reshapePart } from './partOps';
import { fromPlane, planeBasis, profileProblem, toPlane, type PartProfile, type ProfilePlane } from '../profile';
import { PolygonEdit } from './PolygonEdit';
import { movePoints, pointsMiddle, type ElementMode } from '../meshEdit';
import { bevelEdges, colorFaces, facesAlike, deleteElements, extrudeFaces, fillHoles, flipFaces, insetFaces, knife, loopCut, mergePoints, splitFaces, triangulateFaces, type OpResult } from '../meshOps';
import type { Mesh } from '../mesh';
import type { Surface } from '../../raster/Surface';
import type { StrokeSample } from '../../brush/BrushStroke';
import { ModelPainter, prepared, type ModelBrush, type ModelPaintTool } from './ModelPaint';
import { drawFlatTexture, TextureImage, type FlatView } from './flatTexture';
import { DEFAULT_TEXTURE_SIZE } from '../unwrap';

/**
 * The model editor: one model piece's model, seen in a view of its own that turns, slides and
 * zooms, with a ground grid and axes, its parts to select, and a gizmo to move, turn and stretch
 * them. It never holds the model itself: every change goes to the piece as one undo step
 * (AnimationController.setModel), so undo, redo and the picture always agree with what it shows.
 * While a part is being dragged, the editor shows the change (its preview) and makes the step
 * when the drag ends.
 */

export interface ModelEditorHost {
  /** Where undo stands, and undoing (an operation adjusted takes back its own step first). */
  readonly history: { readonly index: number; undo(): boolean };
  /** The model's piece, changes to it, and the frame shown (the model is shown as it is then). */
  readonly anim: { piece(id: string | null): Piece | null; setModel(id: string, model: Model, label?: I18nKey): boolean; readonly frame: number };
  readonly doc: { readonly light: Light; readonly timeline: { readonly fps: number } };
  /** Something the editor shows changed: draw it again and tell the interface. */
  editorChanged(): void;
  notify(kind: 'info' | 'error', key: I18nKey, params?: I18nParams): void;
  /** Colours 1 and 2, and the Brush's or the Eraser's brush as their options have it. */
  readonly primary: RGBA;
  readonly secondary: RGBA;
  modelBrush(tool: 'brush' | 'eraser'): ModelBrush | null;
  /** A texture being painted changed inside r (its pixels), keeping its tiles: show it again. */
  paintChanged(texture: Surface, r: Rect): void;
}

export interface ModelEditorPart {
  id: string;
  name: string;
  place: PartPlace;
  color: RGBA;
  /** The library shape it's made from, with its settings, while it's still just that shape. */
  shape: { id: ModelShapeId; params: Record<string, number> } | null;
  /** The profile it's made from (its outline left out), while it's still just that. */
  profile: ExtrudeSettings & { kind: 'extrude' } | SpinSettings & { kind: 'spin' } | null;
  mirror: boolean;
  /** The point of its own it turns and scales about. */
  pivot: Vec3;
  /** The frames it has keys at, and whether one is at the frame shown. */
  keys: number[];
  keyed: boolean;
  /** Turns a second, each way it can turn on and on. */
  spin: { spin: number; tilt: number; turn: number };
}

/** Polygon editing's operations. */
export type PolyOp = 'extrude' | 'inset' | 'bevel' | 'loopCut' | 'knife' | 'merge' | 'split' | 'fill' | 'delete' | 'flip' | 'triangulate';

/** The amounts an operation can be adjusted by (only those that apply to it are used). */
export interface PolyOpParams {
  distance: number;
  amount: number;
  cuts: number;
  /** Where a single loop cut goes, 0 … 1 along the edges it cuts. */
  position: number;
  merge: 'middle' | 'nearby';
}

export interface ExtrudeSettings {
  depth: number;
  bevel: number;
  bevelSteps: number;
}

export interface SpinSettings {
  sides: number;
  /** Radians, up to a full turn. */
  angle: number;
  axis: 'vertical' | 'horizontal';
}

/** An outline being clicked out (or taken from a shape) for Extrude or Spin. */
export interface ModelEditorDraft {
  kind: 'extrude' | 'spin';
  /** How many points it has. */
  points: number;
  /** The shape it came from ("layer/shape/outline"), or null when clicked out. */
  source: string | null;
  /** It would make a part. */
  ready: boolean;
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
  draft: ModelEditorDraft | null;
  /** Polygon editing: the part, what's picked (points, edges or faces), how many are selected, X-ray and Mirror edits. */
  polygons: { partId: string; mode: ElementMode; count: number; xray: boolean; mirror: boolean; middle: Vec3 | null; faceColor: RGBA | null; op: { kind: PolyOp; params: PolyOpParams } | null } | null;
  extrude: ExtrudeSettings;
  spin: SpinSettings;
  /** Every selected part is mirrored. */
  mirrored: boolean;
  /** The selected parts' colour (the first's), or null with none selected. */
  color: RGBA | null;
  look: ModelLook;
  /** Painting (with the brush, the eraser or by filling faces), or null. */
  paint: ModelPaintTool | null;
  /** The view split, the texture flat on the left. */
  flat: boolean;
  /** The one part selected (or being edited): its texture's size. */
  textureSize: number | null;
}

/** Colours for the editor's view (from the theme). */
export interface ModelEditorColors {
  grid: string;
  accent: string;
}

/** Draws a model's triangles onto the view (the GPU, or the CPU if it can't). */
export type PaintModel = (ctx: CanvasRenderingContext2D, sm: ScreenModel, area: Rect, alpha?: number) => void;

const AXIS_COLORS = ['#e5484d', '#46a758', '#3e7bfa'];
const HOT = '#ffc53d';
/** A press that moves less than this is a click. */
const CLICK_SLOP = 4;
/** How near (view pixels) a part's side must come to another's to snap to it. */
const SNAP_PX = 8;
/** How near (view pixels) a click must be to an outline's first point to close it. */
const CLOSE_PX = 8;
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
  kind: 'orbit' | 'pan' | 'click' | 'elements';
  id: number;
  start: Point;
  last: Point;
  shift: boolean;
  alt?: boolean;
  /** Polygon editing: the box being dragged out, once the pointer has moved. */
  box?: { x: number; y: number; w: number; h: number } | null;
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
  /** Polygon editing: the part, its frame in the model and its mesh, and the points that move. */
  poly?: { partId: string; frame: Frame; mesh: Mesh; points: number[] };
}

interface Draft {
  kind: 'extrude' | 'spin';
  name: string;
  plane: ProfilePlane;
  /** In the plane's coordinates (model pixels). */
  points: [number, number][];
  source: string | null;
  /** Where the next click would go. */
  hover: [number, number] | null;
}

export class ModelEditor {
  camera: ModelCamera;
  extrude: ExtrudeSettings = { depth: 20, bevel: 0, bevelSteps: 1 };
  spin: SpinSettings = { sides: 12, angle: Math.PI * 2, axis: 'vertical' };
  private draft: Draft | null = null;
  /** Polygon editing of one part, while it's on. */
  poly: PolygonEdit | null = null;
  /** The last operation, while its amount can still be changed (nothing else done since). */
  private lastOp: { kind: PolyOp; params: PolyOpParams; base: Model; partId: string; mode: ElementMode; ids: number[]; at: number } | null = null;
  /** Each operation's amounts as last used. */
  private opParams: PolyOpParams = { distance: 20, amount: 5, cuts: 1, position: 0.5, merge: 'middle' };
  /** The model with the part the outline would make. */
  private draftModel: Model | null = null;
  selected: string[] = [];
  grid = DEFAULT_GRID;
  tool: GizmoMode = 'move';
  snap = true;
  private w: number;
  private h: number;
  private drag: ViewDrag | GizmoDrag | null = null;
  /** The model as a drag has it, until the drag ends. */
  private preview: Model | null = null;
  /** Painting on: what with. */
  paintTool: ModelPaintTool | null = null;
  /** A stroke being painted. */
  private painting: { painter: ModelPainter; id: number; tool: ModelPaintTool; flat: boolean; timer: number | null; moved: boolean } | null = null;
  /** The view split: the texture flat on the left, the model on the right. */
  flat = false;
  /** The whole view's width (the model's half is `w`). */
  private fullW: number;
  /** Where the flat texture lies, once zoomed or slid (null: fitted to its half). */
  private flatView: FlatView | null = null;
  /** The flat texture being slid. */
  private flatDrag: { id: number; last: Point } | null = null;
  private readonly textureImage = new TextureImage();
  /** Where the pointer is over the view (for the brush's outline), or null when it's away. */
  private pointer: Point | null = null;
  private hover: GizmoHandle | null = null;

  constructor(
    private readonly host: ModelEditorHost,
    readonly pieceId: string,
    w: number,
    h: number,
  ) {
    this.fullW = Math.max(1, w);
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    const m = this.model;
    this.camera = m ? startView(m, this.w, this.h) : { yaw: 0, pitch: 0, scale: 1, target: [0, 0, 0], ortho: false };
  }

  /** How wide the flat texture's half is (0 when the view isn't split). */
  get paneW(): number {
    return this.flat ? Math.round(this.fullW / 2) : 0;
  }

  /** A point of the whole view in the model's half. */
  private local(sp: Point): Point {
    return { x: sp.x - this.paneW, y: sp.y };
  }

  /** A model point on the whole view (CSS px from its top left), or null behind the camera. */
  viewPoint(P: Readonly<Vec3>): { x: number; y: number; z: number } | null {
    const p = projectPoint(this.camera, this.w, this.h, P);
    return p ? { ...p, x: p.x + this.paneW } : null;
  }

  /** Split the view (the texture flat on the left), or not. */
  setFlat(on: boolean): void {
    if (this.flat === on || this.painting) return;
    this.flat = on;
    this.flatView = null;
    this.w = Math.max(1, this.fullW - this.paneW);
    this.changed();
  }

  /** Where the flat texture lies (`size` texels square): as zoomed and slid, or fitted to its half. */
  private flatAt(size: number): FlatView {
    if (this.flatView) return this.flatView;
    const pw = this.paneW;
    const k = (Math.min(pw, this.h) * 0.9) / size;
    return { x: (pw - size * k) / 2, y: (this.h - size * k) / 2, k };
  }

  /** A point of the flat texture (texels, of the part shown) on the whole view, or null when it isn't shown. */
  flatPoint(u: number, v: number): Point | null {
    const part = this.texturePart();
    if (!this.flat || !part) return null;
    const size = part.texture?.width ?? DEFAULT_TEXTURE_SIZE;
    const f = this.flatAt(size);
    return { x: f.x + u * size * f.k, y: f.y + v * size * f.k };
  }

  /** A texture being painted changed: show it again on the model and laid flat. */
  private painted = (t: Surface, r: Rect): void => {
    this.host.paintChanged(t, r);
    this.textureImage.touch(t, r);
  };

  get piece(): Piece | null {
    const p = this.host.anim.piece(this.pieceId);
    return p?.model ? p : null;
  }

  /** The piece's model (not a drag's preview). */
  get model(): Model | null {
    return this.piece?.model ?? null;
  }

  /** The model as it is at the frame shown (its moving parts where they are then). */
  get posed(): Model | null {
    const m = this.model;
    return m ? modelAt(m, this.host.anim.frame, this.host.doc.timeline.fps) : null;
  }

  /** What the view shows: a drag's preview, the part an outline would make, or the model at the frame shown. */
  get shown(): Model | null {
    return this.preview ?? this.draftModel ?? this.posed;
  }

  /** An outline is being made for Extrude or Spin. */
  get drafting(): boolean {
    return this.draft !== null;
  }

  get size(): { w: number; h: number } {
    return { w: this.w, h: this.h };
  }

  /** The view's size changed (CSS px). */
  resize(w: number, h: number): void {
    this.fullW = Math.max(1, w);
    this.w = Math.max(1, this.fullW - this.paneW);
    this.h = Math.max(1, h);
  }

  /** After undo, redo or any change to the picture: false when the model is gone (the editor closes). */
  refresh(): boolean {
    const m = this.model;
    if (!m) return false;
    const ids = new Set(m.parts.map((p) => p.id));
    this.selected = this.selected.filter((id) => ids.has(id));
    if (this.poly && !this.poly.refresh()) this.poly = null;
    return true;
  }

  // ---- polygon editing ----------------------------------------------------------------------

  /**
   * Edit the selected part's points, edges and faces (the only part, if there's one), or go back
   * to whole parts. False (and says why) when there isn't one part to edit.
   */
  editPolygons(on = !this.poly): boolean {
    if (!on) {
      if (!this.poly) return false;
      this.poly = null;
      this.changed();
      return true;
    }
    const m = this.model;
    const id = this.selected.length === 1 ? this.selected[0] : m?.parts.length === 1 ? m.parts[0].id : null;
    if (!m || !id || this.draft) {
      this.host.notify('info', 'notice.modelPickPart');
      return false;
    }
    const last = this.poly;
    this.selected = [id];
    this.poly = new PolygonEdit(
      {
        camera: () => this.camera,
        size: () => this.size,
        shown: () => this.shown,
        screenOf: (model) => this.screen(model, null),
        changed: () => this.changed(),
      },
      id,
    );
    if (last) {
      this.poly.mode = last.mode;
      this.poly.xray = last.xray;
      this.poly.mirror = last.mirror;
    }
    this.changed();
    return true;
  }

  /** The first selected face's colour as it shows (faces mode), or null. */
  private polyFaceColor(): RGBA | null {
    const poly = this.poly;
    const part = this.model?.parts.find((p) => p.id === poly?.partId);
    const f = poly && part && poly.mode === 'faces' && poly.ids.length ? part.mesh.faces[poly.ids[0]] : undefined;
    return f && part ? { ...(f.color ?? part.color) } : null;
  }

  /** The selected points' middle in the part's own space, or null with none selected. */
  private polyMiddle(): Vec3 | null {
    const part = this.model?.parts.find((p) => p.id === this.poly?.partId);
    return part && this.poly ? pointsMiddle(part.mesh, this.poly.selectedPoints()) : null;
  }

  setElementMode(mode: ElementMode): void {
    this.poly?.setMode(mode);
  }

  /** A part's new mesh as one undo step, the polygon selection kept (its elements are still there). */
  private commitMesh(rest: Model, partId: string, mesh: Mesh, label: I18nKey, ids?: readonly number[], mode?: ElementMode): boolean {
    const poly = this.poly;
    if (poly) poly.adopt(mesh, ids ?? poly.ids, mode);
    return this.apply(setPartMesh(rest, partId, mesh), label);
  }

  /**
   * An operation on the selection, at once with its last amounts (one undo step). Says why when
   * there's nothing for it to work on. Its amounts can be changed afterwards (adjustOp).
   */
  operate(kind: PolyOp): boolean {
    const poly = this.poly;
    const rest = this.model;
    const part = rest?.parts.find((p) => p.id === poly?.partId);
    if (!poly || !rest || !part) return false;
    const r = runOp(kind, part.mesh, poly.mode, poly.ids, this.opParams);
    if (!r) {
      this.host.notify('info', OP_NOTICE[kind]);
      return false;
    }
    const before = { mode: poly.mode, ids: [...poly.ids] };
    if (!this.commitMesh(rest, part.id, r.mesh, OP_LABEL[kind], r.ids, r.mode)) return false;
    this.lastOp = ADJUSTABLE.has(kind) ? { kind, params: { ...this.opParams }, base: rest, partId: part.id, ...before, at: this.host.history.index } : null;
    this.changed();
    return true;
  }

  /** The last operation done again with other amounts, in place of its step (only while nothing else has been done since). */
  adjustOp(change: Partial<PolyOpParams>): boolean {
    const op = this.lastOp;
    const poly = this.poly;
    if (!op || !poly || this.host.history.index !== op.at) {
      this.lastOp = null;
      this.changed();
      return false;
    }
    const params = { ...op.params, ...change };
    const part = op.base.parts.find((p) => p.id === op.partId);
    const r = part ? runOp(op.kind, part.mesh, op.mode, op.ids, params) : null;
    if (!r) return false;
    this.host.history.undo();
    this.opParams = { ...this.opParams, ...change };
    if (!this.poly) return false;
    if (!this.commitMesh(op.base, op.partId, r.mesh, OP_LABEL[op.kind], r.ids, r.mode)) return false;
    this.lastOp = { ...op, params, at: this.host.history.index };
    this.changed();
    return true;
  }

  /** The selected faces' colour (null: their part's again), one undo step; both halves with Mirror edits. */
  colorFaces(color: RGBA | null): boolean {
    const poly = this.poly;
    const rest = this.model;
    const part = rest?.parts.find((p) => p.id === poly?.partId);
    if (!poly || !rest || !part || poly.mode !== 'faces' || !poly.ids.length) return false;
    const mesh = colorFaces(part.mesh, poly.ids, color && { ...color, a: 255 });
    return mesh !== part.mesh && this.commitMesh(rest, part.id, mesh, 'history.modelFaceColor');
  }

  /** Select every face showing the same colour as a selected one. */
  selectSameColor(): boolean {
    const poly = this.poly;
    const part = this.model?.parts.find((p) => p.id === poly?.partId);
    if (!poly || !part || poly.mode !== 'faces' || !poly.ids.length) return false;
    poly.select(facesAlike(part.mesh, poly.ids, part.color));
    return true;
  }

  /** The selected points' middle (in the part's own space) put at `at` on one axis, moving them all. */
  movePointsTo(axis: 0 | 1 | 2, at: number): boolean {
    const poly = this.poly;
    const rest = this.model;
    const part = rest?.parts.find((p) => p.id === poly?.partId);
    const pts = poly?.selectedPoints() ?? [];
    const mid = part ? pointsMiddle(part.mesh, pts) : null;
    if (!poly || !rest || !part || !mid || mid[axis] === at) return false;
    const d: Vec3 = [0, 0, 0];
    d[axis] = at - mid[axis];
    return this.commitMesh(rest, part.id, movePoints(part.mesh, pts, [1, 0, 0, d[0], 0, 1, 0, d[1], 0, 0, 1, d[2]], poly.mirror), 'history.modelMovePoints');
  }

  /**
   * The arrow keys: the selected points (or parts) moved `step` model pixels across the view
   * (dx right, dy down), one undo step a press.
   */
  nudge(dx: number, dy: number, step: number): boolean {
    const rest = this.model;
    const shown = this.shown;
    if (!rest || !shown || (!dx && !dy)) return false;
    const R = viewRotation(this.camera);
    const off: Vec3 = [0, 1, 2].map((i) => (R[0][i] * dx + R[1][i] * dy) * step) as Vec3;
    const T: Frame = [1, 0, 0, off[0], 0, 1, 0, off[1], 0, 0, 1, off[2]];
    const poly = this.poly;
    if (poly) {
      const part = rest.parts.find((p) => p.id === poly.partId);
      const F = partFrames(shown).get(poly.partId);
      const inv = F ? frameInvert(F) : null;
      const pts = poly.selectedPoints();
      if (!part || !F || !inv || !pts.length) return false;
      return this.commitMesh(rest, part.id, movePoints(part.mesh, pts, frameChain(inv, frameChain(T, F)), poly.mirror), 'history.modelMovePoints');
    }
    if (!this.selected.length) return false;
    const frames = partFrames(shown);
    let next = rest;
    for (const pid of this.selected.filter((id) => !this.ancestorSelected(shown, id))) {
      const p = shown.parts.find((q) => q.id === pid);
      const f = frames.get(pid);
      if (!p || !f) continue;
      const parent = p.parent ? frames.get(p.parent) : undefined;
      const inv = parent ? frameInvert(parent) : null;
      const local = placeFromFrame(frameChain(inv ?? ([...IDENTITY_FRAME] as Frame), frameChain(T, f)), p.pivot);
      next = placePartAt(next, pid, local, this.host.anim.frame, this.host.doc.timeline.fps);
    }
    return this.apply(next, 'history.modelMovePart');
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
      part: one ? { id: one.id, name: one.name, place: clonePlace(one.place), color: { ...one.color }, shape: one.shape ? { id: one.shape.id, params: { ...one.shape.params } } : null, profile: profileSettings(one.profile ?? null), mirror: one.mirror === true, pivot: [...(one.pivot ?? [0, 0, 0])] as Vec3, keys: (one.keys ?? []).map((k) => k.frame), keyed: (one.keys ?? []).some((k) => k.frame === this.host.anim.frame), spin: { spin: one.spin?.keys[0]?.spin ?? 0, tilt: one.spin?.keys[0]?.tilt ?? 0, turn: one.spin?.keys[0]?.turn ?? 0 } } : null,
      tool: this.tool,
      snap: this.snap,
      grid: this.grid,
      draft: this.draft ? { kind: this.draft.kind, points: this.draft.points.length, source: this.draft.source, ready: this.draftProfile() !== null } : null,
      polygons: this.poly ? { partId: this.poly.partId, mode: this.poly.mode, count: this.poly.ids.length, xray: this.poly.xray, mirror: this.poly.mirror, middle: this.polyMiddle(), faceColor: this.polyFaceColor(), op: this.lastOp && this.lastOp.at === this.host.history.index ? { kind: this.lastOp.kind, params: { ...this.lastOp.params } } : null } : null,
      extrude: { ...this.extrude },
      spin: { ...this.spin },
      mirrored: !!m && this.selected.length > 0 && this.selected.every((id) => m.parts.find((q) => q.id === id)?.mirror === true),
      color: m?.parts.find((q) => q.id === this.selected[0])?.color ?? null,
      look: m ? { ...m.look, outlineColor: { ...m.look.outlineColor } } : { outline: false, outlineColor: { r: 24, g: 22, b: 34, a: 255 }, outlineWidth: 3 },
      paint: this.paintTool,
      flat: this.flat,
      textureSize: this.texturePart() ? (this.texturePart()!.texture?.width ?? DEFAULT_TEXTURE_SIZE) : null,
    };
  }

  private changed(): void {
    if (this.lastOp && this.host.history.index !== this.lastOp.at) this.lastOp = null;
    this.host.editorChanged();
  }

  // ---- the view ---------------------------------------------------------------------------

  /** Turn the view by keyboard: round the upright (yaw) and over (pitch), radians. */
  turnView(yaw: number, pitch: number): void {
    const limit = (89.5 * Math.PI) / 180;
    this.camera = { ...this.camera, yaw: this.camera.yaw - yaw, pitch: Math.max(-limit, Math.min(limit, this.camera.pitch + pitch)), ortho: false };
    this.changed();
  }

  /** Zoom the view about its middle (keyboard). */
  zoomView(factor: number): void {
    this.camera = zoomAt(this.camera, this.w, this.h, factor, this.w / 2, this.h / 2);
    this.changed();
  }

  /** Select the next (or previous) part, or point, edge or face while editing polygons: alone, or added (keyboard). */
  stepSelection(dir: 1 | -1, add: boolean): void {
    if (this.poly) {
      this.poly.step(dir, add);
      return;
    }
    const m = this.model;
    if (!m?.parts.length) return;
    const ids = m.parts.map((p) => p.id);
    const last = this.selected.length ? ids.indexOf(this.selected[this.selected.length - 1]) : dir > 0 ? -1 : 0;
    const next = ids[(((last + dir) % ids.length) + ids.length) % ids.length];
    this.select(add ? (this.selected.includes(next) ? this.selected : [...this.selected, next]) : [next]);
  }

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
    if (this.poly && !(next.length === 1 && next[0] === this.poly.partId)) this.poly = null;
    this.changed();
  }

  setTool(mode: GizmoMode): void {
    if (this.tool === mode && !this.paintTool) return;
    this.tool = mode;
    this.paintTool = null;
    this.hover = null;
    this.changed();
  }

  /** Paint on the model with the brush, the eraser or by filling faces (null: back to the gizmo). */
  setPaint(tool: ModelPaintTool | null): void {
    if (this.paintTool === tool || this.draft) return;
    if (this.painting) this.cancel();
    this.paintTool = tool;
    this.hover = null;
    this.changed();
  }

  /** The part whose texture the options bar shows: the one selected, or a model's only one. */
  private texturePart(): Part | null {
    const m = this.model;
    if (!m) return null;
    const id = this.selected.length === 1 ? this.selected[0] : m.parts.length === 1 ? m.parts[0].id : null;
    return m.parts.find((p) => p.id === id) ?? null;
  }

  /** That part's texture made another size (its paint scaled to fit), one undo step. */
  setTextureSize(size: number): boolean {
    const m = this.model;
    const part = this.texturePart();
    if (!m || !part) return false;
    return this.apply(setTextureSize(m, part.id, size), 'history.modelTextureSize');
  }

  /** The view as the painter sees it. */
  private paintView() {
    return { base: viewFrame(this.camera, this.w, this.h), space: viewSpace(this.w, this.h), ortho: this.camera.ortho, w: Math.ceil(this.w), h: Math.ceil(this.h) };
  }

  /** Paint starts at sp: a stroke (left: colour 1, right: colour 2), or faces filled. */
  private startPaint(sp: Point, button: number, id: number, pen: { pressure: number; tilt: number } | undefined): void {
    const rest = this.model;
    const tool = this.paintTool;
    if (!rest || !tool) return;
    const poly = this.poly;
    const only = poly && poly.mode === 'faces' && poly.ids.length ? { partId: poly.partId, faces: new Set(poly.ids) } : null;
    const frame = this.host.anim.frame;
    const fps = this.host.doc.timeline.fps;
    const painter = new ModelPainter({ model: rest, pose: (m) => modelAt(m, frame, fps), view: this.paintView(), only }, this.painted);
    const color = button === 2 ? this.host.secondary : this.host.primary;
    if (tool === 'fill') {
      // The selected faces (clicked anywhere on the model), or the face clicked.
      const hit = modelPickFace(this.screen(painter.shown, null), sp);
      if (!hit) return painter.cancel();
      const part = painter.shown.parts[hit.part];
      if (only) painter.fill(only.partId, only.faces, color);
      else painter.fill(part.id, new Set([hit.face]), color);
      this.endPaint(painter, 'history.modelFill');
      return;
    }
    const brush = this.host.modelBrush(tool);
    if (!brush || !painter.hasTargets) return painter.cancel();
    this.painting = { painter, id, tool, flat: false, timer: null, moved: false };
    this.holdSpray(brush);
    this.preview = painter.shown;
    painter.begin(this.sample(sp, pen), brush, color, tool === 'eraser' ? 'erase' : 'over');
    this.changed();
  }

  /** An airbrush held still keeps spraying (at most every 30 ms), as on the picture. */
  private holdSpray(brush: ModelBrush): void {
    const p = this.painting;
    if (!p || !brush.settings.airbrush || typeof window === 'undefined') return;
    p.timer = window.setInterval(() => {
      if (this.painting !== p) return;
      if (p.moved) {
        p.moved = false;
        return;
      }
      p.painter.hold();
      this.changed();
    }, 30);
  }

  /** The stroke is over: no more spraying. */
  private stopSpray(): void {
    const p = this.painting;
    if (p?.timer != null && typeof window !== 'undefined') window.clearInterval(p.timer);
  }

  private sample(sp: Point, pen: { pressure: number; tilt: number } | undefined): StrokeSample {
    return { x: sp.x, y: sp.y, pressure: pen?.pressure ?? 1, tilt: pen?.tilt ?? 0, speed: 0 };
  }

  /** What was painted, as one undo step (the faces being edited stay selected). */
  private endPaint(painter: ModelPainter, label: I18nKey): void {
    const next = painter.finish();
    this.preview = null;
    const poly = this.poly;
    if (next && this.apply(next, label) && poly) {
      const mesh = next.parts.find((p) => p.id === poly.partId)?.mesh;
      if (mesh) poly.adopt(mesh, poly.ids, poly.mode);
    }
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
    // Nothing changed: the same parts (as the part operations leave them) and the same look.
    if (!m || next === m || (next.look === m.look && next.parts.length === m.parts.length && next.parts.every((p, i) => p === m.parts[i]))) return false;
    // A live change (a colour being picked): the session's last step gives way to this one.
    const live = this.live;
    if (live?.step && live.step.label === label && this.host.history.index === live.step.at) this.host.history.undo();
    const done = this.host.anim.setModel(this.pieceId, next, label);
    if (done && live) live.step = { at: this.host.history.index, label };
    return done;
  }

  /** While a colour is being picked: its changes make one undo step, each replacing the last. */
  private live: { step: { at: number; label: I18nKey } | null } | null = null;

  startLiveChange(): void {
    this.live = { step: null };
  }

  endLiveChange(): void {
    this.live = null;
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

  /** A part placed by numbers (the options bar), as it's seen at the frame shown: a keyed part gets a key there. */
  setPlace(id: string, place: PartPlace): boolean {
    const m = this.model;
    const p = this.posed?.parts.find((q) => q.id === id);
    if (!m || !p || samePlace(p.place, place)) return false;
    return this.apply(placePartAt(m, id, place, this.host.anim.frame, this.host.doc.timeline.fps), 'history.modelPlacePart');
  }

  /** A key for the selected part at the frame shown: from now on, placing it at a frame keys it there. */
  keyPart(): boolean {
    const m = this.model;
    const id = this.selected[0];
    return m && id ? this.apply(keyPart(m, id, this.host.anim.frame), 'history.modelKeyPart') : false;
  }

  /** The selected part's key at the frame shown taken out. */
  unkeyPart(): boolean {
    const m = this.model;
    const id = this.selected[0];
    return m && id ? this.apply(unkeyPart(m, id, this.host.anim.frame), 'history.modelUnkeyPart') : false;
  }

  /** A part's pivot (in its own space), the part staying where it is. */
  setPivot(id: string, pivot: Vec3): boolean {
    const m = this.model;
    return m ? this.apply(setPartPivot(m, id, pivot), 'history.modelPivot') : false;
  }

  /** A part turning on and on (turns a second); all nought stops it. */
  spinPart(id: string, speeds: { spin: number; tilt: number; turn: number }): boolean {
    const m = this.model;
    const p = m?.parts.find((q) => q.id === id);
    if (!m || !p) return false;
    const was = p.spin?.keys[0];
    if (was ? was.spin === speeds.spin && was.tilt === speeds.tilt && was.turn === speeds.turn && p.spin!.keys.length === 1 : !speeds.spin && !speeds.tilt && !speeds.turn) return false;
    return this.apply(setPartSpin(m, id, speeds), 'history.modelPartSpin');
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

  /** The selected parts mirrored across the model's middle, or not. */
  setMirror(on: boolean): boolean {
    const m = this.model;
    return m && this.selected.length ? this.apply(mirrorParts(m, this.selected, on), 'history.modelMirror') : false;
  }

  /** The selected parts' colour. */
  setColor(color: RGBA): boolean {
    const m = this.model;
    return m && this.selected.length ? this.apply(colorParts(m, this.selected, { ...color, a: 255 }), 'history.modelPartColor') : false;
  }

  /** The model's ink outline: on or off, its colour and width. */
  setLook(change: Partial<ModelLook>): boolean {
    const m = this.model;
    if (!m) return false;
    const look = { ...m.look, ...change };
    const width = Math.max(0.5, Math.min(50, Number.isFinite(look.outlineWidth) ? look.outlineWidth : m.look.outlineWidth));
    const next = { ...look, outlineWidth: width, outlineColor: { ...look.outlineColor, a: 255 } };
    if (JSON.stringify(next) === JSON.stringify(m.look)) return false;
    return this.apply({ ...m, look: next }, 'history.modelInk');
  }

  /** A profile part's settings changed (thickness, bevel, sides, angle). */
  reprofile(id: string, change: Partial<ExtrudeSettings> | Partial<SpinSettings>): boolean {
    const m = this.model;
    const before = m?.parts.find((p) => p.id === id);
    if (!m || !before?.profile) return false;
    const next = reprofilePart(m, id, change);
    const after = next.parts.find((p) => p.id === id);
    if (!after?.profile || JSON.stringify(after.profile) === JSON.stringify(before.profile)) return false;
    return this.apply(next, 'history.modelReshapePart');
  }

  // ---- outlines for Extrude and Spin ------------------------------------------------------------

  /**
   * Start an outline for Extrude or Spin (named `name`), clicked out on the plane of the view:
   * one seen straight on (Front if it isn't).
   */
  startProfile(kind: 'extrude' | 'spin', name: string): void {
    const view = viewName(this.camera);
    if (view !== 'front' && view !== 'side' && view !== 'top') this.camera = namedView(this.camera, 'front');
    this.draft = { kind, name, plane: gridPlane(viewName(this.camera)), points: [], source: null, hover: null };
    this.selected = [];
    this.updateDraft();
  }

  /**
   * The outline of a shape in the picture (`outline` in picture pixels; `source` names it), put
   * in the middle of the view: an extrusion's middle there, a spin's side against its axis.
   */
  useOutline(outline: readonly (readonly [number, number])[], source: string): void {
    const d = this.draft;
    if (!d || outline.length < 2) return;
    const g = this.grid;
    const [tu, tv] = toPlane(d.plane, this.camera.target).map((v) => Math.round(v / g) * g);
    const us = outline.map((q) => q[0]);
    const vs = outline.map((q) => q[1]);
    const mid = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    let du = tu - mid(us);
    let dv = tv - mid(vs);
    if (d.kind === 'spin') {
      // Against the axis: its left side on an upright one, its bottom on one across.
      if (this.spin.axis === 'vertical') du = -Math.min(...us);
      else dv = -Math.max(...vs);
    }
    d.points = outline.map(([u, v]) => [u + du, v + dv]);
    d.source = source;
    this.updateDraft();
  }

  setExtrude(change: Partial<ExtrudeSettings>): void {
    this.extrude = { ...this.extrude, ...change };
    this.updateDraft();
  }

  setSpin(change: Partial<SpinSettings>): void {
    this.spin = { ...this.spin, ...change };
    this.updateDraft();
  }

  /** Take back the last point clicked. */
  removeLastPoint(): boolean {
    const d = this.draft;
    if (!d || !d.points.length) return false;
    d.points.pop();
    d.source = null;
    this.updateDraft();
    return true;
  }

  /** Make the part from the outline (one undo step), selected; false (and says why) if the outline can't. */
  finishProfile(): boolean {
    const d = this.draft;
    const m = this.model;
    if (!d || !m) return false;
    const made = this.draftPart(m);
    if (!made) {
      this.host.notify('error', 'notice.modelOutline');
      return false;
    }
    this.draft = null;
    this.draftModel = null;
    if (!this.apply(made.model, d.kind === 'extrude' ? 'history.modelExtrude' : 'history.modelSpin')) {
      this.changed();
      return false;
    }
    this.select([made.id]);
    return true;
  }

  /** Give up the outline. */
  cancelProfile(): void {
    if (!this.draft) return;
    this.draft = null;
    this.draftModel = null;
    this.changed();
  }

  /** The profile the outline makes (about the part's origin, with where that is), or null if it can't make a part. */
  private draftProfile(): { profile: PartProfile; at: Vec3 } | null {
    const d = this.draft;
    if (!d) return null;
    const pts = d.points;
    if (pts.length < 2) return null;
    let ou: number;
    let ov: number;
    if (d.kind === 'extrude') {
      ou = pts.reduce((a, q) => a + q[0], 0) / pts.length;
      ov = pts.reduce((a, q) => a + q[1], 0) / pts.length;
    } else if (this.spin.axis === 'vertical') {
      // The axis runs up the view's middle line (u = 0): the origin on it, halfway up.
      ou = 0;
      ov = (Math.min(...pts.map((q) => q[1])) + Math.max(...pts.map((q) => q[1]))) / 2;
    } else {
      ou = (Math.min(...pts.map((q) => q[0])) + Math.max(...pts.map((q) => q[0]))) / 2;
      ov = 0;
    }
    const outline = pts.map(([u, v]) => [u - ou, v - ov] as [number, number]);
    const profile: PartProfile = d.kind === 'extrude' ? { kind: 'extrude', plane: d.plane, outline, ...this.extrude } : { kind: 'spin', plane: d.plane, outline, ...this.spin };
    return profileProblem(profile) ? null : { profile, at: fromPlane(d.plane, ou, ov) };
  }

  private draftPart(m: Model): { model: Model; id: string } | null {
    const made = this.draftProfile();
    const d = this.draft;
    if (!made || !d) return null;
    const like = m.parts.find((p) => p.id === this.selected[0]) ?? m.parts[0];
    return addProfilePart(m, made.profile, like?.color ?? { r: 188, g: 196, b: 214, a: 255 }, d.name, made.at);
  }

  private updateDraft(): void {
    const m = this.model;
    this.draftModel = m && this.draft ? (this.draftPart(m)?.model ?? null) : null;
    this.changed();
  }

  /** Where view point sp is on the outline's plane (through the model's origin), on the grid unless `free`. */
  private planePoint(sp: Point, free: boolean): [number, number] {
    const d = this.draft!;
    const [, , N] = planeBasis(d.plane);
    const ray = viewRay(this.camera, this.w, this.h, sp.x, sp.y);
    const den = N[0] * ray.dir[0] + N[1] * ray.dir[1] + N[2] * ray.dir[2];
    const t = Math.abs(den) < 1e-9 ? 0 : -(N[0] * ray.origin[0] + N[1] * ray.origin[1] + N[2] * ray.origin[2]) / den;
    const P: Vec3 = [ray.origin[0] + ray.dir[0] * t, ray.origin[1] + ray.dir[1] * t, ray.origin[2] + ray.dir[2] * t];
    const [u, v] = toPlane(d.plane, P);
    if (free || !this.snap) return [u, v];
    const g = this.grid;
    return [Math.round(u / g) * g, Math.round(v / g) * g];
  }

  // ---- pointer ------------------------------------------------------------------------------

  get busy(): boolean {
    return this.painting !== null || (this.drag !== null && this.drag.kind !== 'click');
  }

  /** The pointer left the view: no brush outline. */
  pointerLeave(): void {
    if (!this.pointer) return;
    this.pointer = null;
    this.changed();
  }

  /** The view's pointer: none over it while a brush's outline shows, a crosshair to fill. */
  get cursor(): string {
    if (this.drag && this.drag.kind !== 'click') return 'grabbing';
    if (this.paintTool === 'fill') return 'crosshair';
    return this.paintTool ? 'none' : 'default';
  }

  /** The gizmo for the selection as the view sees it now, or null with nothing selected. */
  gizmo(model: Model | null = this.shown): { shape: GizmoShape; pivot: Vec3; axes: Vec3[]; frames: Map<string, Frame> } | null {
    if (!model || !this.selected.length) return null;
    const frames = partFrames(model);
    if (this.poly) {
      // Polygon editing: on the middle of the selected points.
      const part = model.parts.find((p) => p.id === this.poly!.partId);
      const F = part ? frames.get(part.id) : undefined;
      const mid = part ? pointsMiddle(part.mesh, this.poly.selectedPoints()) : null;
      if (!part || !F || !mid) return null;
      const pivot = frameApply(F, mid[0], mid[1], mid[2]);
      const axes = this.tool === 'scale' ? frameAxes(F) : WORLD_AXES;
      const shape = gizmoShape(this.camera, this.w, this.h, pivot, axes);
      return shape ? { shape, pivot, axes, frames } : null;
    }
    const chosen = this.selected.map((id) => ({ f: frames.get(id), p: model.parts.find((q) => q.id === id) })).filter((x): x is { f: Frame; p: NonNullable<typeof x.p> } => !!x.f && !!x.p);
    if (!chosen.length) return null;
    const origins = chosen.map((x) => x.f);
    // Each part's pivot, where its frame puts it.
    const at = chosen.map(({ f, p }) => {
      const v = p.pivot ?? [0, 0, 0];
      return [0, 1, 2].map((i) => f[i * 4 + 3] + f[i * 4] * v[0] + f[i * 4 + 1] * v[1] + f[i * 4 + 2] * v[2]);
    });
    const pivot = [0, 1, 2].map((k) => at.reduce((s, q) => s + q[k], 0) / at.length) as Vec3;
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
  pointerDown(sp: Point, button: number, id: number, mods: { shift: boolean; space: boolean; ctrl?: boolean; alt?: boolean; pen?: { pressure: number; tilt: number } }): void {
    if (this.drag || this.painting || this.flatDrag) return;
    if (this.flat && sp.x < this.paneW) {
      this.flatDown(sp, button, id, mods);
      return;
    }
    this.modelDown(this.local(sp), button, id, mods);
  }

  /** A press on the flat texture: paint (or fill) it when painting; the middle button (or Space, or Alt) slides it. */
  private flatDown(sp: Point, button: number, id: number, mods: { space: boolean; alt?: boolean; pen?: { pressure: number; tilt: number } }): void {
    if (button === 1 || mods.space || mods.alt) {
      this.flatDrag = { id, last: sp };
      return;
    }
    const rest = this.model;
    const part = this.texturePart();
    const tool = this.paintTool;
    if (!rest || !part || !tool || (button !== 0 && button !== 2)) return;
    const size = part.texture?.width ?? DEFAULT_TEXTURE_SIZE;
    const f = this.flatAt(size);
    const flat = {
      partId: part.id,
      toScreen: (x: number, y: number) => ({ x: f.x + x * f.k, y: f.y + y * f.k }),
      fromScreen: (x: number, y: number) => ({ x: (x - f.x) / f.k, y: (y - f.y) / f.k }),
    };
    const poly = this.poly;
    const only = poly && poly.partId === part.id && poly.mode === 'faces' && poly.ids.length ? { partId: part.id, faces: new Set(poly.ids) } : null;
    const frame = this.host.anim.frame;
    const fps = this.host.doc.timeline.fps;
    const painter = new ModelPainter({ model: rest, pose: (m) => modelAt(m, frame, fps), view: { ...this.paintView(), w: Math.max(1, this.paneW), h: Math.ceil(this.h) }, only, flat }, this.painted);
    const color = button === 2 ? this.host.secondary : this.host.primary;
    if (tool === 'fill') {
      // The selected faces, or the face whose place is clicked.
      const t = flat.fromScreen(sp.x, sp.y);
      const face = painter.faceAtTexel(part.id, t.x, t.y);
      if (only) painter.fill(part.id, only.faces, color);
      else if (face >= 0) painter.fill(part.id, new Set([face]), color);
      else return painter.cancel();
      this.endPaint(painter, 'history.modelFill');
      return;
    }
    const brush = this.host.modelBrush(tool);
    if (!brush) return painter.cancel();
    this.painting = { painter, id, tool, flat: true, timer: null, moved: false };
    this.holdSpray(brush);
    this.preview = painter.shown;
    painter.begin(this.sample(sp, mods.pen), brush, color, tool === 'eraser' ? 'erase' : 'over');
    this.changed();
  }

  private modelDown(sp: Point, button: number, id: number, mods: { shift: boolean; space: boolean; ctrl?: boolean; alt?: boolean; pen?: { pressure: number; tilt: number } }): void {
    // Painting: the left button paints with colour 1, the right with colour 2; Alt turns the view instead.
    if (this.paintTool && (button === 0 || button === 2) && !mods.space && !mods.alt) {
      this.startPaint(sp, button, id, mods.pen);
      return;
    }
    if (this.paintTool && mods.alt && (button === 0 || button === 2)) {
      this.drag = { kind: 'orbit', id, start: sp, last: sp, shift: mods.shift };
      return;
    }
    const d = this.draft;
    if (d && button === 0 && !mods.space) {
      // Clicking the first point again closes an extrusion's outline and makes it.
      const first = d.points[0] ? projectPoint(this.camera, this.w, this.h, fromPlane(d.plane, d.points[0][0], d.points[0][1])) : null;
      if (d.kind === 'extrude' && d.points.length >= 3 && first && Math.hypot(sp.x - first.x, sp.y - first.y) <= CLOSE_PX) {
        this.finishProfile();
        return;
      }
      const q = this.planePoint(sp, mods.ctrl === true);
      const last = d.points[d.points.length - 1];
      if (!last || last[0] !== q[0] || last[1] !== q[1]) d.points.push(q);
      d.source = null;
      this.updateDraft();
      return;
    }
    // While an outline is made, the view stays straight on (it slides and zooms, but doesn't turn).
    if (d && button === 2) return;
    // Polygon editing: the gizmo moves the selected points; otherwise a click picks, a drag on empty space boxes, Alt picks a loop.
    if (this.poly && button === 0 && !mods.space) {
      const g = this.gizmo();
      const m = this.posed;
      const handle = g ? hitGizmo(g.shape, this.tool, sp) : null;
      const part = m?.parts.find((p) => p.id === this.poly!.partId);
      const F = part ? g?.frames.get(part.id) : undefined;
      if (g && m && part && F && handle) {
        const dir = handle.kind === 'axis' ? g.axes[handle.axis] : viewDirection(this.camera);
        this.drag = {
          kind: 'gizmo',
          id,
          handle,
          mode: this.tool,
          start: sp,
          model: m,
          frames: g.frames,
          moving: [],
          pivot: g.pivot,
          axes: g.axes,
          gizmo: g.shape,
          along: alongLine(this.camera, this.w, this.h, g.pivot, dir, sp),
          onPlane: onViewPlane(this.camera, this.w, this.h, g.pivot, sp),
          poly: { partId: part.id, frame: F, mesh: part.mesh, points: this.poly.selectedPoints() },
        };
        this.hover = handle;
        this.changed();
        return;
      }
      this.drag = { kind: 'elements', id, start: sp, last: sp, shift: mods.shift, alt: mods.alt === true, box: null };
      return;
    }
    if (button === 0 && !mods.space) {
      const g = this.gizmo();
      const m = this.posed;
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

  pointerMove(sp: Point, id: number, mods: { ctrl: boolean; pen?: { pressure: number; tilt: number } } = { ctrl: false }): void {
    if (this.paintTool) this.pointer = sp;
    const painting = this.painting;
    if (painting && painting.id === id) {
      painting.moved = true;
      painting.painter.to(this.sample(painting.flat ? sp : this.local(sp), mods.pen));
      this.changed();
      return;
    }
    const fd = this.flatDrag;
    if (fd && fd.id === id) {
      const part = this.texturePart();
      const f = this.flatAt(part?.texture?.width ?? DEFAULT_TEXTURE_SIZE);
      this.flatView = { ...f, x: f.x + sp.x - fd.last.x, y: f.y + sp.y - fd.last.y };
      fd.last = sp;
      this.changed();
      return;
    }
    if (this.paintTool && !this.drag) {
      this.changed();
      return;
    }
    // Over the flat texture, nothing to do but show the brush.
    if (this.flat && !this.drag && sp.x < this.paneW) return;
    this.modelMove(this.local(sp), id, mods);
  }

  private modelMove(sp: Point, id: number, mods: { ctrl: boolean }): void {
    const d = this.drag;
    if (!d && this.draft) {
      this.draft.hover = this.planePoint(sp, mods.ctrl);
      this.changed();
      return;
    }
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
    if (d.kind === 'elements') {
      if (Math.hypot(sp.x - d.start.x, sp.y - d.start.y) <= CLICK_SLOP && !d.box) return;
      d.box = { x: Math.min(d.start.x, sp.x), y: Math.min(d.start.y, sp.y), w: Math.abs(sp.x - d.start.x), h: Math.abs(sp.y - d.start.y) };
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
    const painting = this.painting;
    if (painting && painting.id === id) {
      this.stopSpray();
      this.painting = null;
      this.endPaint(painting.painter, painting.tool === 'eraser' ? 'history.modelErasePaint' : 'history.modelPaint');
      return;
    }
    if (this.flatDrag?.id === id) {
      this.flatDrag = null;
      return;
    }
    this.modelUp(this.local(sp), id);
  }

  private modelUp(sp: Point, id: number): void {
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
      const rest = this.model;
      if (d.poly) {
        const mesh = next?.parts.find((p) => p.id === d.poly!.partId)?.mesh;
        if (rest && mesh && moved && mesh !== d.poly.mesh) this.commitMesh(rest, d.poly.partId, mesh, d.mode === 'move' ? 'history.modelMovePoints' : d.mode === 'turn' ? 'history.modelTurnPoints' : 'history.modelScalePoints');
        this.changed();
        return;
      }
      if (next && rest && moved && changed) {
        let written = rest;
        for (const pid of d.moving) {
          const p = next.parts.find((q) => q.id === pid);
          if (p) written = placePartAt(written, pid, p.place, this.host.anim.frame, this.host.doc.timeline.fps);
        }
        this.apply(written, d.mode === 'move' ? 'history.modelMovePart' : d.mode === 'turn' ? 'history.modelTurnPart' : 'history.modelScalePart');
      }
      this.changed();
      return;
    }
    if (d.kind === 'elements') {
      const poly = this.poly;
      if (!poly) return;
      if (d.box) poly.select(poly.inBox(d.box), d.shift);
      else if (d.alt) poly.select(poly.loopAt(sp), d.shift);
      else {
        const hit = poly.pick(sp);
        if (hit >= 0) poly.select([hit], d.shift);
        else if (!d.shift) poly.select([]);
      }
      this.changed();
      return;
    }
    if (d.kind !== 'click' || Math.hypot(sp.x - d.start.x, sp.y - d.start.y) > CLICK_SLOP) return;
    const part = this.partAt(sp);
    if (d.shift) {
      if (part) this.select(this.selected.includes(part) ? this.selected.filter((p) => p !== part) : [...this.selected, part]);
    } else this.select(part ? [part] : []);
  }

  /** Stop a drag (Esc): a part being dragged goes back; or give up an outline. True if there was one. */
  cancel(): boolean {
    if (this.flatDrag) {
      this.flatDrag = null;
      return true;
    }
    if (this.painting) {
      this.stopSpray();
      this.painting.painter.cancel();
      this.painting = null;
      this.preview = null;
      this.changed();
      return true;
    }
    if (!this.drag && this.draft) {
      this.cancelProfile();
      return true;
    }
    if (!this.drag && this.paintTool) {
      this.setPaint(null);
      return true;
    }
    if (!this.drag && this.poly) return this.editPolygons(false);
    if (!this.drag) return false;
    this.drag = null;
    this.preview = null;
    this.changed();
    return true;
  }

  /** The wheel zooms about the pointer. */
  wheel(sp: Point, deltaY: number): void {
    if (this.flat && sp.x < this.paneW) {
      // The flat texture zooms about the pointer.
      const f = this.flatAt(this.texturePart()?.texture?.width ?? DEFAULT_TEXTURE_SIZE);
      const k = Math.max(0.05, Math.min(64, f.k * Math.exp(-deltaY / 300)));
      this.flatView = { k, x: sp.x - ((sp.x - f.x) * k) / f.k, y: sp.y - ((sp.y - f.y) * k) / f.k };
      this.changed();
      return;
    }
    const p = this.local(sp);
    this.camera = zoomAt(this.camera, this.w, this.h, Math.exp(-deltaY / 300), p.x, p.y);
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
        if (f) next = placePart(next, pid, placeFromFrame(frameChain(parentInverse(pid), frameChain(T, f)), m.parts.find((p) => p.id === pid)?.pivot));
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
      const T: Frame = [1, 0, 0, offset[0], 0, 1, 0, offset[1], 0, 0, 1, offset[2]];
      return d.poly ? this.pointsMoved(d, T) : transformed(T);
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
      const T: Frame = [R[0][0], R[0][1], R[0][2], tx(0), R[1][0], R[1][1], R[1][2], tx(1), R[2][0], R[2][1], R[2][2], tx(2)];
      return d.poly ? this.pointsMoved(d, T) : transformed(T);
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
    if (d.poly) {
      // Points: scaled about the gizmo along one axis (or all three).
      let k = factor;
      if (snap) k = Math.round(k / SCALE_STEP) * SCALE_STEP || SCALE_STEP;
      const S = d.handle.kind === 'axis' ? scaleAlong(d.axes[d.handle.axis], k) : scaleAlong(null, k);
      const p = d.pivot;
      const tx = (i: number) => p[i] - (S[i][0] * p[0] + S[i][1] * p[1] + S[i][2] * p[2]);
      return this.pointsMoved(d, [S[0][0], S[0][1], S[0][2], tx(0), S[1][0], S[1][1], S[1][2], tx(1), S[2][0], S[2][1], S[2][2], tx(2)]);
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

  /** The model with a polygon drag's points moved by T (in the model's space), as a preview. */
  private pointsMoved(d: GizmoDrag, T: Readonly<Frame>): Model {
    const poly = d.poly!;
    const inv = frameInvert(poly.frame);
    if (!inv) return d.model;
    const local = frameChain(inv, frameChain(T, poly.frame));
    return setPartMesh(d.model, poly.partId, movePoints(poly.mesh, poly.points, local, this.poly?.mirror === true));
  }

  /**
   * A move of t along model axis `axis`, snapped: the moving parts' sides (or middles) to another
   * part's when one is within a few view pixels, otherwise their origin to the grid.
   */
  private snapAlong(d: GizmoDrag, axis: 0 | 1 | 2, t: number): number {
    if (d.poly) return Math.round((d.pivot[axis] + t) / this.grid) * this.grid - d.pivot[axis];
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
      // While editing polygons the part's own edges show over it instead of its outline.
      inkFor: accent ? (part) => (chosen.has(part.id) && !this.poly ? { color: accent, width: 2.5 } : null) : undefined,
      faceColor: accent && this.poly ? (part, face) => this.poly!.faceTint(part, face, accent) : undefined,
    });
  }

  /** The view: the grid, then the model (`ctx` is in CSS px). */
  draw(ctx: CanvasRenderingContext2D, paint: PaintModel, colors: ModelEditorColors, accent: RGBA): void {
    const pw = this.paneW;
    ctx.save();
    if (pw) {
      // The model's half.
      ctx.beginPath();
      ctx.rect(pw, 0, this.w, this.h);
      ctx.clip();
      ctx.translate(pw, 0);
    }
    this.drawGrid(ctx, colors);
    const m = this.shown;
    if (m) paint(ctx, this.screen(m, this.host.doc.light, accent), { x: 0, y: 0, w: this.w, h: this.h }, this.poly?.xray ? 0.45 : 1);
    ctx.restore();
    if (pw) this.drawFlat(ctx, colors.accent);
  }

  /** The texture flat in the left half: the part shown (as being painted, while it is). */
  private drawFlat(ctx: CanvasRenderingContext2D, accent: string): void {
    const id = this.texturePart()?.id;
    const part = this.shown?.parts.find((p) => p.id === id);
    if (!part) {
      drawFlatTexture(ctx, { w: this.paneW, h: this.h, mesh: { points: [], faces: [] }, partColor: { r: 0, g: 0, b: 0, a: 255 }, image: null, size: 1, view: { x: 0, y: 0, k: 0 }, accent, selected: null });
      return;
    }
    const { mesh, texture } = prepared(part);
    const poly = this.poly;
    drawFlatTexture(ctx, {
      w: this.paneW,
      h: this.h,
      mesh,
      partColor: part.color,
      image: this.textureImage.image(texture),
      size: texture.width,
      view: this.flatAt(texture.width),
      accent,
      selected: poly && poly.partId === part.id && poly.mode === 'faces' ? new Set(poly.ids) : null,
    });
  }

  /** Over the view: the gizmo, and which way the axes go in the corner. */
  drawOverlay(ov: Overlay): void {
    const c = ov.ctx;
    const pw = this.paneW;
    c.save();
    if (pw) {
      c.beginPath();
      c.rect(pw, 0, this.w, this.h);
      c.clip();
      c.translate(pw, 0);
    }
    this.drawModelOverlay(ov);
    c.restore();
    if ((this.paintTool === 'brush' || this.paintTool === 'eraser') && this.pointer && !(this.drag && this.drag.kind !== 'click') && !this.flatDrag) {
      const b = this.host.modelBrush(this.paintTool);
      if (b) ov.brushCursor(this.pointer, Math.max(0.5, b.size / 2));
    }
  }

  /** Over the model's view: the gizmo, and which way the axes go in the corner. */
  private drawModelOverlay(ov: Overlay): void {
    const c = ov.ctx;
    if (this.draft) this.drawDraft(c, ov.theme.accent);
    else if (this.poly) {
      this.poly.drawOverlay(c, ov.theme.accent, this.drag?.kind === 'elements' ? (this.drag.box ?? null) : null);
      this.drawGizmo(c);
    }
    else this.drawGizmo(c);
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

  /** The outline being made: its points and sides, the side to the pointer, and a spin's axis. */
  private drawDraft(c: CanvasRenderingContext2D, accent: string): void {
    const d = this.draft!;
    const at = (q: readonly [number, number]) => projectPoint(this.camera, this.w, this.h, fromPlane(d.plane, q[0], q[1]));
    c.save();
    if (d.kind === 'spin') {
      // The axis it spins round, through the model's origin.
      const big = 1e5;
      const a = at(this.spin.axis === 'vertical' ? [0, -big] : [-big, 0]);
      const b = at(this.spin.axis === 'vertical' ? [0, big] : [big, 0]);
      if (a && b) {
        c.setLineDash([6, 5]);
        c.strokeStyle = accent;
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
        c.setLineDash([]);
      }
    }
    const pts = d.points.map(at).filter((p): p is NonNullable<typeof p> => p !== null);
    const hover = d.hover ? at(d.hover) : null;
    c.strokeStyle = accent;
    c.lineWidth = 2;
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    if (hover && pts.length) c.lineTo(hover.x, hover.y);
    // An extrusion's outline closes back to its start.
    if (d.kind === 'extrude' && pts.length > 2) c.lineTo(pts[0].x, pts[0].y);
    c.stroke();
    pts.forEach((p, i) => {
      c.fillStyle = i === 0 ? accent : '#ffffff';
      c.strokeStyle = accent;
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(p.x, p.y, i === 0 ? 5 : 3.5, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    });
    if (hover) {
      c.strokeStyle = accent;
      c.beginPath();
      c.arc(hover.x, hover.y, 3, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
  }

  private drawGizmo(c: CanvasRenderingContext2D): void {
    // Painting: the gizmo can't be used, so it doesn't show.
    if (this.paintTool) return;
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

/** A profile's settings for the options bar (its outline left out). */
function profileSettings(p: PartProfile | null): ModelEditorPart['profile'] {
  if (!p) return null;
  return p.kind === 'extrude' ? { kind: 'extrude', depth: p.depth, bevel: p.bevel, bevelSteps: p.bevelSteps } : { kind: 'spin', sides: p.sides, angle: p.angle, axis: p.axis };
}

/** A frame's three axes, each made a unit long. */
function frameAxes(F: Readonly<Frame>): Vec3[] {
  return [0, 1, 2].map((i) => {
    const c: Vec3 = [F[i], F[4 + i], F[8 + i]];
    const l = Math.hypot(c[0], c[1], c[2]) || 1;
    return c.map((v) => v / l) as Vec3;
  });
}

/** Scaling by k along unit axis a (all three axes with null), as rows. */
function scaleAlong(a: Readonly<Vec3> | null, k: number): [Vec3, Vec3, Vec3] {
  if (!a) return [[k, 0, 0], [0, k, 0], [0, 0, k]];
  const m = k - 1;
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + m * a[i] * a[j])) as [Vec3, Vec3, Vec3];
}

/** The operations whose amounts can be changed afterwards. */
const ADJUSTABLE = new Set<PolyOp>(['extrude', 'inset', 'bevel', 'loopCut', 'merge']);

const OP_LABEL: Record<PolyOp, I18nKey> = {
  extrude: 'history.modelOp.extrude',
  inset: 'history.modelOp.inset',
  bevel: 'history.modelOp.bevel',
  loopCut: 'history.modelOp.loopCut',
  knife: 'history.modelOp.knife',
  merge: 'history.modelOp.merge',
  split: 'history.modelOp.split',
  fill: 'history.modelOp.fill',
  delete: 'history.modelOp.delete',
  flip: 'history.modelOp.flip',
  triangulate: 'history.modelOp.triangulate',
};

/** What to say when an operation has nothing to work on. */
const OP_NOTICE: Record<PolyOp, I18nKey> = {
  extrude: 'notice.modelOp.faces',
  inset: 'notice.modelOp.faces',
  bevel: 'notice.modelOp.edges',
  loopCut: 'notice.modelOp.loopCut',
  knife: 'notice.modelOp.knife',
  merge: 'notice.modelOp.merge',
  split: 'notice.modelOp.faces',
  fill: 'notice.modelOp.fill',
  delete: 'notice.modelOp.delete',
  flip: 'notice.modelOp.faces',
  triangulate: 'notice.modelOp.faces',
};

/** An operation on a mesh's selection with these amounts, or null when there's nothing it can do. */
function runOp(kind: PolyOp, m: Mesh, mode: ElementMode, ids: readonly number[], p: PolyOpParams): OpResult | null {
  switch (kind) {
    case 'extrude':
      return extrudeFaces(m, mode, ids, p.distance);
    case 'inset':
      return insetFaces(m, mode, ids, p.amount);
    case 'bevel':
      return bevelEdges(m, mode, ids, p.amount);
    case 'loopCut': {
      // Across the first selected edge (or one the selection makes).
      const e = mode === 'edges' ? ids[0] : undefined;
      return e === undefined ? null : loopCut(m, e, p.cuts, p.position);
    }
    case 'knife':
      return knife(m, mode, ids);
    case 'merge':
      return mergePoints(m, mode, ids, p.merge, p.distance);
    case 'split':
      return splitFaces(m, mode, ids);
    case 'fill':
      return fillHoles(m, mode, ids);
    case 'delete':
      return deleteElements(m, mode, ids);
    case 'flip':
      return flipFaces(m, mode, ids);
    case 'triangulate':
      return triangulateFaces(m, mode, ids);
  }
}
