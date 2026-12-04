import type { RGBA } from '../../core/color';
import type { Point } from '../../core/geometry';
import { frameChain, type Frame } from '../../anim/frames';
import { faceCentre, type Mesh } from '../mesh';
import { convertSelection, edgeLoop, faceEdgesOf, faceLoop, meshEdges, selectionPoints, withTwins, type ElementMode } from '../meshEdit';
import { partFrames, type Model, type Part } from '../model';
import { depthMap, modelPickFace, projectPoints, type ScreenModel } from '../modelDraw';
import { viewFrame, viewSpace, type ModelCamera } from './modelCamera';

/**
 * Polygon editing of one part: which of its points, edges or faces are selected, and how they
 * show and are picked on the editor's view. Points and edges behind the model can't be seen or
 * picked unless X-ray is on. With Mirror edits on, every selection takes in its twins across the
 * part's middle, so whatever is done to it is done to both halves.
 */

/** What polygon editing needs from the editor. */
export interface PolygonHost {
  camera(): ModelCamera;
  size(): { w: number; h: number };
  /** The model as the view shows it now (at the frame shown). */
  shown(): Model | null;
  /** The model as the view sees it, for depth (no colours needed). */
  screenOf(m: Model): ScreenModel;
  changed(): void;
}

interface OnScreen {
  key: string;
  /** Each point of the part on the view (null behind the camera), and whether it can be seen. */
  pts: ({ x: number; y: number; z: number } | null)[];
  seen: boolean[];
  /** Each face's middle on the view, and whether it can be seen. */
  centres: ({ x: number; y: number; z: number } | null)[];
  centreSeen: boolean[];
  edgeSeen: boolean[];
  sm: ScreenModel;
  partIndex: number;
}

/** How near (view pixels) the pointer must be to a point, an edge or a face's middle to pick it. */
const PICK_POINT = 10;
const PICK_EDGE = 8;
/** How near an edge Alt+click must be to pick its loop (in faces mode, the face under the pointer's nearest edge). */
const LOOP_REACH = 40;
/** How much further than the surface in front of it a point can be and still show (view pixels of depth). */
const DEPTH_SLACK = 4;

export class PolygonEdit {
  mode: ElementMode = 'faces';
  ids: number[] = [];
  xray = false;
  mirror = false;
  /** The mesh the selection is of: when the part's mesh changes some other way (undo), the selection goes. */
  private mesh: Mesh | null;
  private cache: OnScreen | null = null;

  constructor(
    private readonly host: PolygonHost,
    readonly partId: string,
  ) {
    this.mesh = this.part()?.mesh ?? null;
  }

  /** The part being edited, as the view shows it. */
  part(): Part | null {
    return this.host.shown()?.parts.find((p) => p.id === this.partId) ?? null;
  }

  /** After any change: false when the part is gone; a selection of an older mesh is dropped. */
  refresh(): boolean {
    const p = this.part();
    if (!p) return false;
    if (p.mesh !== this.mesh) {
      this.mesh = p.mesh;
      this.ids = [];
    }
    return true;
  }

  /** The selection is now of \`mesh\` (an edit of ours made it), and is \`ids\` in \`mode\`. */
  adopt(mesh: Mesh, ids: readonly number[], mode: ElementMode = this.mode): void {
    this.mesh = mesh;
    this.mode = mode;
    this.ids = this.withTwins(mesh, mode, ids);
  }

  private count(m: Mesh): number {
    return this.mode === 'points' ? m.points.length : this.mode === 'edges' ? meshEdges(m).length : m.faces.length;
  }

  private withTwins(m: Mesh, mode: ElementMode, ids: readonly number[]): number[] {
    const clean = [...new Set(ids)].sort((a, b) => a - b);
    return this.mirror ? withTwins(m, mode, clean) : clean;
  }

  setMode(mode: ElementMode): void {
    const p = this.part();
    if (!p || mode === this.mode) return;
    this.ids = this.withTwins(p.mesh, mode, convertSelection(p.mesh, this.mode, this.ids, mode));
    this.mode = mode;
    this.host.changed();
  }

  /** Select \`ids\` (with Shift: add them, or take them out if they're all in already). */
  /** The next (dir 1) or previous (−1) point, edge or face after the last selected: alone, or added (selecting by keyboard). */
  step(dir: 1 | -1, add: boolean): void {
    const p = this.part();
    const n = p ? this.count(p.mesh) : 0;
    if (!p || !n) return;
    const last = this.ids.length ? this.ids[this.ids.length - 1] : dir > 0 ? -1 : 0;
    const next = (((last + dir) % n) + n) % n;
    if (add && this.ids.includes(next)) return;
    this.select([next], add);
  }

