import type { Vec3 } from '../anim/space';
import { Surface } from '../raster/Surface';
import { faceArea, faceNormal, triangulateFace, type Face, type Mesh } from './mesh';

/**
 * Unwrapping: laying a part's faces out flat on its texture, so paint has somewhere to live.
 *
 * Faces are gathered into charts: from the biggest face left, its neighbours join while they face
 * within 60° of it, and the chart is projected straight onto the plane facing its average way
 * (upright stays upright, and nothing is mirrored as seen from outside). Charts are packed into
 * the square in shelves, all at the same scale (texels per pixel of the part), as big as fits,
 * with room round each for paint to run over a face's edge.
 *
 * A UV is a corner's place on the texture, 0 … 1 across and down from its top-left corner.
 *
 * After an edit, faces keep their UVs where they can: the edits leave them on faces they don't
 * touch (or only move), faces cut from a face (knife, loop cut, inset, triangulate) take theirs
 * from it, and a mesh rebuilt with the same faces (new sizes) takes the old UVs as they were.
 * Only the faces left without are laid out, in the room the others leave; when there isn't
 * room, the whole part is laid out again and its paint moved across with its faces.
 */

/** The sizes a part's texture can be, square, in texels. */
export const TEXTURE_SIZES = [256, 512, 1024, 2048, 4096] as const;
export const DEFAULT_TEXTURE_SIZE = 512;

/** The room kept round each chart, in texels (paint runs into it past a face's edge). */
export const texturePad = (size: number): number => Math.max(2, Math.round(size / 128));

/** Faces facing within this of a chart's first face join it. */
const CHART_COS = Math.cos((60 * Math.PI) / 180);

type V2 = [number, number];
type UV = readonly [number, number];

const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Readonly<Vec3>): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const edgeKey = (a: number, b: number) => (a < b ? `${a} ${b}` : `${b} ${a}`);

/** A chart's flat axes for faces facing `n`: across (u) and down (v), u × v = −n, so nothing is mirrored seen from outside. */
export function chartAxes(n: Readonly<Vec3>): { u: Vec3; v: Vec3 } {
  // Upright faces: across is level and down is down. Faces up or down: across is x.
  const u = Math.abs(n[1]) < 0.9 ? unit(cross(n, [0, 1, 0])) : unit([1 - n[0] * n[0], -n[0] * n[1], -n[0] * n[2]]);
  return { u, v: cross(u, n) };
}

/** Faces gathered and laid flat: the faces, their axes and the box their corners make on them. */
export interface Chart {
  faces: number[];
  u: Vec3;
  v: Vec3;
  min: V2;
  max: V2;
}

/** The given faces of a mesh, gathered into charts by the way they face. */
export function chartsOf(m: Mesh, which: readonly number[]): Chart[] {
  const normals = m.faces.map((f) => faceNormal(m.points, f));
  const areas = m.faces.map((f) => faceArea(m.points, f));
  const wanted = new Set(which);
  const byEdge = new Map<string, number[]>();
  for (const i of which) {
    const v = m.faces[i].v;
    for (let k = 0; k < v.length; k++) {
      const key = edgeKey(v[k], v[(k + 1) % v.length]);
      const list = byEdge.get(key);
      if (list) list.push(i);
      else byEdge.set(key, [i]);
    }
  }
  const taken = new Set<number>();
  const charts: Chart[] = [];
  for (const seed of [...which].sort((a, b) => areas[b] - areas[a] || a - b)) {
    if (taken.has(seed)) continue;
    const n0 = normals[seed];
    const faces = [seed];
    taken.add(seed);
    for (let q = 0; q < faces.length; q++) {
      const v = m.faces[faces[q]].v;
      for (let k = 0; k < v.length; k++) {
        for (const g of byEdge.get(edgeKey(v[k], v[(k + 1) % v.length])) ?? []) {
          if (taken.has(g) || !wanted.has(g) || dot(normals[g], n0) < CHART_COS) continue;
          taken.add(g);
          faces.push(g);
        }
      }
    }
    let n: Vec3 = [0, 0, 0];
    for (const f of faces) for (let k = 0; k < 3; k++) n[k] += normals[f][k] * areas[f];
    n = unit(n);
    if (!n[0] && !n[1] && !n[2]) n = n0[0] || n0[1] || n0[2] ? n0 : [0, 0, -1];
    const { u, v } = chartAxes(n);
    const min: V2 = [Infinity, Infinity];
    const max: V2 = [-Infinity, -Infinity];
    for (const f of faces)
      for (const i of m.faces[f].v) {
        const p = m.points[i];
        const a = dot(p, u);
        const b = dot(p, v);
        min[0] = Math.min(min[0], a);
        min[1] = Math.min(min[1], b);
        max[0] = Math.max(max[0], a);
        max[1] = Math.max(max[1], b);
      }
    charts.push({ faces, u, v, min, max });
  }
  return charts;
}

