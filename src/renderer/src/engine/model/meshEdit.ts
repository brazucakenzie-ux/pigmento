import type { Vec3 } from '../anim/space';
import { frameApply, type Frame } from '../anim/frames';
import type { Mesh } from './mesh';

/**
 * A mesh's points, edges and faces as polygon editing sees them: its edges (each once, with the
 * faces beside it), selections of one kind turned into another, edge and face loops, and each
 * point's twin across the middle (x = 0 of the part's own space) for mirrored editing. Pure, and
 * worked out once per mesh (meshes are values: an edit makes a new one).
 */

export type ElementMode = 'points' | 'edges' | 'faces';

export interface MeshEdge {
  /** Its two points, the lower index first. */
  a: number;
  b: number;
  /** The faces it borders (one: an open edge). */
  faces: number[];
}

interface Topology {
  edges: MeshEdge[];
  byKey: Map<string, number>;
  /** Each point's edges. */
  pointEdges: number[][];
  /** Each face's edges, in its order round the face. */
  faceEdges: number[][];
}

const topologies = new WeakMap<Mesh, Topology>();

const key = (a: number, b: number) => (a < b ? `${a} ${b}` : `${b} ${a}`);

function topology(m: Mesh): Topology {
  let t = topologies.get(m);
  if (t) return t;
  const edges: MeshEdge[] = [];
  const byKey = new Map<string, number>();
  const pointEdges: number[][] = m.points.map(() => []);
  const faceEdges: number[][] = [];
  m.faces.forEach((f, fi) => {
    const list: number[] = [];
    for (let i = 0; i < f.v.length; i++) {
      const a = f.v[i];
      const b = f.v[(i + 1) % f.v.length];
      const k = key(a, b);
      let e = byKey.get(k);
      if (e === undefined) {
        e = edges.length;
        edges.push({ a: Math.min(a, b), b: Math.max(a, b), faces: [] });
        byKey.set(k, e);
        pointEdges[a]?.push(e);
        pointEdges[b]?.push(e);
      }
      edges[e].faces.push(fi);
      list.push(e);
    }
    faceEdges.push(list);
  });
  t = { edges, byKey, pointEdges, faceEdges };
  topologies.set(m, t);
  return t;
}

/** Every edge of a mesh, each once (its index in this list is how a selection names it). */
export function meshEdges(m: Mesh): readonly MeshEdge[] {
  return topology(m).edges;
}

/** The edge between two points, or -1. */
export function edgeBetween(m: Mesh, a: number, b: number): number {
  return topology(m).byKey.get(key(a, b)) ?? -1;
}

/** A face's edges, in order round it. */
export function faceEdgesOf(m: Mesh, f: number): readonly number[] {
  return topology(m).faceEdges[f] ?? [];
}

/** The points a selection of one kind uses. */
export function selectionPoints(m: Mesh, mode: ElementMode, ids: readonly number[]): number[] {
  if (mode === 'points') return [...ids];
  const out = new Set<number>();
  if (mode === 'edges') {
    const edges = meshEdges(m);
    for (const e of ids) if (edges[e]) out.add(edges[e].a).add(edges[e].b);
  } else for (const f of ids) for (const v of m.faces[f]?.v ?? []) out.add(v);
  return [...out].sort((x, y) => x - y);
}

/** A selection of one kind as another: points to the edges and faces they wholly make up, and edges or faces to their points or wholly made-up faces. */
export function convertSelection(m: Mesh, from: ElementMode, ids: readonly number[], to: ElementMode): number[] {
  if (from === to) return [...ids];
  const pts = new Set(selectionPoints(m, from, ids));
  if (to === 'points') return [...pts].sort((x, y) => x - y);
  if (to === 'edges') {
    // From faces: their edges; from points: the edges with both ends picked.
    if (from === 'faces') {
      const out = new Set<number>();
      for (const f of ids) for (const e of faceEdgesOf(m, f)) out.add(e);
      return [...out].sort((x, y) => x - y);
    }
    return meshEdges(m).flatMap((e, i) => (pts.has(e.a) && pts.has(e.b) ? [i] : []));
  }
  // To faces: those whose edges (from edges) or points (from points) are all picked.
  if (from === 'edges') {
    const picked = new Set(ids);
    return m.faces.flatMap((_, f) => (faceEdgesOf(m, f).every((e) => picked.has(e)) ? [f] : []));
  }
  return m.faces.flatMap((f, i) => (f.v.every((v) => pts.has(v)) ? [i] : []));
}

/** The other edge across a quad from edge e (or -1 when the face isn't four-sided). */
function oppositeEdge(m: Mesh, face: number, e: number): number {
  const list = faceEdgesOf(m, face);
  if (list.length !== 4) return -1;
  const i = list.indexOf(e);
  return i < 0 ? -1 : list[(i + 2) % 4];
}

/**
 * The edge loop through edge e: on from each end through points where four edges meet (going
 * straight across, the edge that shares no face with the one it came by), until it ends or comes
 * round to where it started.
 */
