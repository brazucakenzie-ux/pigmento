import type { RGBA } from '../core/color';
import type { Vec3 } from '../anim/space';
import { frameApply, type Frame } from '../anim/frames';

/**
 * Meshes: the shape of a model's part, as points in 3D and flat polygon faces between them.
 *
 * Coordinates are a part's own, in picture pixels, with the same axes as pieces in 3D: x to the
 * right, y down, z away from the viewer. A face lists its points in order round it; seen from
 * outside the model they go round anticlockwise as drawn on screen (with y down), which makes
 * its normal (Newell's method, right-handed) point outwards. Faces may have any number of sides
 * (3 or more) and may be concave, but each is flat. Each corner can carry a UV (where it sits on
 * the part's texture, 0 … 1), and each face can have a colour of its own over its part's.
 *
 * Meshes are values: editing makes a new mesh, so an undo step can keep the one before.
 */

export interface Face {
  /** Its points (indices into the mesh's points), in order round it. */
  readonly v: readonly number[];
  /** A UV per corner (same order as v), or null before the part is unwrapped. */
  readonly uv: readonly (readonly [number, number])[] | null;
  /** Its own colour, or null for its part's. */
  readonly color: RGBA | null;
}

export interface Mesh {
  readonly points: readonly Vec3[];
  readonly faces: readonly Face[];
}

export const EMPTY_MESH: Mesh = { points: [], faces: [] };

/** A face made of points, with no UVs or colour of its own. */
export const face = (...v: number[]): Face => ({ v, uv: null, color: null });

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

/** A face's outward normal, length 1 ([0, 0, 0] when it has no area). */
export function faceNormal(points: readonly Vec3[], f: Face): Vec3 {
  // Newell's method: right for any flat polygon, convex or not.
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const n = f.v.length;
  for (let i = 0; i < n; i++) {
    const a = points[f.v[i]];
    const b = points[f.v[(i + 1) % n]];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const len = Math.hypot(nx, ny, nz);
  return len > 1e-12 ? [nx / len, ny / len, nz / len] : [0, 0, 0];
}

/** A face's area. */
export function faceArea(points: readonly Vec3[], f: Face): number {
  let s: Vec3 = [0, 0, 0];
  const p0 = points[f.v[0]];
  for (let i = 1; i < f.v.length - 1; i++) {
    const c = cross(sub(points[f.v[i]], p0), sub(points[f.v[i + 1]], p0));
    s = [s[0] + c[0], s[1] + c[1], s[2] + c[2]];
  }
  return length(s) / 2;
}

/** The middle of a face (the mean of its points). */
export function faceCentre(points: readonly Vec3[], f: Face): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (const i of f.v) for (let k = 0; k < 3; k++) c[k] += points[i][k] / f.v.length;
  return c;
}

/**
 * A face as triangles (corners as positions in f.v), by ear clipping in its own plane, so concave
 * faces (an extruded outline's ends) come out right. Triangles keep the face's winding.
 */
export function triangulateFace(points: readonly Vec3[], f: Face): [number, number, number][] {
  const n = f.v.length;
  if (n < 3) return [];
  if (n === 3) return [[0, 1, 2]];
  const normal = faceNormal(points, f);
  // Flatten onto the plane: two axes across it.
  const ref: Vec3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const ax = cross(normal, ref);
  const axLen = length(ax) || 1;
  const u: Vec3 = [ax[0] / axLen, ax[1] / axLen, ax[2] / axLen];
  const w = cross(normal, u);
  const flat = f.v.map((i) => [dot(points[i], u), dot(points[i], w)] as const);
  // Each turn round the polygon: positive for its winding.
  const area2 = (a: number, b: number, c: number) => (flat[b][0] - flat[a][0]) * (flat[c][1] - flat[a][1]) - (flat[b][1] - flat[a][1]) * (flat[c][0] - flat[a][0]);
  let total = 0;
  for (let i = 0; i < n; i++) total += flat[i][0] * flat[(i + 1) % n][1] - flat[(i + 1) % n][0] * flat[i][1];
  const sign = total >= 0 ? 1 : -1;
  const inside = (p: number, a: number, b: number, c: number) => sign * area2(a, b, p) >= 0 && sign * area2(b, c, p) >= 0 && sign * area2(c, a, p) >= 0;
  const left = [...Array(n).keys()];
  const out: [number, number, number][] = [];
  let guard = 0;
  while (left.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (let k = 0; k < left.length; k++) {
      const a = left[(k + left.length - 1) % left.length];
      const b = left[k];
      const c = left[(k + 1) % left.length];
      if (sign * area2(a, b, c) <= 1e-12) continue; // a reflex (or straight) corner
      if (left.some((p) => p !== a && p !== b && p !== c && inside(p, a, b, c))) continue;
      out.push([a, b, c]);
      left.splice(k, 1);
      clipped = true;
      break;
    }
    // A face too bent or broken to clip cleanly: fan the rest.
    if (!clipped) break;
  }
  for (let k = 1; k < left.length - 1; k++) out.push([left[0], left[k], left[k + 1]]);
  return out;
}

/** How many triangles a mesh draws as. */
export function meshTriangles(m: Mesh): number {
  let n = 0;
  for (const f of m.faces) n += Math.max(0, f.v.length - 2);
  return n;
}

/** The box round a mesh's points, or null when it has none. */
export function meshBounds(m: Mesh): { min: Vec3; max: Vec3 } | null {
  if (!m.points.length) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of m.points) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[k]);
      max[k] = Math.max(max[k], p[k]);
    }
  }
  return { min, max };
}

/** What's wrong with a mesh, in words, or null when nothing is. */
export function meshProblem(m: Mesh): string | null {
  for (const p of m.points) if (!p.every(Number.isFinite)) return 'a point that isn’t a number';
  for (let i = 0; i < m.faces.length; i++) {
    const f = m.faces[i];
    if (f.v.length < 3) return `face ${i} has fewer than 3 points`;
    if (f.v.some((v) => !Number.isInteger(v) || v < 0 || v >= m.points.length)) return `face ${i} names a point the mesh doesn’t have`;
    if (new Set(f.v).size !== f.v.length) return `face ${i} uses a point twice`;
    if (f.uv && f.uv.length !== f.v.length) return `face ${i} has ${f.uv.length} UVs for ${f.v.length} corners`;
  }
  return null;
}

/** A mesh with its points moved by a frame (faces turn round with a mirroring frame, keeping their outsides out). */
export function transformMesh(m: Mesh, A: Readonly<Frame>): Mesh {
  const det = A[0] * (A[5] * A[10] - A[6] * A[9]) - A[1] * (A[4] * A[10] - A[6] * A[8]) + A[2] * (A[4] * A[9] - A[5] * A[8]);
  const points = m.points.map((p) => frameApply(A, p[0], p[1], p[2]));
  const faces = det < 0 ? m.faces.map(flipFace) : m.faces;
  return { points, faces };
}

/** A face facing the other way. */
export function flipFace(f: Face): Face {
  return { v: [...f.v].reverse(), uv: f.uv ? [...f.uv].reverse() : null, color: f.color };
}

/** Two meshes as one. */
export function joinMeshes(a: Mesh, b: Mesh): Mesh {
  const k = a.points.length;
  return { points: [...a.points, ...b.points], faces: [...a.faces, ...b.faces.map((f) => ({ ...f, v: f.v.map((i) => i + k) }))] };
}