/** Where each box goes (its top-left texel) when packed in shelves at `s` texels a unit, or null when they don't fit. */
function shelves(boxes: readonly V2[], s: number, size: number, pad: number): V2[] | null {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[b][1] - boxes[a][1] || a - b);
  const at: V2[] = new Array<V2>(boxes.length);
  let x = 0;
  let y = 0;
  let row = 0;
  for (const i of order) {
    const w = Math.ceil(boxes[i][0] * s) + 2 * pad;
    const h = Math.ceil(boxes[i][1] * s) + 2 * pad;
    if (w > size) return null;
    if (x + w > size) {
      y += row;
      x = 0;
      row = 0;
    }
    if (y + h > size) return null;
    at[i] = [x + pad, y + pad];
    x += w;
    row = Math.max(row, h);
  }
  return at;
}

/** The faces' UVs from charts placed at `at` (top-left texels) and `s` texels a unit. */
function placeCharts(m: Mesh, charts: readonly Chart[], at: readonly V2[], s: number, size: number): Face[] {
  const faces = [...m.faces];
  charts.forEach((c, k) => {
    for (const f of c.faces) {
      const face = m.faces[f];
      faces[f] = { ...face, uv: face.v.map((i) => [(at[k][0] + (dot(m.points[i], c.u) - c.min[0]) * s) / size, (at[k][1] + (dot(m.points[i], c.v) - c.min[1]) * s) / size] as const) };
    }
  });
  return faces;
}

/** Every face of a mesh laid out afresh on a texture `size` texels square. */
export function unwrapMesh(m: Mesh, size: number): Mesh {
  if (!m.faces.length) return m;
  const charts = chartsOf(m, m.faces.map((_, i) => i));
  const boxes = charts.map((c): V2 => [c.max[0] - c.min[0], c.max[1] - c.min[1]]);
  const biggest = Math.max(1e-9, ...boxes.flat());
  // As big as fits: the room round charts first as wanted, then less for parts with very many.
  for (const pad of [texturePad(size), 1, 0]) {
    let lo = 0;
    let hi = size / biggest;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (shelves(boxes, mid, size, pad)) lo = mid;
      else hi = mid;
    }
    const at = shelves(boxes, lo, size, pad);
    if (at && (lo > 0 || pad === 0)) return { points: m.points, faces: placeCharts(m, charts, at, lo, size) };
  }
  return m;
}

/** Twice a UV triangle's signed area (in the units given). */
const area2 = (a: UV, b: UV, c: UV) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Texels per unit of the part on its texture: how big its laid-out faces are, on average. */
export function texelDensity(m: Mesh, size: number): number {
  let uv = 0;
  let real = 0;
  for (const f of m.faces) {
    if (!f.uv) continue;
    const a = faceArea(m.points, f);
    if (a < 1e-12) continue;
    let t = 0;
    for (let k = 1; k < f.uv.length - 1; k++) t += area2(f.uv[0], f.uv[k], f.uv[k + 1]) / 2;
    uv += Math.abs(t) * size * size;
    real += a;
  }
  return real > 0 ? Math.sqrt(uv / real) : 0;
}

/**
 * The faces without UVs (`missing`) laid out in the room the others leave, at their scale (or
 * smaller, down to a quarter, if that's what fits): the mesh, and the boxes (texels) they took.
 */
