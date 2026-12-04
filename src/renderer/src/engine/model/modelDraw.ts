import type { RGBA } from '../core/color';
import type { Point, Rect } from '../core/geometry';
import { frameApply, frameChain, type Frame } from '../anim/frames';
import type { Piece } from '../anim/piece';
import { NEAR, rotation, shadeFor, type Light, type Space, type Vec3 } from '../anim/space';
import { triangulateFace, type Mesh } from './mesh';
import { modelBounds, modelSheet, partInstances, type Model, type Part } from './model';
import { TILE_SIZE, type Surface } from '../raster/Surface';

/**
 * A model piece as the camera sees it at one moment: its faces cut into triangles, each corner
 * placed on the canvas (document pixels) with its distance from the camera, each triangle in its
 * face's colour shaded by the light (both sides lit, so an open panel shows from behind too), and
 * its ink outline as thick lines along the edges that show: its outline against what's behind it,
 * open edges, and creases between faces. The GPU and the CPU both draw from this, so they agree.
 */

export interface ScreenModel {
  /** Triangles: x, y (document pixels) and z (distance from the camera) for each corner, 9 numbers a triangle. */
  readonly tris: Float32Array;
  /** Each triangle's colour (straight RGBA, 4 a triangle). */
  readonly colors: Uint8ClampedArray;
  /** Which part (its place in the model's list) each triangle is of, and which of that part's faces. */
  readonly triParts: Uint16Array;
  readonly triFaces: Uint32Array;
  /** Painted triangles: which of `textures` each shows (−1: none), its corners' UVs (6 a triangle) and its light (its colour is already lit). */
  readonly triTex: Int16Array;
  readonly uvs: Float32Array;
  readonly tones: Float32Array;
  /** The painted parts' textures. */
  readonly textures: readonly Surface[];
  /** The ink outline as triangles in the same form, pulled a hair towards the camera so it sits on its faces; null when off. */
  readonly ink: Float32Array | null;
  /** Each ink triangle's colour (straight RGBA, 4 a triangle). */
  readonly inkColors: Uint8ClampedArray;
  /** The canvas box it covers (rounded out, plus a pixel), or null when nothing is in front of the camera. */
  readonly bounds: Rect | null;
  /** Its nearest and furthest corners' distances. */
  readonly near: number;
  readonly far: number;
}

/** Creases sharper than this get ink (when outlines are on). */
const CREASE = (30 * Math.PI) / 180;
/** How far ink is pulled towards the camera, as a share of its distance. */
const INK_PULL = 0.002;
/** Seen straight on (no perspective): how far everything is put in front of the camera, and how far ink is pulled towards it. */
export const ORTHO_DEPTH = 1e5;
const ORTHO_PULL = 2;

/** How a model is seen beyond the camera and the light (the model editor's views). */
export interface ModelViewOptions {
  /** Seen straight on, without perspective: x and y as they are, z only for what's in front. */
  ortho?: boolean;
  /** A part's ink instead of the model's own (the editor's selection), or null for the model's own. */
  inkFor?: (part: Part) => { color: RGBA; width: number } | null;
  /** A face's colour instead of its own (polygon editing's selected faces), or null. */
  faceColor?: (part: Part, face: number) => RGBA | null;
}

const triangles = new WeakMap<Mesh, [number, number, number][][]>();

/** Each face of a mesh as triangles (corner positions in the face), worked out once per mesh. */
const counts = new WeakMap<Mesh, number>();

/** How many triangles a mesh's faces make, worked out once per mesh. */
function triangleCount(m: Mesh): number {
  let n = counts.get(m);
  if (n === undefined) {
    n = trianglesOf(m).reduce((s, t) => s + t.length, 0);
    counts.set(m, n);
  }
  return n;
}

export function trianglesOf(m: Mesh): [number, number, number][][] {
  let t = triangles.get(m);
  if (!t) {
    t = m.faces.map((f) => triangulateFace(m.points, f));
    triangles.set(m, t);
  }
  return t;
}

const origins = new WeakMap<Model, Point>();

/**
 * Where a model's origin is on its piece's sheet (the front view's box, from its top left), so
 * the model sits on the sheet wherever the piece's pivot is moved to.
 */
