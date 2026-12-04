import type { Vec3 } from '../anim/space';
import { faceNormal, type Face, type Mesh } from './mesh';
import { compact } from './meshOps';

/**
 * Tidying a mesh from another app: points at the same place made one (other apps repeat a point
 * for each face it's on where the faces' UVs or shading differ; here each face corner keeps its own
 * UV), and flat triangles merged back into the polygons they were cut from (other apps hand over
 * only triangles): neighbouring triangles in one plane, with the same colour and their texture
 * laid on without a seam, become one face.
 */

/** Points at exactly the same place made one; faces left with fewer than three corners go. */
export function weldPoints(m: Mesh): Mesh {
  const at = new Map<string, number>();
  const map = m.points.map((p) => {
    const key = `${p[0]},${p[1]},${p[2]}`;
    let i = at.get(key);
    if (i === undefined) {
      i = at.size;
      at.set(key, i);
    }
    return i;
  });
  const points: Vec3[] = [];
  m.points.forEach((p, i) => {
    if (points[map[i]] === undefined) points[map[i]] = [p[0], p[1], p[2]];
  });
  // A face whose corners came together loses the repeats (and its UVs with them).
  const faces = m.faces.map((f) => ({ ...f, v: f.v.map((v) => map[v]) }));
  const keep = faces.map((f) => {
    const v = f.v.filter((x, i) => x !== f.v[(i + f.v.length - 1) % f.v.length]);
    return v.length === f.v.length ? f : { ...f, v, uv: null };
  });
  return compact(points, keep.filter((f) => new Set(f.v).size >= 3)).mesh;
}

/** The faces' polygons can have at most this many corners. */
const MAX_SIDES = 1024;

/**
 * Flat neighbouring triangles merged into polygons: those in one plane, that `sameLook` says
 * look alike (colour and texture), and whose UVs carry on across the edge between them. A group
 * merges only when its outline is one loop (no holes), going round the way its triangles do.
 */