function fitInto(m: Mesh, size: number, missing: readonly number[]): { mesh: Mesh; boxes: { x: number; y: number; w: number; h: number }[] } | null {
  const pad = texturePad(size);
  const density = texelDensity(m, size);
  if (!(density > 0)) return null;
  // Taken room, in cells of a few texels.
  const cell = Math.max(1, Math.round(size / 128));
  const n = Math.ceil(size / cell);
  const taken = new Uint8Array(n * n);
  const mark = (x0: number, y0: number, x1: number, y1: number) => {
    const cx0 = Math.max(0, Math.floor(x0 / cell));
    const cy0 = Math.max(0, Math.floor(y0 / cell));
    const cx1 = Math.min(n - 1, Math.floor((x1 - 1e-9) / cell));
    const cy1 = Math.min(n - 1, Math.floor((y1 - 1e-9) / cell));
    for (let y = cy0; y <= cy1; y++) taken.fill(1, y * n + cx0, y * n + cx1 + 1);
  };
  for (const f of m.faces) {
    if (!f.uv) continue;
    const us = f.uv.map((p) => p[0] * size);
    const vs = f.uv.map((p) => p[1] * size);
    mark(Math.min(...us) - pad, Math.min(...vs) - pad, Math.max(...us) + pad, Math.max(...vs) + pad);
  }
  const charts = chartsOf(m, missing);
  const order = charts.map((_, i) => i).sort((a, b) => {
    const area = (c: Chart) => (c.max[0] - c.min[0]) * (c.max[1] - c.min[1]);
    return area(charts[b]) - area(charts[a]) || a - b;
  });
  for (const scale of [1, 0.7, 0.5, 0.35, 0.25]) {
    const s = density * scale;
    const grid = taken.slice();
    const at: V2[] = new Array<V2>(charts.length);
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    let fits = true;
    for (const k of order) {
      const c = charts[k];
      const w = Math.ceil((c.max[0] - c.min[0]) * s) + 2 * pad;
      const h = Math.ceil((c.max[1] - c.min[1]) * s) + 2 * pad;
      const wc = Math.ceil(w / cell);
      const hc = Math.ceil(h / cell);
      const spot = freeSpot(grid, n, wc, hc);
      if (!spot) {
        fits = false;
        break;
      }
      for (let y = spot[1]; y < spot[1] + hc; y++) grid.fill(1, y * n + spot[0], y * n + spot[0] + wc);
      at[k] = [spot[0] * cell + pad, spot[1] * cell + pad];
      boxes.push({ x: spot[0] * cell, y: spot[1] * cell, w: Math.min(wc * cell, size - spot[0] * cell), h: Math.min(hc * cell, size - spot[1] * cell) });
    }
    if (fits) return { mesh: { points: m.points, faces: placeCharts(m, charts, at, s, size) }, boxes };
  }
  return null;
}

/** The first free w × h block of cells (top to bottom, left to right), or null. */
function freeSpot(grid: Uint8Array, n: number, w: number, h: number): V2 | null {
  if (w > n || h > n) return null;
  // Taken cells summed over every rectangle from the top-left, to test a block at once.
  const sum = new Int32Array((n + 1) * (n + 1));
  for (let y = 0; y < n; y++) {
    let row = 0;
    for (let x = 0; x < n; x++) {
      row += grid[y * n + x];
      sum[(y + 1) * (n + 1) + x + 1] = sum[y * (n + 1) + x + 1] + row;
    }
  }
  const S = (x: number, y: number) => sum[y * (n + 1) + x];
  for (let y = 0; y + h <= n; y++) for (let x = 0; x + w <= n; x++) if (S(x + w, y + h) - S(x, y + h) - S(x + w, y) + S(x, y) === 0) return [x, y];
  return null;
}

/** How a face's plane maps onto its UVs (exact for faces laid out here, which are flat projections). */
interface FaceMap {
  face: number;
  n: Vec3;
  d: number;
  /** Two axes across the face, and its corners on them. */
  ax: Vec3;
  ay: Vec3;
  flat: V2[];
  min: Vec3;
  max: Vec3;
  /** UV = uv0 + a·du + b·dv where (a, b) solves p − p0 = a·e1 + b·e2. */
  p0: Vec3;
  e1: Vec3;
  e2: Vec3;
  uv0: UV;
  du: V2;
  dv: V2;
}

