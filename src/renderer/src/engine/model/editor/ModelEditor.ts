import type { RGBA } from '../../core/color';
import type { Point, Rect } from '../../core/geometry';
import type { Piece } from '../../anim/piece';
import type { Light, Vec3 } from '../../anim/space';
import type { I18nKey } from '../../../i18n';
import type { Overlay } from '../../render/Overlay';
import { modelBounds, type Model } from '../model';
import { modelPick, screenModelAt, type ScreenModel } from '../modelDraw';
import { fitView, gridPlane, namedView, orbit, pan, projectPoint, startView, viewFrame, viewName, viewRotation, viewSpace, zoomAt, focalLength, type ModelCamera, type ModelViewName } from './modelCamera';

/**
 * The model editor: one model piece's model, seen in a view of its own that turns, slides and
 * zooms, with a ground grid and axes, and its parts to select. It never holds the model itself:
 * every change goes to the piece as one undo step (AnimationController.setModel), so undo, redo
 * and the picture always agree with what the editor shows.
 */

export interface ModelEditorHost {
  readonly anim: { piece(id: string | null): Piece | null; setModel(id: string, model: Model, label?: I18nKey): boolean };
  readonly doc: { readonly light: Light };
  /** Something the editor shows changed: draw it again and tell the interface. */
  editorChanged(): void;
}

export interface ModelEditorInfo {
  pieceId: string;
  name: string;
  /** The named view it's looking from, or null when turned by hand. */
  view: ModelViewName | null;
  parts: { id: string; name: string; parent: string | null }[];
  selected: string[];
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
/** A press that moves less than this is a click. */
const CLICK_SLOP = 4;
export const DEFAULT_GRID = 20;

export class ModelEditor {
  camera: ModelCamera;
  selected: string[] = [];
  grid = DEFAULT_GRID;
  private w: number;
  private h: number;
  private drag: { kind: 'orbit' | 'pan' | 'click'; id: number; start: Point; last: Point; shift: boolean } | null = null;

  constructor(
    private readonly host: ModelEditorHost,
    readonly pieceId: string,
    w: number,
    h: number,
  ) {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    const m = this.model;
    this.camera = m ? startView(m, this.w, this.h) : startView({ parts: [], look: { outline: false, outlineColor: { r: 0, g: 0, b: 0, a: 255 }, outlineWidth: 1 } }, this.w, this.h);
  }

  get piece(): Piece | null {
    const p = this.host.anim.piece(this.pieceId);
    return p?.model ? p : null;
  }

  get model(): Model | null {
    return this.piece?.model ?? null;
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
    const m = p?.model;
    return {
      pieceId: this.pieceId,
      name: p?.name ?? '',
      view: viewName(this.camera),
      parts: m ? m.parts.map((q) => ({ id: q.id, name: q.name, parent: q.parent })) : [],
      selected: [...this.selected],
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

  // ---- pointer ------------------------------------------------------------------------------

  get busy(): boolean {
    return this.drag !== null && this.drag.kind !== 'click';
  }

  /** Right button turns the view, middle (or Space with the left) slides it, left selects. */
  pointerDown(sp: Point, button: number, id: number, mods: { shift: boolean; space: boolean }): void {
    if (this.drag) return;
    const kind = button === 2 ? 'orbit' : button === 1 || (button === 0 && mods.space) ? 'pan' : button === 0 ? 'click' : null;
    if (!kind) return;
    this.drag = { kind, id, start: sp, last: sp, shift: mods.shift };
  }

  pointerMove(sp: Point, id: number): void {
    const d = this.drag;
    if (!d || d.id !== id) return;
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
    if (d.kind !== 'click' || Math.hypot(sp.x - d.start.x, sp.y - d.start.y) > CLICK_SLOP) return;
    const part = this.partAt(sp);
    if (d.shift) {
      if (part) this.select(this.selected.includes(part) ? this.selected.filter((p) => p !== part) : [...this.selected, part]);
    } else this.select(part ? [part] : []);
  }

  /** Stop a drag of the view (Esc). True if there was one. */
  cancel(): boolean {
    if (!this.drag) return false;
    this.drag = null;
    return true;
  }

  /** The wheel zooms about the pointer. */
  wheel(sp: Point, deltaY: number): void {
    this.camera = zoomAt(this.camera, this.w, this.h, Math.exp(-deltaY / 300), sp.x, sp.y);
    this.changed();
  }

  /** The part under view point sp, nearest first, or null. */
  partAt(sp: Point): string | null {
    const m = this.model;
    if (!m) return null;
    const i = modelPick(this.screen(m, null), sp);
    return i >= 0 ? m.parts[i].id : null;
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
    const m = this.model;
    if (m) paint(ctx, this.screen(m, this.host.doc.light, accent), { x: 0, y: 0, w: this.w, h: this.h });
  }

  /** Over the view: which way the axes go, in the corner. */
  drawOverlay(ov: Overlay): void {
    const c = ov.ctx;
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