  select(ids: readonly number[], add = false): void {
    const p = this.part();
    if (!p) return;
    let next: number[];
    if (!add) next = [...ids];
    else if (ids.length && ids.every((i) => this.ids.includes(i))) next = this.ids.filter((i) => !ids.includes(i));
    else next = [...this.ids, ...ids];
    // Taking out with Mirror edits on takes out the twins too.
    const twins = add && ids.length && ids.every((i) => this.ids.includes(i)) ? this.withTwins(p.mesh, this.mode, ids) : null;
    this.ids = twins ? next.filter((i) => !twins.includes(i)) : this.withTwins(p.mesh, this.mode, next);
    this.host.changed();
  }

  /** Everything, or nothing when everything is selected already. */
  selectAll(): void {
    const p = this.part();
    if (!p) return;
    const all = this.count(p.mesh);
    this.ids = this.ids.length === all ? [] : [...Array(all).keys()];
    this.host.changed();
  }

  setXray(on: boolean): void {
    this.xray = on;
    this.cache = null;
    this.host.changed();
  }

  setMirror(on: boolean): void {
    this.mirror = on;
    const p = this.part();
    if (on && p) this.ids = this.withTwins(p.mesh, this.mode, this.ids);
    this.host.changed();
  }

  /** The selected points (whatever the mode). */
  selectedPoints(): number[] {
    const p = this.part();
    return p ? selectionPoints(p.mesh, this.mode, this.ids) : [];
  }

  /** Selected faces' colour on the view (a tint of the accent), for the editor's drawing. */
  faceTint(part: Part, face: number, accent: RGBA): RGBA | null {
    if (part.id !== this.partId || this.mode !== 'faces' || !this.ids.includes(face)) return null;
    const base = part.mesh.faces[face]?.color ?? part.color;
    const k = 0.55;
    return { r: base.r + (accent.r - base.r) * k, g: base.g + (accent.g - base.g) * k, b: base.b + (accent.b - base.b) * k, a: 255 };
  }

  // ---- on the view ----------------------------------------------------------------------------