function faceMap(m: Mesh, i: number): FaceMap | null {
  const f = m.faces[i];
  if (!f.uv) return null;
  const n = faceNormal(m.points, f);
  if (!n[0] && !n[1] && !n[2]) return null;
  // The two corners making the biggest triangle with the first, for a steady map.
  const p0 = m.points[f.v[0]];
  let best = 0;
  let bj = 1;
  let bk = 2;
  for (let j = 1; j < f.v.length; j++)
    for (let k = j + 1; k < f.v.length; k++) {
      const a = Math.abs(dot(cross(sub(m.points[f.v[j]], p0), sub(m.points[f.v[k]], p0)), n));
      if (a > best) [best, bj, bk] = [a, j, k];
    }
  if (best < 1e-12) return null;
  const { u: ax, v: ay } = chartAxes(n);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const v of f.v) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k], m.points[v][k]);
    max[k] = Math.max(max[k], m.points[v][k]);
  }
  const uv0 = f.uv[0];
  return {
    face: i,
    n,
    d: dot(n, p0),
    ax,
    ay,
    flat: f.v.map((v) => [dot(m.points[v], ax), dot(m.points[v], ay)]),
    min,
    max,
    p0,
    e1: sub(m.points[f.v[bj]], p0),
    e2: sub(m.points[f.v[bk]], p0),
    uv0,
    du: [f.uv[bj][0] - uv0[0], f.uv[bj][1] - uv0[1]],
    dv: [f.uv[bk][0] - uv0[0], f.uv[bk][1] - uv0[1]],
  };
}

function sub(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

/** A point of a face's plane on its UVs. */
function mapPoint(F: FaceMap, p: Readonly<Vec3>): [number, number] {
  const q = sub(p, F.p0);
  const g11 = dot(F.e1, F.e1);
  const g12 = dot(F.e1, F.e2);
  const g22 = dot(F.e2, F.e2);
  const r1 = dot(q, F.e1);
  const r2 = dot(q, F.e2);
  const det = g11 * g22 - g12 * g12;
  const a = (r1 * g22 - r2 * g12) / det;
  const b = (r2 * g11 - r1 * g12) / det;
  return [F.uv0[0] + a * F.du[0] + b * F.dv[0], F.uv0[1] + a * F.du[1] + b * F.dv[1]];
}

/** Whether a flat point is inside a flat polygon or within eps of its edge. */
function insidePolygon(poly: readonly V2[], x: number, y: number, eps: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    // On the edge (within eps) counts.
    const ex = xi - xj;
    const ey = yi - yj;
    const l2 = ex * ex + ey * ey;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - xj) * ex + (y - yj) * ey) / l2)) : 0;
    if (Math.hypot(x - (xj + t * ex), y - (yj + t * ey)) <= eps) return true;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** UVs for faces without, from the face of `before` (with UVs) each lies inside of, flat in its plane (a face cut from it). */