export function mergeFlatTriangles(m: Mesh, sameLook: (a: Face, b: Face) => boolean = (a, b) => sameColor(a, b)): Mesh {
  const tri = m.faces.map((f) => f.v.length === 3);
  if (!tri.some(Boolean)) return m;
  let extent = 0;
  for (const p of m.points) extent = Math.max(extent, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
  const eps = 1e-5 * extent + 1e-9;
  const normals = m.faces.map((f) => faceNormal(m.points, f));
  const byEdge = new Map<string, number>();
  m.faces.forEach((f, i) => {
    if (!tri[i]) return;
    for (let k = 0; k < 3; k++) byEdge.set(`${f.v[k]}>${f.v[(k + 1) % 3]}`, i);
  });
  const root = m.faces.map((_, i) => i);
  const find = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  m.faces.forEach((f, i) => {
    if (!tri[i]) return;
    for (let k = 0; k < 3; k++) {
      const a = f.v[k];
      const b = f.v[(k + 1) % 3];
      const j = byEdge.get(`${b}>${a}`);
      if (j === undefined || j <= i || !tri[j] || find(i) === find(j)) continue;
      const g = m.faces[j];
      if (!sameLook(f, g)) continue;
      // In one plane: facing the same way, the other's far corner on this one's plane.
      const n = normals[i];
      if (dot(n, normals[j]) < 1 - 1e-6) continue;
      const far = g.v.find((v) => v !== a && v !== b)!;
      const p0 = m.points[f.v[0]];
      const q = m.points[far];
      if (Math.abs(dot(n, [q[0] - p0[0], q[1] - p0[1], q[2] - p0[2]])) > eps) continue;
      if (!sameMapping(m, f, g, far)) continue;
      root[find(j)] = find(i);
    }
  });
  // Each group's outline: its triangles' edges whose other way round isn't in the group.
  const groups = new Map<number, number[]>();
  m.faces.forEach((_, i) => {
    if (!tri[i]) return;
    const r = find(i);
    const list = groups.get(r);
    if (list) list.push(i);
    else groups.set(r, [i]);
  });
  const merged = new Map<number, Face>();
  const gone = new Set<number>();
  for (const [first, members] of groups) {
    if (members.length < 2) continue;
    const inGroup = new Set(members);
    const next = new Map<number, number>();
    const uvAt = new Map<number, readonly [number, number]>();
    let edges = 0;
    let bad = false;
    for (const i of members) {
      const f = m.faces[i];
      f.v.forEach((v, k) => {
        if (f.uv) uvAt.set(v, f.uv[k]);
      });
      for (let k = 0; k < 3; k++) {
        const a = f.v[k];
        const b = f.v[(k + 1) % 3];
        const other = byEdge.get(`${b}>${a}`);
        if (other !== undefined && inGroup.has(other)) continue;
        // A corner the outline passes twice (two loops touching): left as triangles.
        if (next.has(a)) bad = true;
        next.set(a, b);
        edges++;
      }
    }
    if (bad || edges > MAX_SIDES) continue;
    const start = next.keys().next().value as number;
    const loop = [start];
    for (let v = next.get(start)!; v !== start && loop.length <= edges; v = next.get(v)!) {
      if (v === undefined) break;
      loop.push(v);
    }
    // More than one loop (a hole): left as triangles.
    if (loop.length !== edges) continue;
    const f0 = m.faces[first];
    merged.set(Math.min(...members), { v: loop, uv: f0.uv ? loop.map((v) => uvAt.get(v)!) : null, color: f0.color });
    for (const i of members) gone.add(i);
  }
  if (!merged.size) return m;
  const faces: Face[] = [];
  m.faces.forEach((f, i) => {
    const g = merged.get(i);
    if (g) faces.push(g);
    else if (!gone.has(i)) faces.push(f);
  });
  return { points: m.points, faces };
}

function sameColor(a: Face, b: Face): boolean {
  const x = a.color;
  const y = b.color;
  return x === null || y === null ? x === y : x.r === y.r && x.g === y.g && x.b === y.b && x.a === y.a;
}

/** Whether g's UVs carry on from f's across their shared edge (f's mapping puts g's far corner where g has it), or neither has any. */
function sameMapping(m: Mesh, f: Face, g: Face, far: number): boolean {
  if (!f.uv || !g.uv) return !f.uv && !g.uv;
  const uvOf = (h: Face, v: number) => h.uv![h.v.indexOf(v)];
  // The shared corners have the same UVs on both.
  for (const v of f.v) {
    const k = g.v.indexOf(v);
    if (k < 0) continue;
    const a = uvOf(f, v);
    const b = g.uv[k];
    if (Math.abs(a[0] - b[0]) > 1e-5 || Math.abs(a[1] - b[1]) > 1e-5) return false;
  }
  // f's corners as a basis: the far corner's place in it gives its UV.
  const [i0, i1, i2] = f.v;
  const P = (i: number) => m.points[i];
  const e1 = sub(P(i1), P(i0));
  const e2 = sub(P(i2), P(i0));
  const q = sub(P(far), P(i0));
  const d = (x: Vec3, y: Vec3) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const g11 = d(e1, e1);
  const g12 = d(e1, e2);
  const g22 = d(e2, e2);
  const det = g11 * g22 - g12 * g12;
  if (Math.abs(det) < 1e-18) return false;
  const s = (d(q, e1) * g22 - d(q, e2) * g12) / det;
  const t = (d(q, e2) * g11 - d(q, e1) * g12) / det;
  const [u0, u1, u2] = [uvOf(f, i0), uvOf(f, i1), uvOf(f, i2)];
  const want = [u0[0] + s * (u1[0] - u0[0]) + t * (u2[0] - u0[0]), u0[1] + s * (u1[1] - u0[1]) + t * (u2[1] - u0[1])];
  const got = uvOf(g, far);
  return Math.abs(want[0] - got[0]) < 1e-4 && Math.abs(want[1] - got[1]) < 1e-4;
}

function sub(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