export function modelOrigin(model: Model): Point {
  let o = origins.get(model);
  if (!o) {
    o = modelSheet(model).pivot;
    origins.set(model, o);
  }
  return o;
}

/** A frame placing a model's own points in 3D, from its piece's frame. */
function modelFrame(model: Model, frame: Readonly<Frame>): Frame {
  const o = modelOrigin(model);
  return frameChain(frame, [1, 0, 0, o.x, 0, 1, 0, o.y, 0, 0, 1, 0]);
}

/**
 * Model piece p at a moment: `frame` places its own pixels in 3D (its pose), `space` is the
 * camera, `light` the picture's light, shading as strongly as the piece's Shade.
 */
export function screenModel(p: Pick<Piece, 'model' | 'shade'>, frame: Readonly<Frame>, space: Space, light: Light | null, posed: Model = p.model!): ScreenModel {
  // Its origin on the sheet is the model's at rest (moving parts don't shift it); what's drawn is `posed` (the model at the frame).
  return screenModelAt(posed, p.shade, modelFrame(p.model!, frame), space, light);
}

/**
 * A model whose own points `base` places in 3D, as `space` sees it (with `light`, shading as
 * strongly as `shade`; without, only where its triangles are, for hit tests).
 */
export function screenModelAt(model: Model, shade: number, base: Readonly<Frame>, space: Space, light: Light | null, opts: ModelViewOptions = {}): ScreenModel {
  const { cx, cy, f, px, py, pz } = space;
  const ortho = opts.ortho === true;
  const near = ortho ? 0 : f * NEAR;
  const eye: Vec3 = [cx + px, cy + py, pz - f];
  // Room for every triangle (those behind the camera are left out, so fewer may be used).
  const instances = partInstances(model);
  let room = 0;
  for (const { part } of instances) room += triangleCount(part.mesh);
  const tris = new Float32Array(room * 9);
  const colors = new Uint8ClampedArray(room * 4);
  const triParts = new Uint16Array(room);
  const triFaces = new Uint32Array(room);
  const triTex = new Int16Array(room);
  const uvs = new Float32Array(room * 6);
  const tones = new Float32Array(room);
  let nt = 0;
  const textures: Surface[] = [];
  const ink: number[] = [];
  const inkColors: number[] = [];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let zMin = Infinity;
  let zMax = -Infinity;
  const take = (x: number, y: number, z: number) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
    zMin = Math.min(zMin, z);
    zMax = Math.max(zMax, z);
  };
  const own = model.look.outline ? { color: model.look.outlineColor, width: model.look.outlineWidth } : null;
  // A mirrored part's copy is its own triangles again, as part of the same part.
  instances.forEach(({ part, index: partIndex, frame }) => {
    // Without a light, only where the triangles are (hit tests): no colours, no ink.
    const inked = light === null ? null : (opts.inkFor?.(part) ?? own);
    const outline = inked !== null;
    const F = frameChain(base, frame);
    const pts = part.mesh.points;
    const np = pts.length;
    // Its points in 3D, and on the canvas: the camera sees x and y shrunk by their distance (not
    // seen behind the near plane); straight on, x and y as they are.
    const wx = new Float64Array(np);
    const wy = new Float64Array(np);
    const wz = new Float64Array(np);
    const sx = new Float64Array(np);
    const sy = new Float64Array(np);
    const sz = new Float64Array(np);
    const shows = new Uint8Array(np);
    for (let i = 0; i < np; i++) {
      const q = pts[i];
      const X = F[0] * q[0] + F[1] * q[1] + F[2] * q[2] + F[3];
      const Y = F[4] * q[0] + F[5] * q[1] + F[6] * q[2] + F[7];
      const Z = F[8] * q[0] + F[9] * q[1] + F[10] * q[2] + F[11];
      wx[i] = X;
      wy[i] = Y;
      wz[i] = Z;
      if (ortho) {
        sx[i] = X;
        sy[i] = Y;
        sz[i] = Z + ORTHO_DEPTH;
        shows[i] = 1;
      } else {
        const z = Z + f - pz;
        if (z > near) {
          sx[i] = cx + (f * (X - cx - px)) / z;
          sy[i] = cy + (f * (Y - cy - py)) / z;
          sz[i] = z;
          shows[i] = 1;
        }
      }
    }
    const screen = (i: number) => (shows[i] ? { x: sx[i], y: sy[i], z: sz[i] } : null);
    const faceTris = trianglesOf(part.mesh);
    // Its paint (a mirrored copy shows the same).
    let tex = -1;
    if (part.texture) {
      tex = textures.indexOf(part.texture);
      if (tex < 0) tex = textures.push(part.texture) - 1;
    }
    // Edges for ink: the faces on each side, their normals and whether they face the camera.
    const edges = new Map<string, { a: number; b: number; n: Vec3[]; facing: boolean[] }>();
    const faces = part.mesh.faces;
    for (let fi = 0; fi < faces.length; fi++) {
      const face = faces[fi];
      const v = face.v;
      const k = v.length;
      // Its normal (Newell's) and middle, in 3D.
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let mx = 0;
      let my = 0;
      let mz = 0;
      for (let j = 0; j < k; j++) {
        const a = v[j];
        const b = v[j + 1 === k ? 0 : j + 1];
        nx += (wy[a] - wy[b]) * (wz[a] + wz[b]);
        ny += (wz[a] - wz[b]) * (wx[a] + wx[b]);
        nz += (wx[a] - wx[b]) * (wy[a] + wy[b]);
        mx += wx[a];
        my += wy[a];
        mz += wz[a];
      }
      const nl = Math.hypot(nx, ny, nz) || 1;
      const n: Vec3 = [nx / nl, ny / nl, nz / nl];
      // Straight on, the camera looks along z from in front.
      const facing = ortho ? n[2] < 0 : n[0] * (eye[0] - mx / k) + n[1] * (eye[1] - my / k) + n[2] * (eye[2] - mz / k) > 0;
      // The side the camera sees, lit as a sheet's front would be.
      const tone = light ? shadeFor(facing ? [-n[0], -n[1], -n[2]] : n, true, light, shade) : 1;
      const col = opts.faceColor?.(part, fi) ?? face.color ?? part.color;
      const uv = tex >= 0 ? face.uv : null;
      for (const [a, b, cc] of faceTris[fi]) {
        const ia = v[a];
        const ib = v[b];
        const ic = v[cc];
        if (!shows[ia] || !shows[ib] || !shows[ic]) continue;
        const o = nt * 9;
        tris[o] = sx[ia];
        tris[o + 1] = sy[ia];
        tris[o + 2] = sz[ia];
        tris[o + 3] = sx[ib];
        tris[o + 4] = sy[ib];
        tris[o + 5] = sz[ib];
        tris[o + 6] = sx[ic];
        tris[o + 7] = sy[ic];
        tris[o + 8] = sz[ic];
        colors[nt * 4] = col.r * tone;
        colors[nt * 4 + 1] = col.g * tone;
        colors[nt * 4 + 2] = col.b * tone;
        colors[nt * 4 + 3] = col.a;
        triParts[nt] = partIndex;
        triFaces[nt] = fi;
        tones[nt] = tone;
        if (uv) {
          const u = nt * 6;
          uvs[u] = uv[a][0];
          uvs[u + 1] = uv[a][1];
          uvs[u + 2] = uv[b][0];
          uvs[u + 3] = uv[b][1];
          uvs[u + 4] = uv[cc][0];
          uvs[u + 5] = uv[cc][1];
        }
        triTex[nt] = uv ? tex : -1;
        for (const i of [ia, ib, ic]) {
          if (sx[i] < x0) x0 = sx[i];
          if (sy[i] < y0) y0 = sy[i];
          if (sx[i] > x1) x1 = sx[i];
          if (sy[i] > y1) y1 = sy[i];
          if (sz[i] < zMin) zMin = sz[i];
          if (sz[i] > zMax) zMax = sz[i];
        }
        nt++;
      }
      if (!outline) continue;
      for (let j = 0; j < k; j++) {
        const a = v[j];
        const b = v[(j + 1) % k];
        const key = a < b ? `${a} ${b}` : `${b} ${a}`;
        const e = edges.get(key) ?? { a, b, n: [], facing: [] };
        e.n.push(n);
        e.facing.push(facing);
        edges.set(key, e);
      }
    }
    if (!inked) return;
    const half = inked.width / 2;
    const ic = inked.color;
    for (const e of edges.values()) {
      const open = e.n.length === 1;
      const silhouette = e.facing.length === 2 && e.facing[0] !== e.facing[1];
      const dot = e.n.length === 2 ? e.n[0][0] * e.n[1][0] + e.n[0][1] * e.n[1][1] + e.n[0][2] * e.n[1][2] : 1;
      const crease = e.n.length === 2 && Math.acos(Math.max(-1, Math.min(1, dot))) > CREASE && e.facing.some(Boolean);
      if (!open && !silhouette && !crease) continue;
      const sa = screen(e.a);
      const sb = screen(e.b);
      if (!sa || !sb) continue;
      const dx = sb.x - sa.x;
      const dy = sb.y - sa.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      // A band along the edge, its ends squared off past the corners so lines meet without gaps.
      const ux = (dx / len) * half;
      const uy = (dy / len) * half;
      const za = ortho ? sa.z - ORTHO_PULL : sa.z * (1 - INK_PULL);
      const zb = ortho ? sb.z - ORTHO_PULL : sb.z * (1 - INK_PULL);
      const q = [
        [sa.x - ux - uy, sa.y - uy + ux, za],
        [sa.x - ux + uy, sa.y - uy - ux, za],
        [sb.x + ux + uy, sb.y + uy - ux, zb],
        [sb.x + ux - uy, sb.y + uy + ux, zb],
      ];
      ink.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
      inkColors.push(ic.r, ic.g, ic.b, ic.a, ic.r, ic.g, ic.b, ic.a);
      for (const c of q) take(c[0], c[1], c[2]);
    }
  });
  const bounds = nt || ink.length ? { x: Math.floor(x0) - 1, y: Math.floor(y0) - 1, w: Math.ceil(x1) + 1 - (Math.floor(x0) - 1), h: Math.ceil(y1) + 1 - (Math.floor(y0) - 1) } : null;
  return {
    tris: tris.subarray(0, nt * 9),
    colors: colors.subarray(0, nt * 4),
    triParts: triParts.subarray(0, nt),
    triFaces: triFaces.subarray(0, nt),
    triTex: triTex.subarray(0, nt),
    uvs: uvs.subarray(0, nt * 6),
    tones: tones.subarray(0, nt),
    textures,
    ink: ink.length ? new Float32Array(ink) : null,
    inkColors: new Uint8ClampedArray(inkColors),
    bounds,
    near: Number.isFinite(zMin) ? zMin : near,
    far: Number.isFinite(zMax) ? zMax : near * 2,
  };
}