export function deriveUvs(before: Mesh, m: Mesh): Mesh {
  const missing = m.faces.flatMap((f, i) => (f.uv ? [] : [i]));
  if (!missing.length) return m;
  const maps = before.faces.map((_, i) => faceMap(before, i)).filter((F): F is FaceMap => F !== null);
  if (!maps.length || missing.length * maps.length > 5e6) return m;
  let extent = 0;
  for (const p of before.points) extent = Math.max(extent, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
  const eps = 1e-6 * extent + 1e-9;
  const faces = [...m.faces];
  for (const i of missing) {
    const f = m.faces[i];
    const corners = f.v.map((v) => m.points[v]);
    const from = maps.find((F) =>
      corners.every((p) => p[0] >= F.min[0] - eps && p[0] <= F.max[0] + eps && p[1] >= F.min[1] - eps && p[1] <= F.max[1] + eps && p[2] >= F.min[2] - eps && p[2] <= F.max[2] + eps && Math.abs(dot(F.n, p) - F.d) <= eps && insidePolygon(F.flat, dot(p, F.ax), dot(p, F.ay), eps)),
    );
    if (from) faces[i] = { ...f, uv: corners.map((p) => mapPoint(from, p)) };
  }
  return { points: m.points, faces };
}

/** Whether two meshes have the same faces round the same points (sizes may differ). */
function sameFaces(a: Mesh, b: Mesh): boolean {
  return a.points.length === b.points.length && a.faces.length === b.faces.length && a.faces.every((f, i) => f.v.length === b.faces[i].v.length && f.v.every((v, k) => v === b.faces[i].v[k]));
}

/**
 * The texels of a UV triangle (in texels) and the room round it, `pad` texels out: each texel's
 * weights on the triangle's corners (of the triangle's nearest point, for those outside it).
 */
export function triangleTexels(
  a: UV,
  b: UV,
  c: UV,
  size: number,
  pad: number,
  fn: (x: number, y: number, w0: number, w1: number, w2: number, inside: boolean, distance: number) => void,
): void {
  const d = area2(a, b, c);
  if (Math.abs(d) < 1e-12) return;
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) - pad));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]) - pad));
  const x1 = Math.min(size - 1, Math.ceil(Math.max(a[0], b[0], c[0]) + pad));
  const y1 = Math.min(size - 1, Math.ceil(Math.max(a[1], b[1], c[1]) + pad));
  const pts = [a, b, c];
  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      const w0 = area2(b, c, [px, py]) / d;
      const w1 = area2(c, a, [px, py]) / d;
      const w2 = 1 - w0 - w1;
      if (w0 >= -1e-9 && w1 >= -1e-9 && w2 >= -1e-9) {
        fn(x, y, w0, w1, w2, true, 0);
        continue;
      }
      if (pad <= 0) continue;
      // Outside: the nearest point of its edges, if it's near enough.
      let best = Infinity;
      let bw: [number, number, number] = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const p = pts[k];
        const q = pts[(k + 1) % 3];
        const ex = q[0] - p[0];
        const ey = q[1] - p[1];
        const l2 = ex * ex + ey * ey;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - p[0]) * ex + (py - p[1]) * ey) / l2)) : 0;
        const dist = Math.hypot(px - (p[0] + t * ex), py - (p[1] + t * ey));
        if (dist < best) {
          best = dist;
          bw = [0, 0, 0];
          bw[k] = 1 - t;
          bw[(k + 1) % 3] = t;
        }
      }
      if (best <= pad) fn(x, y, bw[0], bw[1], bw[2], false, best);
    }
  }
}

/** A texture's colour at a texel place (texel centres at +0.5), smoothly between texels (straight alpha out). */
function sampler(src: Uint8ClampedArray, size: number): (x: number, y: number, out: Float64Array) => void {
  return (x, y, out) => {
    const fx = Math.max(0, Math.min(size - 1, x - 0.5));
    const fy = Math.max(0, Math.min(size - 1, y - 0.5));
    const ix = Math.min(size - 2, Math.floor(fx));
    const iy = Math.min(size - 2, Math.floor(fy));
    const tx = size > 1 ? fx - ix : 0;
    const ty = size > 1 ? fy - iy : 0;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let k = 0; k < 4; k++) {
      const sx = Math.max(0, ix + (k & 1));
      const sy = Math.max(0, iy + (k >> 1));
      const w = (k & 1 ? tx : 1 - tx) * (k >> 1 ? ty : 1 - ty);
      const i = (sy * size + sx) * 4;
      const al = src[i + 3] * w;
      r += src[i] * al;
      g += src[i + 1] * al;
      b += src[i + 2] * al;
      a += al;
    }
    out[0] = a > 0 ? r / a : 0;
    out[1] = a > 0 ? g / a : 0;
    out[2] = a > 0 ? b / a : 0;
    out[3] = a;
  };
}

/** Paint moved with its faces: from where `from`'s UVs had it on `texture` to where `to`'s (the same faces) put it. */
export function movePaint(from: Mesh, to: Mesh, texture: Surface, size: number): Surface {
  const old = texture.width;
  const sample = sampler(texture.toRGBA(), old);
  const out = new Uint8ClampedArray(size * size * 4);
  // 2: a face's own texel; 1: room round a face, taken by the nearest face (how near, in near).
  const got = new Uint8Array(size * size);
  const near = new Float32Array(size * size).fill(Infinity);
  const pad = texturePad(size);
  const c = new Float64Array(4);
  to.faces.forEach((f, i) => {
    const src = from.faces[i]?.uv;
    if (!f.uv || !src || src.length !== f.uv.length) return;
    for (const [i0, i1, i2] of triangulateFace(to.points, f)) {
      const A: UV = [f.uv[i0][0] * size, f.uv[i0][1] * size];
      const B: UV = [f.uv[i1][0] * size, f.uv[i1][1] * size];
      const C: UV = [f.uv[i2][0] * size, f.uv[i2][1] * size];
      triangleTexels(A, B, C, size, pad, (x, y, w0, w1, w2, inside, d) => {
        const t = y * size + x;
        if (got[t] === 2 || (!inside && d >= near[t])) return;
        got[t] = inside ? 2 : 1;
        near[t] = d;
        sample((w0 * src[i0][0] + w1 * src[i1][0] + w2 * src[i2][0]) * old, (w0 * src[i0][1] + w1 * src[i1][1] + w2 * src[i2][1]) * old, c);
        out.set([c[0], c[1], c[2], c[3]], t * 4);
      });
    }
  });
  return Surface.fromRGBA(size, size, out);
}