  /** The part's points and faces on the view, and which show, worked out once per view and model. */
  private onScreen(): OnScreen | null {
    const m = this.host.shown();
    const p = this.part();
    if (!m || !p) return null;
    const { w, h } = this.host.size();
    const cam = this.host.camera();
    const key = JSON.stringify([cam, w, h, this.xray]);
    if (this.cache && this.cache.key === key && this.cache.sm && this.cacheModel === m) return this.cache;
    const F = partFrames(m).get(p.id);
    if (!F) return null;
    const base: Frame = frameChain(viewFrame(cam, w, h), F);
    const space = viewSpace(w, h);
    const pts = projectPoints(p.mesh.points, base, space, cam.ortho);
    const centres = projectPoints(
      p.mesh.faces.map((f) => faceCentre(p.mesh.points, f)),
      base,
      space,
      cam.ortho,
    );
    const sm = this.host.screenOf(m);
    const depth = depthMap(sm, w, h);
    const shows = (q: { x: number; y: number; z: number } | null): boolean => {
      if (!q) return false;
      if (this.xray) return true;
      const gx = Math.floor(q.x / depth.step);
      const gy = Math.floor(q.y / depth.step);
      if (gx < 0 || gy < 0 || gx >= depth.cols || gy >= depth.rows) return false;
      // The nearest surface around it (a point on a corner sits where several faces meet).
      let near = Infinity;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = gx + dx;
        const y = gy + dy;
        if (x >= 0 && y >= 0 && x < depth.cols && y < depth.rows) near = Math.min(near, depth.z[y * depth.cols + x]);
      }
      return q.z <= near + DEPTH_SLACK || near === Infinity;
    };
    const seen = pts.map(shows);
    const centreSeen = centres.map(shows);
    const edgeSeen = meshEdges(p.mesh).map((e) => {
      const a = pts[e.a];
      const b = pts[e.b];
      return !!a && !!b && shows({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
    });
    this.cacheModel = m;
    this.cache = { key, pts, seen, centres, centreSeen, edgeSeen, sm, partIndex: m.parts.indexOf(p) };
    return this.cache;
  }

  private cacheModel: Model | null = null;

  /** The element of the mode under view point sp, or -1. */
  pick(sp: Point): number {
    const s = this.onScreen();
    const p = this.part();
    if (!s || !p) return -1;
    if (this.mode === 'points') return nearestPoint(s.pts, s.seen, sp, PICK_POINT);
    if (this.mode === 'edges') return this.nearestEdge(s, p.mesh, sp);
    // A face: the one in front under the pointer; in X-ray, the one whose middle is nearest.
    if (this.xray) return nearestPoint(s.centres, s.centreSeen, sp, PICK_POINT * 1.5);
    const hit = modelPickFace(s.sm, sp);
    return hit && hit.part === s.partIndex ? hit.face : -1;
  }

  private nearestEdge(s: OnScreen, m: Mesh, sp: Point, reach = PICK_EDGE, only?: readonly number[]): number {
    let best = -1;
    let near = reach;
    const among = only ? new Set(only) : null;
    meshEdges(m).forEach((e, i) => {
      if (among && !among.has(i)) return;
      const a = s.pts[e.a];
      const b = s.pts[e.b];
      if (!a || !b || !s.edgeSeen[i]) return;
      const d = segmentDistance(sp, a, b);
      if (d < near) {
        near = d;
        best = i;
      }
    });
    return best;
  }

  /** The loop through the edge nearest the pointer: its edges, its points, or the ring of faces across it. */
  loopAt(sp: Point): number[] {
    const s = this.onScreen();
    const p = this.part();
    if (!s || !p) return [];
    // The edge nearest the pointer: of the face under it, in faces mode; else within a short reach.
    const face = this.mode === 'faces' && !this.xray ? modelPickFace(s.sm, sp) : null;
    const e = face && face.part === s.partIndex ? this.nearestEdge(s, p.mesh, sp, Infinity, faceEdgesOf(p.mesh, face.face)) : this.nearestEdge(s, p.mesh, sp, LOOP_REACH);
    if (e < 0) return [];
    if (this.mode === 'faces') return faceLoop(p.mesh, e);
    const loop = edgeLoop(p.mesh, e);
    return this.mode === 'edges' ? loop : selectionPoints(p.mesh, 'edges', loop);
  }

  /** The elements whose points (an edge's or face's middle) lie inside the box and can be seen (or any, in X-ray). */
  inBox(r: { x: number; y: number; w: number; h: number }): number[] {
    const s = this.onScreen();
    const p = this.part();
    if (!s || !p) return [];
    const inside = (q: { x: number; y: number } | null) => !!q && q.x >= r.x && q.y >= r.y && q.x <= r.x + r.w && q.y <= r.y + r.h;
    if (this.mode === 'points') return s.pts.flatMap((q, i) => (s.seen[i] && inside(q) ? [i] : []));
    if (this.mode === 'faces') return s.centres.flatMap((q, i) => (s.centreSeen[i] && inside(q) ? [i] : []));
    return meshEdges(p.mesh).flatMap((e, i) => {
      const a = s.pts[e.a];
      const b = s.pts[e.b];
      return a && b && s.edgeSeen[i] && inside({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) ? [i] : [];
    });
  }

  /** The part's edges, and its points or faces' middles, over the view: the selected ones in the accent. */
  drawOverlay(c: CanvasRenderingContext2D, accent: string, box: { x: number; y: number; w: number; h: number } | null): void {
    const s = this.onScreen();
    const p = this.part();
    if (!s || !p) return;
    const chosen = new Set(this.ids);
    const pointsChosen = new Set(this.selectedPoints());
    c.save();
    c.lineCap = 'round';
    meshEdges(p.mesh).forEach((e, i) => {
      const a = s.pts[e.a];
      const b = s.pts[e.b];
      if (!a || !b || !s.edgeSeen[i]) return;
      const on = this.mode === 'edges' ? chosen.has(i) : pointsChosen.has(e.a) && pointsChosen.has(e.b);
      c.strokeStyle = on ? accent : 'rgba(230, 230, 242, 0.55)';
      c.lineWidth = on ? 2.5 : 1;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    });
    const dot = (q: { x: number; y: number }, on: boolean, r: number) => {
      c.fillStyle = on ? accent : 'rgba(20, 20, 28, 0.9)';
      c.strokeStyle = on ? '#ffffff' : 'rgba(235, 235, 245, 0.85)';
      c.lineWidth = 1;
      c.fillRect(q.x - r, q.y - r, r * 2, r * 2);
      c.strokeRect(q.x - r + 0.5, q.y - r + 0.5, r * 2 - 1, r * 2 - 1);
    };
    if (this.mode === 'points') s.pts.forEach((q, i) => q && s.seen[i] && dot(q, chosen.has(i), 3));
    if (this.mode === 'faces') s.centres.forEach((q, i) => q && s.centreSeen[i] && dot(q, chosen.has(i), 2));
    if (box) {
      c.setLineDash([4, 3]);
      c.strokeStyle = accent;
      c.lineWidth = 1;
      c.strokeRect(box.x + 0.5, box.y + 0.5, box.w, box.h);
      c.fillStyle = 'rgba(120, 120, 255, 0.08)';
      c.fillRect(box.x, box.y, box.w, box.h);
    }
    c.restore();
  }
}

function nearestPoint(pts: readonly ({ x: number; y: number } | null)[], seen: readonly boolean[], sp: Point, reach: number): number {
  let best = -1;
  let near = reach;
  pts.forEach((q, i) => {
    if (!q || !seen[i]) return;
    const d = Math.hypot(q.x - sp.x, q.y - sp.y);
    if (d < near) {
      near = d;
      best = i;
    }
  });
  return best;
}

function segmentDistance(p: Point, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}