const boxes = new WeakMap<object, Vec3[]>();

/**
 * The corners of the box round a model piece's model on the canvas (as a rectangle round them), for
 * what it covers (redrawing, sorting) and its outline when selected; empty when it's all behind the camera.
 */
export function modelCorners(p: Pick<Piece, 'model'>, frame: Readonly<Frame>, space: Space, posed: Model = p.model!): Point[] {
  const model = posed;
  let box = boxes.get(model);
  if (!box) {
    const b = modelBounds(model) ?? { min: [0, 0, 0] as Vec3, max: [0, 0, 0] as Vec3 };
    box = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]] as Vec3);
    boxes.set(model, box);
  }
  const { cx, cy, f, px, py, pz } = space;
  const base = modelFrame(p.model!, frame);
  const pts: Point[] = [];
  for (const c of box) {
    const W = frameApply(base, c[0], c[1], c[2]);
    const z = W[2] + f - pz;
    if (z > f * NEAR) pts.push({ x: cx + (f * (W[0] - cx - px)) / z, y: cy + (f * (W[1] - cy - py)) / z });
  }
  if (!pts.length) return [];
  const xs = pts.map((q) => q.x);
  const ys = pts.map((q) => q.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/** Which way round a triangle's corners go on the canvas (+ or -), 0 when it has no area. */
const orient = (t: Float32Array, i: number) => (t[i + 3] - t[i]) * (t[i + 7] - t[i + 1]) - (t[i + 4] - t[i + 1]) * (t[i + 6] - t[i]);

/** Paint on a texture at a UV, smoothly between texels: premultiplied RGB (0–255) and alpha (0–1) into out. */
export function sampleTexture(t: Surface, u: number, v: number, out: Float64Array): void {
  sampleSurface(t, u * t.width, v * t.height, out);
}

/** A surface's pixels at a point (pixel centres at +0.5), smoothly between them: premultiplied RGB (0–255) and alpha (0–1) into out. */
export function sampleSurface(t: Surface, px: number, py: number, out: Float64Array): void {
  const size = t.width;
  const fx = Math.max(0, Math.min(size - 1, px - 0.5));
  const fy = Math.max(0, Math.min(t.height - 1, py - 0.5));
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  out[0] = out[1] = out[2] = out[3] = 0;
  for (let k = 0; k < 4; k++) {
    const x = Math.min(size - 1, ix + (k & 1));
    const y = Math.min(t.height - 1, iy + (k >> 1));
    const w = (k & 1 ? tx : 1 - tx) * (k >> 1 ? ty : 1 - ty);
    if (w <= 0) continue;
    const tile = t.tiles[((y / TILE_SIZE) | 0) * t.cols + ((x / TILE_SIZE) | 0)];
    if (!tile) continue;
    const i = ((y % TILE_SIZE) * TILE_SIZE + (x % TILE_SIZE)) * 4;
    const a = (tile[i + 3] / 255) * w;
    out[0] += tile[i] * a;
    out[1] += tile[i + 1] * a;
    out[2] += tile[i + 2] * a;
    out[3] += a;
  }
}

/** How painted triangles are drawn: their textures, UVs and light. */
interface Paint {
  triTex: Int16Array;
  uvs: Float32Array;
  tones: Float32Array;
  textures: readonly Surface[];
}

/** Rasterize triangles into out (RGBA) over r, nearest wins by 1/z (perspective-correct depth); painted ones with their paint over their colour. */
function fill(tris: Float32Array, colorAt: (k: number) => ArrayLike<number>, r: Rect, out: Uint8ClampedArray, depth: Float32Array, paint: Paint | null = null): void {
  const px4 = new Float64Array(4);
  for (let i = 0, k = 0; i < tris.length; i += 9, k++) {
    const area = orient(tris, i);
    if (Math.abs(area) < 1e-12) continue;
    const s = area > 0 ? 1 : -1;
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [tris[i], tris[i + 1], tris[i + 2], tris[i + 3], tris[i + 4], tris[i + 5], tris[i + 6], tris[i + 7], tris[i + 8]];
    const xa = Math.max(r.x, Math.floor(Math.min(ax, bx, cx)));
    const xb = Math.min(r.x + r.w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const ya = Math.max(r.y, Math.floor(Math.min(ay, by, cy)));
    const yb = Math.min(r.y + r.h - 1, Math.ceil(Math.max(ay, by, cy)));
    if (xa > xb || ya > yb) continue;
    const c = colorAt(k);
    const [ia, ib, ic] = [1 / az, 1 / bz, 1 / cz];
    const tex = paint && paint.triTex[k] >= 0 ? paint.textures[paint.triTex[k]] : null;
    const uv = tex ? paint!.uvs.subarray(k * 6, k * 6 + 6) : null;
    const tone = tex ? paint!.tones[k] : 1;
    const shaded = new Uint8ClampedArray(4);
    for (let y = ya; y <= yb; y++) {
      const py = y + 0.5;
      for (let x = xa; x <= xb; x++) {
        const px = x + 0.5;
        // Edge functions (scaled by the triangle's area, signed so inside is positive).
        const w0 = s * ((bx - px) * (cy - py) - (by - py) * (cx - px));
        const w1 = s * ((cx - px) * (ay - py) - (cy - py) * (ax - px));
        const w2 = s * ((ax - px) * (by - py) - (ay - py) * (bx - px));
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const sum = w0 + w1 + w2;
        const inv = (w0 * ia + w1 * ib + w2 * ic) / sum;
        const at = (y - r.y) * r.w + (x - r.x);
        if (inv <= depth[at]) continue;
        depth[at] = inv;
        if (!tex || !uv) {
          out.set(c, at * 4);
          continue;
        }
        // Its UV, perspective-correct: each corner's weighed by 1/z.
        const wa = (w0 * ia) / (inv * sum);
        const wb = (w1 * ib) / (inv * sum);
        const wc = 1 - wa - wb;
        sampleTexture(tex, wa * uv[0] + wb * uv[2] + wc * uv[4], wa * uv[1] + wb * uv[3] + wc * uv[5], px4);
        const p = px4[3];
        shaded[0] = c[0] * (1 - p) + px4[0] * tone;
        shaded[1] = c[1] * (1 - p) + px4[1] * tone;
        shaded[2] = c[2] * (1 - p) + px4[2] * tone;
        shaded[3] = c[3];
        out.set(shaded, at * 4);
      }
    }
  }
}

/** The model drawn on the CPU over `area`: an image of what it covers there (straight alpha), or empty. */
export function rasterizeModel(sm: ScreenModel, area: Rect): { x: number; y: number; w: number; h: number; data: Uint8ClampedArray } {
  const b = sm.bounds;
  const x = b ? Math.max(area.x, b.x) : 0;
  const y = b ? Math.max(area.y, b.y) : 0;
  const w = b ? Math.min(area.x + area.w, b.x + b.w) - x : 0;
  const h = b ? Math.min(area.y + area.h, b.y + b.h) - y : 0;
  if (w <= 0 || h <= 0) return { x, y, w: 0, h: 0, data: new Uint8ClampedArray(0) };
  const r = { x, y, w, h };
  const out = new Uint8ClampedArray(w * h * 4);
  const depth = new Float32Array(w * h);
  fill(sm.tris, (k) => sm.colors.subarray(k * 4, k * 4 + 4), r, out, depth, sm.textures.length ? sm : null);
  if (sm.ink) fill(sm.ink, (k) => sm.inkColors.subarray(k * 4, k * 4 + 4), r, out, depth);
  return { x, y, w, h, data: out };
}

/** The part (its place in the model's list) nearest the camera at canvas point p, or -1 where the model doesn't show. */
export function modelPick(sm: ScreenModel, p: Point): number {
  return modelPickFace(sm, p)?.part ?? -1;
}

/** The part and the face of it nearest the camera at canvas point p, or null where the model doesn't show. */
export function modelPickFace(sm: ScreenModel, p: Point): { part: number; face: number } | null {
  const b = sm.bounds;
  if (!b || p.x < b.x || p.y < b.y || p.x > b.x + b.w || p.y > b.y + b.h) return null;
  const t = sm.tris;
  let best = -1;
  let nearest = -Infinity;
  for (let i = 0, k = 0; i < t.length; i += 9, k++) {
    const area = orient(t, i);
    if (Math.abs(area) < 1e-12) continue;
    const s = area > 0 ? 1 : -1;
    const w0 = s * ((t[i + 3] - p.x) * (t[i + 7] - p.y) - (t[i + 4] - p.y) * (t[i + 6] - p.x));
    const w1 = s * ((t[i + 6] - p.x) * (t[i + 1] - p.y) - (t[i + 7] - p.y) * (t[i] - p.x));
    const w2 = s * ((t[i] - p.x) * (t[i + 4] - p.y) - (t[i + 1] - p.y) * (t[i + 3] - p.x));
    if (w0 < 0 || w1 < 0 || w2 < 0) continue;
    // Nearest by 1/z, as the rasterizer.
    const inv = (w0 / t[i + 2] + w1 / t[i + 5] + w2 / t[i + 8]) / (w0 + w1 + w2);
    if (inv > nearest) {
      nearest = inv;
      best = k;
    }
  }
  return best < 0 ? null : { part: sm.triParts[best], face: sm.triFaces[best] };
}

/**
 * How far the nearest of a model's triangles is from the camera across the view (w × h, a cell
 * every `step` pixels; Infinity where none is), for telling which points and edges show.
 */
export function depthMap(sm: ScreenModel, w: number, h: number, step = 2): { step: number; cols: number; rows: number; z: Float32Array } {
  const cols = Math.max(1, Math.ceil(w / step));
  const rows = Math.max(1, Math.ceil(h / step));
  const z = new Float32Array(cols * rows).fill(Infinity);
  const t = sm.tris;
  for (let i = 0; i < t.length; i += 9) {
    const area = orient(t, i);
    if (Math.abs(area) < 1e-12) continue;
    const s = area > 0 ? 1 : -1;
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [t[i], t[i + 1], t[i + 2], t[i + 3], t[i + 4], t[i + 5], t[i + 6], t[i + 7], t[i + 8]];
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) / step));
    const x1 = Math.min(cols - 1, Math.floor(Math.max(ax, bx, cx) / step));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy) / step));
    const y1 = Math.min(rows - 1, Math.floor(Math.max(ay, by, cy) / step));
    const [ia, ib, ic] = [1 / az, 1 / bz, 1 / cz];
    for (let gy = y0; gy <= y1; gy++) {
      const py = (gy + 0.5) * step;
      for (let gx = x0; gx <= x1; gx++) {
        const px = (gx + 0.5) * step;
        const w0 = s * ((bx - px) * (cy - py) - (by - py) * (cx - px));
        const w1 = s * ((cx - px) * (ay - py) - (cy - py) * (ax - px));
        const w2 = s * ((ax - px) * (by - py) - (ay - py) * (bx - px));
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const d = (w0 + w1 + w2) / (w0 * ia + w1 * ib + w2 * ic);
        const at = gy * cols + gx;
        if (d < z[at]) z[at] = d;
      }
    }
  }
  return { step, cols, rows, z };
}