export function edgeLoop(m: Mesh, e: number): number[] {
  const t = topology(m);
  if (!t.edges[e]) return [];
  const out = new Set<number>([e]);
  const walk = (from: number, at: number) => {
    let edge = from;
    let point = at;
    for (let guard = 0; guard < t.edges.length; guard++) {
      const around = t.pointEdges[point];
      if (around.length !== 4) return;
      const beside = new Set(t.edges[edge].faces);
      const next = around.find((x) => x !== edge && !t.edges[x].faces.some((f) => beside.has(f)));
      if (next === undefined || out.has(next)) return;
      out.add(next);
      edge = next;
      point = t.edges[next].a === point ? t.edges[next].b : t.edges[next].a;
    }
  };
  walk(e, t.edges[e].b);
  walk(e, t.edges[e].a);
  return [...out].sort((x, y) => x - y);
}

/**
 * The ring of faces across edge e: from each face beside it, over the edge opposite, through
 * four-sided faces, until a face isn't one or the ring closes.
 */
export function faceLoop(m: Mesh, e: number): number[] {
  const t = topology(m);
  if (!t.edges[e]) return [];
  const out = new Set<number>();
  for (const start of t.edges[e].faces) {
    let face = start;
    let edge = e;
    for (let guard = 0; guard < m.faces.length; guard++) {
      if (out.has(face)) break;
      if (faceEdgesOf(m, face).length !== 4) {
        out.add(face);
        break;
      }
      out.add(face);
      const across = oppositeEdge(m, face, edge);
      const next = t.edges[across]?.faces.find((f) => f !== face);
      if (next === undefined) break;
      face = next;
      edge = across;
    }
  }
  return [...out].sort((x, y) => x - y);
}

/** Each point's twin across x = 0 (itself on the middle), or -1 when it has none. */
export function twinPoints(m: Mesh): Int32Array {
  let size = 0;
  for (const p of m.points) size = Math.max(size, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
  const tol = Math.max(1e-6, size * 1e-5);
  const cell = tol * 4;
  const grid = new Map<string, number[]>();
  const at = (p: Readonly<Vec3>) => `${Math.round(p[0] / cell)} ${Math.round(p[1] / cell)} ${Math.round(p[2] / cell)}`;
  m.points.forEach((p, i) => {
    const k = at(p);
    grid.set(k, [...(grid.get(k) ?? []), i]);
  });
  const out = new Int32Array(m.points.length).fill(-1);
  m.points.forEach((p, i) => {
    const want: Vec3 = [-p[0], p[1], p[2]];
    const [cx, cy, cz] = [Math.round(want[0] / cell), Math.round(want[1] / cell), Math.round(want[2] / cell)];
    let best = -1;
    let near = tol;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of grid.get(`${cx + dx} ${cy + dy} ${cz + dz}`) ?? []) {
            const q = m.points[j];
            const d = Math.hypot(q[0] - want[0], q[1] - want[1], q[2] - want[2]);
            if (d <= near) {
              near = d;
              best = j;
            }
          }
    out[i] = best;
  });
  return out;
}

/** A selection with each element's twin across the middle added (those that have one). */
export function withTwins(m: Mesh, mode: ElementMode, ids: readonly number[]): number[] {
  const twin = twinPoints(m);
  const out = new Set(ids);
  if (mode === 'points') {
    for (const i of ids) if (twin[i] >= 0) out.add(twin[i]);
  } else if (mode === 'edges') {
    const edges = meshEdges(m);
    for (const e of ids) {
      const ed = edges[e];
      if (!ed || twin[ed.a] < 0 || twin[ed.b] < 0) continue;
      const t = edgeBetween(m, twin[ed.a], twin[ed.b]);
      if (t >= 0) out.add(t);
    }
  } else {
    // A face's twin: the face made of its points' twins.
    const byPoints = new Map(m.faces.map((f, i) => [[...f.v].sort((x, y) => x - y).join(' '), i]));
    for (const f of ids) {
      const face = m.faces[f];
      if (!face || face.v.some((v) => twin[v] < 0)) continue;
      const t = byPoints.get(face.v.map((v) => twin[v]).sort((x, y) => x - y).join(' '));
      if (t !== undefined) out.add(t);
    }
  }
  return [...out].sort((x, y) => x - y);
}

/**
 * Points moved by T (in the mesh's own space). With `mirror`, a point's twin across the middle
 * follows it mirrored (the one on the right leading when both are chosen), and a point on the
 * middle stays on it.
 */
export function movePoints(m: Mesh, ids: readonly number[], T: Readonly<Frame>, mirror = false): Mesh {
  const pts = m.points.map((p) => [p[0], p[1], p[2]] as Vec3);
  const chosen = new Set(ids);
  const twin = mirror ? twinPoints(m) : null;
  for (const i of chosen) {
    const t = twin ? twin[i] : -1;
    if (t >= 0 && t !== i && chosen.has(t) && m.points[i][0] < 0) continue;
    const q = frameApply(T, m.points[i][0], m.points[i][1], m.points[i][2]);
    if (t === i) pts[i] = [0, q[1], q[2]];
    else {
      pts[i] = q;
      if (t >= 0) pts[t] = [-q[0], q[1], q[2]];
    }
  }
  return { points: pts, faces: m.faces };
}

/** The middle of some points of a mesh, or null for none. */
export function pointsMiddle(m: Mesh, ids: readonly number[]): Vec3 | null {
  if (!ids.length) return null;
  const s: Vec3 = [0, 0, 0];
  for (const i of ids) for (let k = 0; k < 3; k++) s[k] += m.points[i][k] / ids.length;
  return s;
}