/** A texture at another size, its paint scaled to fit (averaged going down, smoothed going up). */
export function resizeTexture(texture: Surface, size: number): Surface {
  const old = texture.width;
  if (size === old) return texture;
  const src = texture.toRGBA();
  const out = new Uint8ClampedArray(size * size * 4);
  if (size < old) {
    const k = old / size;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (let sy = Math.floor(y * k); sy < Math.floor((y + 1) * k); sy++)
          for (let sx = Math.floor(x * k); sx < Math.floor((x + 1) * k); sx++) {
            const i = (sy * old + sx) * 4;
            r += src[i] * src[i + 3];
            g += src[i + 1] * src[i + 3];
            b += src[i + 2] * src[i + 3];
            a += src[i + 3];
          }
        const o = (y * size + x) * 4;
        if (a > 0) out.set([r / a, g / a, b / a, a / (Math.floor((y + 1) * k) - Math.floor(y * k)) / (Math.floor((x + 1) * k) - Math.floor(x * k))], o);
      }
  } else {
    const sample = sampler(src, old);
    const c = new Float64Array(4);
    const k = old / size;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        sample((x + 0.5) * k, (y + 0.5) * k, c);
        out.set([c[0], c[1], c[2], c[3]], (y * size + x) * 4);
      }
  }
  return Surface.fromRGBA(size, size, out);
}

/** A mesh and the paint over it. */
export interface Painted {
  readonly mesh: Mesh;
  readonly texture?: Surface;
}

/**
 * Every face given a place on the texture: as it is when all have one; everything laid out
 * afresh (no paint kept) when none has; otherwise the faces without fitted into the room left
 * (clearing any old paint there), or, failing that, the whole part laid out again with its paint
 * moved across.
 */
export function layOut(mesh: Mesh, texture: Surface): Required<Painted> {
  const size = texture.width;
  const missing = mesh.faces.flatMap((f, i) => (f.uv ? [] : [i]));
  if (!missing.length) return { mesh, texture };
  if (missing.length === mesh.faces.length) return { mesh: unwrapMesh(mesh, size), texture: texture.bytes ? new Surface(size, size) : texture };
  const fit = fitInto(mesh, size, missing);
  if (fit) {
    const t = texture.snapshot();
    t.beginEdit();
    for (const r of fit.boxes) t.clearRect(r);
    t.endEdit();
    return { mesh: fit.mesh, texture: t };
  }
  const again = unwrapMesh({ points: mesh.points, faces: mesh.faces.map((f) => ({ ...f, uv: null })) }, size);
  return { mesh: again, texture: movePaint(mesh, again, texture, size) };
}

/**
 * A part's mesh after an edit, with its UVs and paint carried over from the mesh it had: kept on
 * faces that stayed (or were cut from one that did), the rest fitted in. A part never painted
 * keeps whatever UVs its mesh came with.
 */
export function carryPaint(before: Painted, mesh: Mesh): Painted {
  if (!before.texture) return { mesh };
  let m = mesh;
  if (sameFaces(before.mesh, m) && m.faces.some((f) => !f.uv)) m = { points: m.points, faces: m.faces.map((f, i) => (f.uv ? f : { ...f, uv: before.mesh.faces[i].uv })) };
  m = deriveUvs(before.mesh, m);
  return layOut(m, before.texture);
}

/** A part ready to paint: every face laid out, and its texture (an empty one, `size` square, if it had none). */
export function paintable(p: Painted, size = DEFAULT_TEXTURE_SIZE): Required<Painted> {
  return layOut(p.mesh, p.texture ?? new Surface(size, size));
}