/** Where model points land on a view (`base` placing them, `space` the camera; straight on with `ortho`), as the model's triangles are drawn; null behind the camera. */
export function projectPoints(points: readonly Readonly<Vec3>[], base: Readonly<Frame>, space: Space, ortho: boolean): ({ x: number; y: number; z: number } | null)[] {
  const { cx, cy, f, px, py, pz } = space;
  const near = f * NEAR;
  return points.map((q) => {
    const W = frameApply(base, q[0], q[1], q[2]);
    if (ortho) return { x: W[0], y: W[1], z: W[2] + ORTHO_DEPTH };
    const z = W[2] + f - pz;
    return z > near ? { x: cx + (f * (W[0] - cx - px)) / z, y: cy + (f * (W[1] - cy - py)) / z, z } : null;
  });
}

/** The model shows at canvas point p (one of its triangles covers it). */
export function modelHit(sm: ScreenModel, p: Point): boolean {
  const b = sm.bounds;
  if (!b || p.x < b.x || p.y < b.y || p.x > b.x + b.w || p.y > b.y + b.h) return false;
  const t = sm.tris;
  for (let i = 0; i < t.length; i += 9) {
    const s = orient(t, i) > 0 ? 1 : -1;
    const e = (ax: number, ay: number, bx: number, by: number) => s * ((bx - ax) * (p.y - ay) - (by - ay) * (p.x - ax)) >= 0;
    if (e(t[i], t[i + 1], t[i + 3], t[i + 4]) && e(t[i + 3], t[i + 4], t[i + 6], t[i + 7]) && e(t[i + 6], t[i + 7], t[i], t[i + 1])) return true;
  }
  return false;
}

