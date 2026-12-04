import type { RGBA } from '../../core/color';
import type { Rect } from '../../core/geometry';
import { frameApply, frameChain, type Frame } from '../../anim/frames';
import { NEAR, type Space, type Vec3 } from '../../anim/space';
import { BrushStroke, strokeSeed, type StrokeSample } from '../../brush/BrushStroke';
import { dabShapeOf, paintDabInto } from '../../brush/dab';
import type { BrushSettings } from '../../brush/types';
import { Surface, TILE_SIZE } from '../../raster/Surface';
import type { Mesh } from '../mesh';
import { partInstances, type Model, type Part } from '../model';
import { ORTHO_DEPTH, sampleSurface, trianglesOf } from '../modelDraw';
import { paintable, texturePad, triangleTexels } from '../unwrap';

/**
 * Painting on a model, as Blender's texture paint does: a stroke is painted flat over the view
 * (by the brush engine, as on a layer), then every texel of a part's texture whose place on the
 * model shows there takes the stroke as it lands on the view: its faces as seen, in front of
 * everything else, and over their edges (paint runs into the room round each face's place on the
 * texture, so no seam shows). Faces seen nearly edge-on take less. A mirrored copy shares its
 * part's texture, so paint on either side shows on both.
 *
 * The stroke is laid over each texture as it was when the stroke began (so flow builds up only
 * under the stroke's opacity), into a copy sharing its untouched tiles: the part keeps the one it
 * had for undo.
 */

export type ModelPaintTool = 'brush' | 'eraser' | 'fill';

export interface ModelBrush {
  settings: BrushSettings;
  /** Diameter in view px. */
  size: number;
  /** 0–1. */
  opacity: number;
  /** Pressure dynamics are ignored when this is off. */
  pressure: boolean;
}

/** How a view sees the model: what places its own points in 3D, the camera, straight on or not, and the view's size (px). */
export interface PaintView {
  base: Readonly<Frame>;
  space: Space;
  ortho: boolean;
  w: number;
  h: number;
}

/**
 * Each texel's triangle of a mesh laid out on a texture `size` square (−1: none): its own, or in the
 * room round the faces, the nearest one's (so it takes paint from where that face's edge is).
 */
interface Layout {
  size: number;
  owner: Int32Array;
  /** The mesh's triangles, numbered: face and corners (positions in the face). */
  tris: { face: number; a: number; b: number; c: number }[];
}

const layouts = new WeakMap<Mesh, Layout>();

function layoutOf(mesh: Mesh, size: number): Layout {
  const hit = layouts.get(mesh);
  if (hit && hit.size === size) return hit;
  const owner = new Int32Array(size * size).fill(-1);
  const inside = new Uint8Array(size * size);
  const near = new Float32Array(size * size).fill(Infinity);
  const tris: Layout['tris'] = [];
  const pad = texturePad(size);
  const faceTris = trianglesOf(mesh);
  mesh.faces.forEach((f, face) => {
    const uv = f.uv;
    if (!uv) return;
    for (const [a, b, c] of faceTris[face]) {
      const id = tris.push({ face, a, b, c }) - 1;
      triangleTexels([uv[a][0] * size, uv[a][1] * size], [uv[b][0] * size, uv[b][1] * size], [uv[c][0] * size, uv[c][1] * size], size, pad, (x, y, _w0, _w1, _w2, inTri, d) => {
        const t = y * size + x;
        if (inTri) {
          if (!inside[t]) {
            owner[t] = id;
            inside[t] = 1;
          }
        } else if (!inside[t] && d < near[t]) {
          owner[t] = id;
          near[t] = d;
        }
      });
    }
  });
  const out = { size, owner, tris };
  layouts.set(mesh, out);
  return out;
}

/** A part being painted: its texture as the stroke found it, the copy being painted, and how much of the stroke each texel has taken. */
interface Target {
  part: Part;
  mesh: Mesh;
  orig: Surface;
  work: Surface;
  layout: Layout;
  /** The most of the stroke each texel has taken so far (0–255), so a copy seeing less never undoes one seeing more. */
  taken: Uint8Array;
  changed: Rect | null;
}

/** A triangle of a part as one copy of it is seen: corners on the view (x, y) with their distance (z). */
interface Seen {
  target: Target;
  tri: number;
  x: [number, number, number];
  y: [number, number, number];
  z: [number, number, number];
  box: Rect;
  /** Its texels (and the room round them). */
  texels: Rect;
  /** How far behind what the view shows a texel may be and still show (the triangle's slope across a pixel). */
  tol: number;
  /** How much it takes: less for faces seen nearly edge-on. */
  k: number;
}

/** Faces seen this close to edge-on take nothing; from this one on, all. */
const EDGE_ON = Math.cos((88 * Math.PI) / 180);
const FACING = Math.cos((75 * Math.PI) / 180);

const unwrapped = new WeakMap<Mesh, { mesh: Mesh; texture: Surface }>();
/** Painted parts with faces still to lay out (a model from elsewhere), laid out once each. */
const laidOut = new WeakMap<Part, { mesh: Mesh; texture: Surface }>();

/** A part laid out ready to paint (worked out once for a part never painted). */
export function prepared(p: Part): { mesh: Mesh; texture: Surface } {
  if (p.texture && p.mesh.faces.every((f) => f.uv)) return { mesh: p.mesh, texture: p.texture };
  if (!p.texture) {
    let u = unwrapped.get(p.mesh);
    if (!u) {
      u = paintable({ mesh: p.mesh });
      unwrapped.set(p.mesh, u);
    }
    return u;
  }
  let l = laidOut.get(p);
  if (!l) {
    l = paintable({ mesh: p.mesh, texture: p.texture });
    laidOut.set(p, l);
  }
  return l;
}

export interface ModelPainterOptions {
  /** The model at rest (whose parts are painted) and as shown (posed at the frame). */
  model: Model;
  pose: (m: Model) => Model;
  view: PaintView;
  /** Only these faces of this part, or any face of any part. */
  only: { partId: string; faces: ReadonlySet<number> } | null;
  /** Painting one part's texture laid flat on the view instead: where its texels show (texel units, +0.5 at a texel's middle), both ways. */
  flat?: { partId: string; toScreen(x: number, y: number): { x: number; y: number }; fromScreen(x: number, y: number): { x: number; y: number } } | null;
}

/** One stroke (or fill) on a model. */
export class ModelPainter {
  private readonly targets = new Map<string, Target>();
  private readonly seen: Seen[] = [];
  /** How far what shows is at each view pixel; then the furthest of that round each pixel (see `spread`). */
  private depth: Float32Array;
  /** The model with the copies being painted, at rest and as shown. */
  readonly working: Model;
  readonly shown: Model;
  private stroke: BrushStroke | null = null;
  private buffer: Surface | null = null;
  private op: 'over' | 'erase' = 'over';
  private opacity = 1;
  private color: RGBA = { r: 0, g: 0, b: 0, a: 255 };
  private readonly view: PaintView;
  private readonly onChange: (t: Surface, r: Rect) => void;
  private readonly flat: ModelPainterOptions['flat'];
  private readonly only: ModelPainterOptions['only'];

  constructor(o: ModelPainterOptions, onChange: (texture: Surface, r: Rect) => void) {
    this.view = o.view;
    this.onChange = onChange;
    this.flat = o.flat ?? null;
    this.only = o.only;
    const one = o.flat?.partId ?? o.only?.partId ?? null;
    const parts = o.model.parts.map((p) => {
      if (one && p.id !== one) return p;
      const { mesh, texture } = prepared(p);
      const work = texture.snapshot();
      work.beginEdit();
      const t: Target = { part: p, mesh, orig: texture, work, layout: layoutOf(mesh, texture.width), taken: new Uint8Array(texture.width * texture.height), changed: null };
      this.targets.set(p.id, t);
      return { ...p, mesh, texture: work };
    });
    this.working = { ...o.model, parts };
    this.shown = o.pose(this.working);
    const { w, h } = o.view;
    // Flat, nothing hides anything.
    this.depth = this.flat ? new Float32Array(0) : new Float32Array(w * h).fill(Infinity);
    if (!this.flat) {
      this.see(o.only);
      this.depth = spread(this.depth, w, h);
    }
  }