/**
 * A model on its own as a w × h picture (for previews): tilted and turned (radians) about its
 * middle, sized to fit at any turn, seen by a camera far enough away for a little perspective,
 * lit by `light` as strongly as `shade`. Its ink is as wide as it would be at that size.
 */
export function modelPreview(model: Model, w: number, h: number, tilt: number, turn: number, light: Light, shade: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const b = modelBounds(model);
  if (!b || w < 1 || h < 1) return out;
  const c = [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2);
  const radius = Math.max(1e-6, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2);
  const s = (0.42 * Math.min(w, h)) / radius;
  const { c0, c1, c2 } = rotation(tilt, turn);
  // Scaled and turned about its middle, the middle at the picture's middle.
  const row = (i: number, at: number): [number, number, number, number] => [c0[i] * s, c1[i] * s, c2[i] * s, at - s * (c0[i] * c[0] + c1[i] * c[1] + c2[i] * c[2])];
  const frame = [...row(0, w / 2), ...row(1, h / 2), ...row(2, 0)] as Frame;
  const scaled: Model = { parts: model.parts, look: { ...model.look, outlineWidth: Math.max(0.75, model.look.outlineWidth * s) } };
  const space: Space = { cx: w / 2, cy: h / 2, f: 4 * Math.max(w, h), px: 0, py: 0, pz: 0 };
  const img = rasterizeModel(screenModelAt(scaled, shade, frame, space, light), { x: 0, y: 0, w, h });
  for (let y = 0; y < img.h; y++) out.set(img.data.subarray(y * img.w * 4, (y + 1) * img.w * 4), ((img.y + y) * w + img.x) * 4);
  return out;
}