  /** Where every part's triangles are on the view: the depth of what shows, and the painted parts' triangles. */
  private see(only: ModelPainterOptions['only']): void {
    const { base, space, ortho, w, h } = this.view;
    const { cx, cy, f, px, py, pz } = space;
    const near = ortho ? 0 : f * NEAR;
    const eye: Vec3 = [cx + px, cy + py, pz - f];
    for (const { part, frame } of partInstances(this.shown)) {
      const F = frameChain(base, frame);
      const world = part.mesh.points.map((q) => frameApply(F, q[0], q[1], q[2]));
      const screen = world.map((W) => {
        if (ortho) return { x: W[0], y: W[1], z: W[2] + ORTHO_DEPTH };
        const z = W[2] + f - pz;
        return z > near ? { x: cx + (f * (W[0] - cx - px)) / z, y: cy + (f * (W[1] - cy - py)) / z, z } : null;
      });
      const target = this.targets.get(part.id);
      const faceTris = trianglesOf(part.mesh);
      const layoutIds = target ? new Map(target.layout.tris.map((t, i) => [`${t.face} ${t.a} ${t.b} ${t.c}`, i])) : null;
      part.mesh.faces.forEach((face, fi) => {
        for (const [a, b, c] of faceTris[fi]) {
          const s = [screen[face.v[a]], screen[face.v[b]], screen[face.v[c]]];
          if (!s[0] || !s[1] || !s[2]) continue;
          const S = s as { x: number; y: number; z: number }[];
          this.depthTriangle(S, w, h, ortho);
          if (!target || !layoutIds || (only && !only.faces.has(fi)) || !face.uv) continue;
          const tri = layoutIds.get(`${fi} ${a} ${b} ${c}`);
          if (tri === undefined) continue;
          // How squarely it's seen, at its middle.
          const W = [world[face.v[a]], world[face.v[b]], world[face.v[c]]];
          const e1 = [W[1][0] - W[0][0], W[1][1] - W[0][1], W[1][2] - W[0][2]];
          const e2 = [W[2][0] - W[0][0], W[2][1] - W[0][1], W[2][2] - W[0][2]];
          const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
          const nl = Math.hypot(n[0], n[1], n[2]);
          if (nl < 1e-12) continue;
          const mid = [0, 1, 2].map((k) => (W[0][k] + W[1][k] + W[2][k]) / 3);
          const ray = ortho ? [0, 0, 1] : [mid[0] - eye[0], mid[1] - eye[1], mid[2] - eye[2]];
          const rl = Math.hypot(ray[0], ray[1], ray[2]) || 1;
          const cos = Math.abs(n[0] * ray[0] + n[1] * ray[1] + n[2] * ray[2]) / (nl * rl);
          const k = Math.max(0, Math.min(1, (cos - EDGE_ON) / (FACING - EDGE_ON)));
          if (k <= 0) continue;
          const xs = [S[0].x, S[1].x, S[2].x] as [number, number, number];
          const ys = [S[0].y, S[1].y, S[2].y] as [number, number, number];
          const zs = [S[0].z, S[1].z, S[2].z] as [number, number, number];
          const box = { x: Math.floor(Math.min(...xs)) - 2, y: Math.floor(Math.min(...ys)) - 2, w: 0, h: 0 };
          box.w = Math.ceil(Math.max(...xs)) + 2 - box.x;
          box.h = Math.ceil(Math.max(...ys)) + 2 - box.y;
          // Depth changes across a pixel (its steepest), and a little for rounding.
          const span = Math.max(1e-6, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)));
          const tol = (2 * (Math.max(...zs) - Math.min(...zs))) / span + (ortho ? 1e-3 : 1e-4 * Math.max(...zs)) + 1e-3;
          const size = target.orig.width;
          const pad = texturePad(size) + 1;
          const us = [face.uv[a][0], face.uv[b][0], face.uv[c][0]].map((u) => u * size);
          const vs = [face.uv[a][1], face.uv[b][1], face.uv[c][1]].map((v) => v * size);
          const tx0 = Math.max(0, Math.floor(Math.min(...us)) - pad);
          const ty0 = Math.max(0, Math.floor(Math.min(...vs)) - pad);
          const texels = { x: tx0, y: ty0, w: Math.min(size, Math.ceil(Math.max(...us)) + pad) - tx0, h: Math.min(size, Math.ceil(Math.max(...vs)) + pad) - ty0 };
          this.seen.push({ target, tri, x: xs, y: ys, z: zs, box, texels, tol, k });
        }
      });
    }
  }

  /** A triangle into the depth of what shows (nearest wins). */
  private depthTriangle(s: { x: number; y: number; z: number }[], w: number, h: number, ortho: boolean): void {
    const [A, B, C] = s;
    const area = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
    if (Math.abs(area) < 1e-12) return;
    const x0 = Math.max(0, Math.floor(Math.min(A.x, B.x, C.x)));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(A.x, B.x, C.x)));
    const y0 = Math.max(0, Math.floor(Math.min(A.y, B.y, C.y)));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(A.y, B.y, C.y)));
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const w0 = ((B.x - px) * (C.y - py) - (B.y - py) * (C.x - px)) / area;
        const w1 = ((C.x - px) * (A.y - py) - (C.y - py) * (A.x - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        // Straight on, depth goes evenly across the view; with perspective, its inverse does.
        const z = ortho ? w0 * A.z + w1 * B.z + w2 * C.z : 1 / (w0 / A.z + w1 / B.z + w2 / C.z);
        const at = y * w + x;
        if (z < this.depth[at]) this.depth[at] = z;
      }
    }
  }

  /** Whether any painted face shows on the view at all (flat: the texture does). */
  get hasTargets(): boolean {
    return this.flat ? this.targets.size > 0 : this.seen.length > 0;
  }

  // ---- strokes --------------------------------------------------------------------------------

  /** Start a stroke at p with a brush (painting colour over, or erasing). */
  begin(p: StrokeSample, brush: ModelBrush, color: RGBA, op: 'over' | 'erase'): void {
    const { w, h } = this.view;
    const buffer = new Surface(w, h);
    const settings = brush.pressure ? brush.settings : { ...brush.settings, dynamics: Object.fromEntries(Object.entries(brush.settings.dynamics).filter(([, d]) => d?.source !== 'pressure')) };
    const shape = dabShapeOf(settings);
    this.buffer = buffer;
    this.op = op;
    this.opacity = brush.opacity;
    this.color = color;
    this.stroke = new BrushStroke({ settings, size: brush.size, color, seed: strokeSeed(p.x, p.y), emit: (d) => paintDabInto(buffer, d, shape) });
    this.project(this.stroke.begin(p));
  }

  /** The stroke on to p. */
  to(p: StrokeSample): void {
    if (this.stroke) this.project(this.stroke.to(p));
  }

  /** The stroke held still (airbrushes keep spraying). */
  hold(): void {
    if (this.stroke) this.project(this.stroke.hold());
  }

  /** Every texel whose place shows inside view rect r takes the stroke as it is there. */
  private project(r: Rect | null): void {
    const buffer = this.buffer;
    if (!r || !buffer) return;
    // A pixel's paint reaches texels up to a pixel away (they're sampled between pixels).
    const R = { x: r.x - 1, y: r.y - 1, w: r.w + 2, h: r.h + 2 };
    if (this.flat) return this.projectFlat(R);
    const { w, ortho } = this.view;
    const px = new Float64Array(4);
    for (const s of this.seen) {
      if (s.box.x > R.x + R.w || s.box.y > R.y + R.h || s.box.x + s.box.w < R.x || s.box.y + s.box.h < R.y) continue;
      const T = s.target;
      const L = T.layout;
      const size = L.size;
      const tri = L.tris[s.tri];
      const f = T.mesh.faces[tri.face];
      const uv = f.uv!;
      const A: [number, number] = [uv[tri.a][0] * size, uv[tri.a][1] * size];
      const B: [number, number] = [uv[tri.b][0] * size, uv[tri.b][1] * size];
      const C: [number, number] = [uv[tri.c][0] * size, uv[tri.c][1] * size];
      const area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      if (Math.abs(area) < 1e-12) continue;
      const area2 = (p: [number, number], q: [number, number], x: number, y: number) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
      const corners = [A, B, C];
      let touched: Rect | null = null;
      T.work.forEachTile(
        s.texels,
        (view, sub) => {
          for (let y = sub.y; y < sub.y + sub.h; y++) {
            const cyy = y + 0.5;
            for (let x = sub.x; x < sub.x + sub.w; x++) {
              const t = y * size + x;
              if (L.owner[t] !== s.tri) continue;
              const cxx = x + 0.5;
              let w0 = area2(B, C, cxx, cyy) / area;
              let w1 = area2(C, A, cxx, cyy) / area;
              let w2 = 1 - w0 - w1;
              if (w0 < 0 || w1 < 0 || w2 < 0) {
                // In the room round the face: as its nearest edge point.
                let best = Infinity;
                for (let k = 0; k < 3; k++) {
                  const p = corners[k];
                  const q = corners[(k + 1) % 3];
                  const ex = q[0] - p[0];
                  const ey = q[1] - p[1];
                  const l2 = ex * ex + ey * ey;
                  const u = l2 > 0 ? Math.max(0, Math.min(1, ((cxx - p[0]) * ex + (cyy - p[1]) * ey) / l2)) : 0;
                  const d = Math.hypot(cxx - (p[0] + u * ex), cyy - (p[1] + u * ey));
                  if (d < best) {
                    best = d;
                    const ws = [0, 0, 0];
                    ws[k] = 1 - u;
                    ws[(k + 1) % 3] = u;
                    [w0, w1, w2] = ws;
                  }
                }
              }
              // Where it is on the view, and how far.
              let X: number;
              let Y: number;
              let Z: number;
              if (ortho) {
                X = w0 * s.x[0] + w1 * s.x[1] + w2 * s.x[2];
                Y = w0 * s.y[0] + w1 * s.y[1] + w2 * s.y[2];
                Z = w0 * s.z[0] + w1 * s.z[1] + w2 * s.z[2];
              } else {
                Z = w0 * s.z[0] + w1 * s.z[1] + w2 * s.z[2];
                X = (w0 * s.z[0] * s.x[0] + w1 * s.z[1] * s.x[1] + w2 * s.z[2] * s.x[2]) / Z;
                Y = (w0 * s.z[0] * s.y[0] + w1 * s.z[1] * s.y[1] + w2 * s.z[2] * s.y[2]) / Z;
              }
              if (X < R.x || Y < R.y || X >= R.x + R.w || Y >= R.y + R.h) continue;
              const ix = Math.floor(X);
              const iy = Math.floor(Y);
              if (ix < 0 || iy < 0 || ix >= this.view.w || iy >= this.view.h || Z > this.depth[iy * w + ix] + s.tol) continue;
              if (this.put(T, view, x, y, X, Y, s.k, px)) touched = grow(touched, x, y);
            }
          }
        },
        true,
      );
      if (touched) {
        T.changed = union(T.changed, touched);
        this.onChange(T.work, touched);
      }
    }
  }

  /** The flat texture: every texel shown inside view rect R takes the stroke as it is there. */
  private projectFlat(R: Rect): void {
    const flat = this.flat!;
    const T = this.targets.get(flat.partId);
    if (!T) return;
    const L = T.layout;
    const size = L.size;
    const only = this.only;
    // The texels under R.
    const a = flat.fromScreen(R.x, R.y);
    const b = flat.fromScreen(R.x + R.w, R.y + R.h);
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x)) - 1);
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y)) - 1);
    const x1 = Math.min(size, Math.ceil(Math.max(a.x, b.x)) + 1);
    const y1 = Math.min(size, Math.ceil(Math.max(a.y, b.y)) + 1);
    if (x1 <= x0 || y1 <= y0) return;
    const px = new Float64Array(4);
    let touched: Rect | null = null;
    T.work.forEachTile(
      { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
      (view, sub) => {
        for (let y = sub.y; y < sub.y + sub.h; y++)
          for (let x = sub.x; x < sub.x + sub.w; x++) {
            // With faces selected, only their texels (and the room round them).
            if (only) {
              const o = L.owner[y * size + x];
              if (o < 0 || !only.faces.has(L.tris[o].face)) continue;
            }
            const p = flat.toScreen(x + 0.5, y + 0.5);
            if (p.x < R.x || p.y < R.y || p.x >= R.x + R.w || p.y >= R.y + R.h) continue;
            if (this.put(T, view, x, y, p.x, p.y, 1, px)) touched = grow(touched, x, y);
          }
      },
      true,
    );
    if (touched) {
      T.changed = union(T.changed, touched);
      this.onChange(T.work, touched);
    }
  }

  /**
   * Texel (x, y) of a texture (written through view) takes the stroke at view point (X, Y), as
   * much as `k` of it: over the texture as it was (or taking it out). False if it took no more
   * than it had already.
   */
  private put(T: Target, view: { data: Uint8ClampedArray; stride: number; ox: number; oy: number }, x: number, y: number, X: number, Y: number, k: number, px: Float64Array): boolean {
    sampleSurface(this.buffer!, X, Y, px);
    const a = px[3] * this.opacity * k;
    const q = Math.round(a * 255);
    const t = y * T.layout.size + x;
    if (q <= T.taken[t]) return false;
    T.taken[t] = q;
    const orig = T.orig;
    const oi = ((y % TILE_SIZE) * TILE_SIZE + (x % TILE_SIZE)) * 4;
    const ot = orig.tiles[((y / TILE_SIZE) | 0) * orig.cols + ((x / TILE_SIZE) | 0)];
    const da = ot ? ot[oi + 3] / 255 : 0;
    const di = ((y - view.oy) * view.stride + (x - view.ox)) * 4;
    const d = view.data;
    if (this.op === 'erase') {
      if (ot) {
        d[di] = ot[oi];
        d[di + 1] = ot[oi + 1];
        d[di + 2] = ot[oi + 2];
      }
      d[di + 3] = Math.round(da * (1 - a) * 255);
      return true;
    }
    // The stroke's colour (its pixels may hold others: smudgy brushes), straight alpha.
    const col = this.color;
    const sr = px[3] > 0 ? px[0] / px[3] : col.r;
    const sg = px[3] > 0 ? px[1] / px[3] : col.g;
    const sb = px[3] > 0 ? px[2] / px[3] : col.b;
    const oa = a + da * (1 - a);
    const kk = oa > 0 ? (da * (1 - a)) / oa : 0;
    const tt = oa > 0 ? a / oa : 0;
    d[di] = sr * tt + (ot ? ot[oi] : 0) * kk;
    d[di + 1] = sg * tt + (ot ? ot[oi + 1] : 0) * kk;
    d[di + 2] = sb * tt + (ot ? ot[oi + 2] : 0) * kk;
    d[di + 3] = Math.round(oa * 255);
    return true;
  }

  /** The face of a part whose place on the texture takes in texel (x, y) (or the room round it), or −1. */
  faceAtTexel(partId: string, x: number, y: number): number {
    const T = this.targets.get(partId);
    if (!T) return -1;
    const s = T.layout.size;
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx < 0 || ty < 0 || tx >= s || ty >= s) return -1;
    const o = T.layout.owner[ty * s + tx];
    return o < 0 ? -1 : T.layout.tris[o].face;
  }

  // ---- fill -----------------------------------------------------------------------------------

  /** Faces of a part painted all over in a colour (and the room round their places). */
  fill(partId: string, faces: ReadonlySet<number>, color: RGBA): void {
    const T = this.targets.get(partId);
    if (!T) return;
    const L = T.layout;
    const size = L.size;
    let box: Rect | null = null;
    for (let i = 0; i < L.tris.length; i++) {
      if (!faces.has(L.tris[i].face)) continue;
      const uv = T.mesh.faces[L.tris[i].face].uv!;
      const tri = L.tris[i];
      const us = [uv[tri.a][0], uv[tri.b][0], uv[tri.c][0]].map((u) => u * size);
      const vs = [uv[tri.a][1], uv[tri.b][1], uv[tri.c][1]].map((v) => v * size);
      const pad = texturePad(size) + 1;
      const x0 = Math.max(0, Math.floor(Math.min(...us)) - pad);
      const y0 = Math.max(0, Math.floor(Math.min(...vs)) - pad);
      const r = { x: x0, y: y0, w: Math.min(size, Math.ceil(Math.max(...us)) + pad) - x0, h: Math.min(size, Math.ceil(Math.max(...vs)) + pad) - y0 };
      T.work.forEachTile(
        r,
        (view, sub) => {
          for (let y = sub.y; y < sub.y + sub.h; y++)
            for (let x = sub.x; x < sub.x + sub.w; x++) {
              if (L.owner[y * size + x] !== i) continue;
              const di = ((y - view.oy) * view.stride + (x - view.ox)) * 4;
              view.data[di] = color.r;
              view.data[di + 1] = color.g;
              view.data[di + 2] = color.b;
              view.data[di + 3] = color.a;
              box = grow(box, x, y);
            }
        },
        true,
      );
    }
    if (box) {
      T.changed = union(T.changed, box);
      this.onChange(T.work, box);
    }
  }

  // ---- the end ----------------------------------------------------------------------------------

  /** The model with what was painted (each part painted keeping its new texture, laid out if it wasn't), or null if nothing changed. */
  finish(): Model | null {
    let any = false;
    const parts = this.working.parts.map((p) => {
      const T = this.targets.get(p.id);
      if (!T) return p;
      if (!T.work.endEdit()) return T.part;
      any = true;
      return { ...T.part, mesh: T.mesh, texture: T.work };
    });
    return any ? { ...this.working, parts } : null;
  }

  /** Give the stroke up: every texture as it was. */
  cancel(): void {
    for (const T of this.targets.values()) T.work.abortEdit();
  }
}

/**
 * The furthest depth round each pixel (3 × 3): a texel by a face's edge lands between pixels, some
 * showing the face next to it (nearer there, if it's steeper), so it's tested against the furthest
 * of them. Only within a pixel of where something stands in front can paint reach behind it.
 */
function spread(d: Float32Array, w: number, h: number): Float32Array {
  const across = new Float32Array(d.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      across[i] = Math.max(d[i], x > 0 ? d[i - 1] : d[i], x + 1 < w ? d[i + 1] : d[i]);
    }
  const out = new Float32Array(d.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      out[i] = Math.max(across[i], y > 0 ? across[i - w] : across[i], y + 1 < h ? across[i + w] : across[i]);
    }
  return out;
}

function grow(r: Rect | null, x: number, y: number): Rect {
  if (!r) return { x, y, w: 1, h: 1 };
  const x0 = Math.min(r.x, x);
  const y0 = Math.min(r.y, y);
  return { x: x0, y: y0, w: Math.max(r.x + r.w, x + 1) - x0, h: Math.max(r.y + r.h, y + 1) - y0 };
}

function union(a: Rect | null, b: Rect): Rect {
  if (!a) return b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
