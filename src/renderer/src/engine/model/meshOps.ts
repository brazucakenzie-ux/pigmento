import type { Vec3 } from '../anim/space';
import type { RGBA } from '../core/color';
import { faceCentre, faceNormal, flipFace, triangulateFace, type Face, type Mesh } from './mesh';
import { edgeBetween, meshEdges, selectionPoints, type ElementMode } from './meshEdit';

/**
 * Polygon editing's operations, as pure functions on meshes: each gives a new mesh and what to
 * select in it afterwards, or null when there's nothing it can do with the selection given.
 * Faces stay wound anticlockwise as seen from outside, new faces take the colour of the face they
 * grew from, and points no face uses any more are dropped.
 */

export interface OpResult {
  mesh: Mesh;
  mode: ElementMode;
  ids: number[];
}

type P = [number, number, number];
const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): P => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Readonly<Vec3>, b: Readonly<Vec3>): P => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Readonly<Vec3>, k: number): P => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): P => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Readonly<Vec3>) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Readonly<Vec3>): P => {
  const l = len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const key = (a: number, b: number) => (a < b ? `${a} ${b}` : `${b} ${a}`);
const like = (f: Face, v: readonly number[]): Face => ({ v: [...v], uv: null, color: f.color });

/** Without points no face uses, and without faces left with fewer than three distinct corners; each face's new index (−1 if it went). */
export function compact(points: readonly Vec3[], faces: readonly Face[]): { mesh: Mesh; faceMap: number[]; pointMap: Int32Array } {
  const kept: Face[] = [];
  const faceMap: number[] = [];
  for (const f of faces) {
    // Corners repeating the one before (round the face) go.
    const v = f.v.filter((x, i) => x !== f.v[(i + f.v.length - 1) % f.v.length]);
    if (new Set(v).size < 3) {
      faceMap.push(-1);
      continue;
    }
    faceMap.push(kept.length);
    kept.push(v.length === f.v.length ? f : { ...f, v, uv: null });
  }
  const pointMap = new Int32Array(points.length).fill(-1);
  const out: Vec3[] = [];
  for (const f of kept) for (const v of f.v) if (pointMap[v] < 0) {
    pointMap[v] = out.length;
    out.push([points[v][0], points[v][1], points[v][2]]);
  }
  return { mesh: { points: out, faces: kept.map((f) => ({ ...f, v: f.v.map((v) => pointMap[v]) })) }, faceMap, pointMap };
}

/** The faces a selection makes (faces as they are; edges and points: the faces wholly picked). */
function facesOf(m: Mesh, mode: ElementMode, ids: readonly number[]): number[] {
  if (mode === 'faces') return [...ids];
  const pts = new Set(selectionPoints(m, mode, ids));
  return m.faces.flatMap((f, i) => (f.v.every((v) => pts.has(v)) ? [i] : []));
}

/** The edges a selection makes (faces: the edges round their region; points: edges with both ends picked). */
function edgesOf(m: Mesh, mode: ElementMode, ids: readonly number[]): number[] {
  const edges = meshEdges(m);
  if (mode === 'edges') return [...ids];
  if (mode === 'faces') {
    const chosen = new Set(ids);
    return edges.flatMap((e, i) => (e.faces.filter((f) => chosen.has(f)).length === 1 ? [i] : []));
  }
  const pts = new Set(ids);
  return edges.flatMap((e, i) => (pts.has(e.a) && pts.has(e.b) ? [i] : []));
}

/** Faces that share an edge, grouped. */
function regions(m: Mesh, faces: readonly number[]): number[][] {
  const chosen = new Set(faces);
  const seen = new Set<number>();
  const out: number[][] = [];
  const edges = meshEdges(m);
  const byFace = new Map<number, number[]>();
  edges.forEach((e) => {
    const both = e.faces.filter((f) => chosen.has(f));
    if (both.length === 2) {
      byFace.set(both[0], [...(byFace.get(both[0]) ?? []), both[1]]);
      byFace.set(both[1], [...(byFace.get(both[1]) ?? []), both[0]]);
    }
  });
  for (const f of faces) {
    if (seen.has(f)) continue;
    const group: number[] = [];
    const stack = [f];
    seen.add(f);
    while (stack.length) {
      const g = stack.pop()!;
      group.push(g);
      for (const n of byFace.get(g) ?? []) if (!seen.has(n)) {
        seen.add(n);
        stack.push(n);
      }
    }
    out.push(group);
  }
  return out;
}

// ---- extrude, inset and bevel ------------------------------------------------------------------

/**
 * The selected faces pulled out by \`distance\` (each connected group along its own average
 * normal), with walls round each group's edge. The pulled-out faces stay selected.
 */
export function extrudeFaces(m: Mesh, mode: ElementMode, ids: readonly number[], distance: number): OpResult | null {
  const chosen = facesOf(m, mode, ids);
  if (!chosen.length) return null;
  const points: Vec3[] = m.points.map((p) => [p[0], p[1], p[2]]);
  const faces: Face[] = [...m.faces];
  const walls: Face[] = [];
  const edges = meshEdges(m);
  const inR = new Set(chosen);
  for (const group of regions(m, chosen)) {
    // The group's normal: its faces' normals weighted by their size.
    let n: P = [0, 0, 0];
    for (const f of group) {
      const fn = faceNormal(m.points, m.faces[f]);
      const area = faceAreaOf(m.points, m.faces[f]);
      n = add(n, mul(fn, area));
    }
    const off = mul(unit(n), distance);
    const moved = new Map<number, number>();
    const to = (v: number) => {
      let i = moved.get(v);
      if (i === undefined) {
        i = points.length;
        points.push(add(m.points[v], off));
        moved.set(v, i);
      }
      return i;
    };
    for (const f of group) {
      const face = m.faces[f];
      // The face itself goes out with its place on the texture (and its paint).
      faces[f] = { ...face, v: face.v.map(to) };
      // Walls along the group's edge: from the edge where it was to where it's gone.
      for (let k = 0; k < face.v.length; k++) {
        const a = face.v[k];
        const b = face.v[(k + 1) % face.v.length];
        const e = edges[edgeBetween(m, a, b)];
        const beyond = e ? e.faces.filter((x) => !inR.has(x)).length > 0 || e.faces.length === 1 : true;
        if (beyond) walls.push(like(face, [a, b, to(b), to(a)]));
      }
    }
  }
  const { mesh, faceMap } = compact(points, [...faces, ...walls]);
  return { mesh, mode: 'faces', ids: chosen.map((f) => faceMap[f]).filter((f) => f >= 0) };
}

function faceAreaOf(points: readonly Vec3[], f: Face): number {
  let s: P = [0, 0, 0];
  for (let i = 0; i < f.v.length; i++) s = add(s, cross(points[f.v[i]], points[f.v[(i + 1) % f.v.length]]));
  return len(s) / 2;
}

/** Each selected face made smaller by \`amount\` inside itself, a ring of faces round it; the smaller ones stay selected. */
export function insetFaces(m: Mesh, mode: ElementMode, ids: readonly number[], amount: number): OpResult | null {
  const chosen = facesOf(m, mode, ids);
  if (!chosen.length || amount <= 0) return null;
  const points: Vec3[] = m.points.map((p) => [p[0], p[1], p[2]]);
  const faces: Face[] = [...m.faces];
  const rings: Face[] = [];
  for (const f of chosen) {
    const face = m.faces[f];
    const pts = face.v.map((v) => m.points[v]);
    const c = faceCentre(m.points, face);
    const n = faceNormal(m.points, face);
    const k = pts.length;
    // No further than a little under the way to the middle.
    let reach = Infinity;
    for (let i = 0; i < k; i++) reach = Math.min(reach, lineDistance(c, pts[i], pts[(i + 1) % k]));
    const d = Math.min(amount, reach * 0.9);
    const inward = (i: number): P => {
      const a = pts[i];
      const b = pts[(i + 1) % k];
      let w = unit(cross(n, sub(b, a)));
      if (dot(w, sub(c, a)) < 0) w = mul(w, -1);
      return w;
    };
    const inner = pts.map((p, i) => {
      const w1 = inward((i - 1 + k) % k);
      const w2 = inward(i);
      const mid = unit(add(w1, w2));
      const s = Math.min(3, 1 / Math.max(1e-6, dot(mid, w1)));
      points.push(add(p, mul(mid, d * s)));
      return points.length - 1;
    });
    faces[f] = like(face, inner);
    for (let i = 0; i < k; i++) rings.push(like(face, [face.v[i], face.v[(i + 1) % k], inner[(i + 1) % k], inner[i]]));
  }
  const { mesh, faceMap } = compact(points, [...faces, ...rings]);
  return { mesh, mode: 'faces', ids: chosen.map((f) => faceMap[f]).filter((f) => f >= 0) };
}

function lineDistance(p: Readonly<Vec3>, a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  const ab = sub(b, a);
  const l = len(ab);
  return l > 1e-12 ? len(cross(ab, sub(p, a))) / l : len(sub(p, a));
}

/**
 * The selected edges (faces: the edges round them; points: edges with both ends picked) cut back
 * by \`amount\`: each a narrow face between its two faces, the corners where they meet filled. The
 * new faces are selected.
 */
export function bevelEdges(m: Mesh, mode: ElementMode, ids: readonly number[], amount: number): OpResult | null {
  const edges = meshEdges(m);
  const chosen = edgesOf(m, mode, ids).filter((e) => edges[e]?.faces.length === 2);
  if (!chosen.length || amount <= 0) return null;
  const B = new Set(chosen.map((e) => key(edges[e].a, edges[e].b)));
  const isB = (a: number, b: number) => B.has(key(a, b));
  // No further than a little under half the shortest edge at a bevelled edge's ends.
  const ends = new Set(chosen.flatMap((e) => [edges[e].a, edges[e].b]));
  let shortest = Infinity;
  for (const e of edges) if (ends.has(e.a) || ends.has(e.b)) shortest = Math.min(shortest, len(sub(m.points[e.a], m.points[e.b])));
  const d = Math.min(amount, shortest * 0.45);
  const points: Vec3[] = m.points.map((p) => [p[0], p[1], p[2]]);
  // A point moved from v towards x (along an edge that isn't bevelled), one for each.
  const slides = new Map<string, number>();
  const slide = (v: number, x: number) => {
    const k = `${v}>${x}`;
    let i = slides.get(k);
    if (i === undefined) {
      i = points.length;
      points.push(add(m.points[v], mul(unit(sub(m.points[x], m.points[v])), d)));
      slides.set(k, i);
    }
    return i;
  };
  // Each face's corners, moved off the bevelled edges.
  const corners = m.faces.map((f) =>
    f.v.map((v, i) => {
      const prev = f.v[(i - 1 + f.v.length) % f.v.length];
      const next = f.v[(i + 1) % f.v.length];
      const bin = isB(prev, v);
      const bout = isB(v, next);
      if (!bin && !bout) return v;
      if (bin && !bout) return slide(v, next);
      if (!bin && bout) return slide(v, prev);
      // Between two bevelled edges: inside the face, as far from each as the cut.
      const u1 = unit(sub(m.points[prev], m.points[v]));
      const u2 = unit(sub(m.points[next], m.points[v]));
      const s = Math.max(0.1, len(cross(u1, u2)));
      points.push(add(m.points[v], mul(add(u1, u2), d / s)));
      return points.length - 1;
    }),
  );
  // The faces again: their corners, and the points slid onto their edges by their neighbours.
  const faces: Face[] = m.faces.map((f, fi) => {
    const out: number[] = [];
    for (let i = 0; i < f.v.length; i++) {
      const v = f.v[i];
      const next = f.v[(i + 1) % f.v.length];
      const c = corners[fi][i];
      const cn = corners[fi][(i + 1) % f.v.length];
      out.push(c);
      if (isB(v, next)) continue;
      const near = slides.get(`${v}>${next}`);
      const far = slides.get(`${next}>${v}`);
      if (near !== undefined && near !== c) out.push(near);
      if (far !== undefined && far !== cn) out.push(far);
    }
    return like(f, out);
  });
  // A corner point kept by only one face (three faces round it): that face goes round it on the slid points.
  const keeping = new Map<number, number[]>();
  faces.forEach((f, fi) => f.v.forEach((v) => v < m.points.length && ends.has(v) && keeping.set(v, [...(keeping.get(v) ?? []), fi])));
  for (const [v, fs] of keeping) {
    if (fs.length !== 1) continue;
    const f = faces[fs[0]];
    faces[fs[0]] = { ...f, v: f.v.filter((x) => x !== v) };
  }
  // The narrow faces along the bevelled edges.
  const chamfers: Face[] = [];
  for (const e of chosen) {
    const ed = edges[e];
    const [f1, f2] = ed.faces;
    const at = (fi: number, v: number) => corners[fi][m.faces[fi].v.indexOf(v)];
    // f1 goes a → b or b → a; the narrow face runs the other way along each side.
    const o1 = m.faces[f1].v;
    const aFirst = o1[(o1.indexOf(ed.a) + 1) % o1.length] === ed.b;
    const [s, t] = aFirst ? [ed.a, ed.b] : [ed.b, ed.a];
    const v = [at(f1, t), at(f1, s), at(f2, s), at(f2, t)].filter((x, i, arr) => x !== arr[(i + arr.length - 1) % arr.length]);
    if (new Set(v).size >= 3) chamfers.push(like(m.faces[f1], v));
  }
  const all = [...faces, ...chamfers];
  // Holes left where bevelled edges meet: closed with a face round each.
  const wasOpen = new Set(edges.filter((e) => e.faces.length === 1).map((e) => key(e.a, e.b)));
  const filled = fillOpen(all, (a, b) => !(a < m.points.length && b < m.points.length && wasOpen.has(key(a, b))));
  const { mesh, faceMap } = compact(points, [...all, ...filled]);
  const first = faces.length;
  return { mesh, mode: 'faces', ids: chamfers.map((_, i) => faceMap[first + i]).filter((f) => f >= 0) };
}

/** Faces closing each loop of open edges (edges only one face uses) that \`mayFill\` lets through. */
function fillOpen(faces: readonly Face[], mayFill: (a: number, b: number) => boolean): Face[] {
  const used = new Set<string>();
  for (const f of faces) for (let i = 0; i < f.v.length; i++) used.add(`${f.v[i]}>${f.v[(i + 1) % f.v.length]}`);
  // An open edge a → b is closed by a face going b → a.
  const next = new Map<number, number>();
  for (const f of faces)
    for (let i = 0; i < f.v.length; i++) {
      const a = f.v[i];
      const b = f.v[(i + 1) % f.v.length];
      if (!used.has(`${b}>${a}`) && mayFill(a, b)) next.set(b, a);
    }
  const out: Face[] = [];
  const done = new Set<number>();
  for (const start of next.keys()) {
    if (done.has(start)) continue;
    const loop: number[] = [];
    let at: number | undefined = start;
    while (at !== undefined && !done.has(at)) {
      done.add(at);
      loop.push(at);
      at = next.get(at);
    }
    if (at === start && loop.length >= 3) out.push({ v: loop, uv: null, color: null });
  }
  return out;
}

// ---- loop cut and knife -----------------------------------------------------------------------

/**
 * Cuts across the ring of four-sided faces through edge \`e\`: \`cuts\` new edge loops evenly
 * between its sides (one at \`position\` 0 … 1 along them when there's one). The new loops' edges
 * are selected.
 */
export function loopCut(m: Mesh, e: number, cuts: number, position = 0.5): OpResult | null {
  const edges = meshEdges(m);
  if (!edges[e]) return null;
  const n = Math.max(1, Math.min(16, Math.round(cuts)));
  // The ring: each quad crossed, entered by one side and left by the opposite one, each side given a direction (from → to) that lines up across the ring.
  const rails = new Map<string, [number, number]>();
  const quads: { f: number; enter: [number, number]; leave: [number, number] }[] = [];
  const crossed = new Set<number>();
  const walk = (face: number, from: [number, number]) => {
    let f: number | undefined = face;
    let enter = from;
    while (f !== undefined && !crossed.has(f)) {
      const v = m.faces[f].v;
      if (v.length !== 4) return;
      crossed.add(f);
      const ia = v.indexOf(enter[0]);
      // The opposite side's corners: the one beside enter[0] (not enter[1]) lines up with it.
      const forward = v[(ia + 1) % 4] === enter[1];
      const besideA = forward ? v[(ia + 3) % 4] : v[(ia + 1) % 4];
      const besideB = v[(ia + 2) % 4];
      const leave: [number, number] = [besideA, besideB];
      rails.set(key(enter[0], enter[1]), enter);
      rails.set(key(leave[0], leave[1]), leave);
      quads.push({ f, enter, leave });
      const across: MeshEdgeLike = edges[edgeBetween(m, leave[0], leave[1])];
      f = across?.faces.find((x) => x !== f);
      enter = leave;
    }
  };
  const ed = edges[e];
  const start: [number, number] = [ed.a, ed.b];
  if (ed.faces[0] !== undefined) walk(ed.faces[0], start);
  if (ed.faces[1] !== undefined) walk(ed.faces[1], start);
  if (!quads.length) return null;
  const points: Vec3[] = m.points.map((p) => [p[0], p[1], p[2]]);
  // Each side's new points, in its direction.
  const along = new Map<string, number[]>();
  const fractions = n === 1 ? [Math.max(0.02, Math.min(0.98, position))] : Array.from({ length: n }, (_, k) => (k + 1) / (n + 1));
  for (const [k, [a, b]] of rails) {
    along.set(
      k,
      fractions.map((t) => {
        points.push(add(m.points[a], mul(sub(m.points[b], m.points[a]), t)));
        return points.length - 1;
      }),
    );
  }
  const onRail = (a: number, b: number): number[] => {
    const r = rails.get(key(a, b));
    if (!r) return [];
    const list = along.get(key(a, b))!;
    return r[0] === a ? list : [...list].reverse();
  };
  const faces: Face[] = [];
  const split = new Set(quads.map((q) => q.f));
  m.faces.forEach((f, fi) => {
    if (split.has(fi)) return;
    // Faces beside the ring's ends get the new points on their edge.
    const out: number[] = [];
    for (let i = 0; i < f.v.length; i++) {
      out.push(f.v[i]);
      out.push(...onRail(f.v[i], f.v[(i + 1) % f.v.length]));
    }
    faces.push(out.length === f.v.length ? f : like(f, out));
  });
  for (const q of quads) {
    const f = m.faces[q.f];
    const E = [q.enter[0], ...onRail(q.enter[0], q.enter[1]), q.enter[1]];
    const X = [q.leave[0], ...onRail(q.leave[0], q.leave[1]), q.leave[1]];
    // The quad goes enter[0] → enter[1] or the other way round.
    const v = f.v;
    const forward = v[(v.indexOf(q.enter[0]) + 1) % 4] === q.enter[1];
    for (let k = 0; k + 1 < E.length; k++) faces.push(like(f, forward ? [E[k], E[k + 1], X[k + 1], X[k]] : [E[k + 1], E[k], X[k], X[k + 1]]));
  }
  const { mesh, pointMap } = compact(points, faces);
  // The new loops' edges: between each side's new points and the next side's.
  const ids = new Set<number>();
  for (const q of quads) {
    const a = onRail(q.enter[0], q.enter[1]);
    const b = onRail(q.leave[0], q.leave[1]);
    a.forEach((p, i) => {
      const x = edgeBetween(mesh, pointMap[p], pointMap[b[i]]);
      if (x >= 0) ids.add(x);
    });
  }
  return { mesh, mode: 'edges', ids: [...ids].sort((x, y) => x - y) };
}

type MeshEdgeLike = { faces: number[] } | undefined;

/**
 * A face cut in two: between two selected points of it, or between the middles of two selected
 * edges of it (those middles put on the faces beside them too). The cut's edge is selected.
 */
export function knife(m: Mesh, mode: ElementMode, ids: readonly number[]): OpResult | null {
  if (ids.length !== 2 || mode === 'faces') return null;
  const points: Vec3[] = m.points.map((p) => [p[0], p[1], p[2]]);
  let faces: Face[] = [...m.faces];
  let a: number;
  let b: number;
  if (mode === 'points') [a, b] = ids;
  else {
    // Each edge's middle, on every face beside it.
    const edges = meshEdges(m);
    const mids = ids.map((e) => {
      const ed = edges[e];
      points.push(mul(add(m.points[ed.a], m.points[ed.b]), 0.5));
      return { ed, p: points.length - 1 };
    });
    faces = faces.map((f) => {
      const out: number[] = [];
      for (let i = 0; i < f.v.length; i++) {
        const x = f.v[i];
        const y = f.v[(i + 1) % f.v.length];
        out.push(x);
        for (const { ed, p } of mids) if (key(x, y) === key(ed.a, ed.b)) out.push(p);
      }
      return out.length === f.v.length ? f : like(f, out);
    });
    [a, b] = [mids[0].p, mids[1].p];
  }
  const fi = faces.findIndex((f) => f.v.includes(a) && f.v.includes(b));
  if (fi < 0) return null;
  const v = faces[fi].v;
  const i = v.indexOf(a);
  const j = v.indexOf(b);
  // Next to each other already: no cut to make.
  if ((i + 1) % v.length === j || (j + 1) % v.length === i) return null;
  const [lo, hi] = i < j ? [i, j] : [j, i];
  const one = v.slice(lo, hi + 1);
  const two = [...v.slice(hi), ...v.slice(0, lo + 1)];
  faces = [...faces.slice(0, fi), like(faces[fi], one), ...faces.slice(fi + 1), like(faces[fi], two)];
  const { mesh, pointMap } = compact(points, faces);
  const cut = edgeBetween(mesh, pointMap[a], pointMap[b]);
  return { mesh, mode: 'edges', ids: cut >= 0 ? [cut] : [] };
}

// ---- merge, split, fill and delete ----------------------------------------------------------

/**
 * The selected points merged: all into one at their middle, or (\`nearby\`) each with those within
 * \`distance\` of it. Faces left with fewer than three corners go. The merged points are selected.
 */
export function mergePoints(m: Mesh, mode: ElementMode, ids: readonly number[], how: 'middle' | 'nearby', distance = 1): OpResult | null {
  const pts = selectionPoints(m, mode, ids);
  if (pts.length < 2) return null;
  const points: Vec3[] = m.points.map((p) => [p[0], p[1], p[2]]);
  const to = new Int32Array(m.points.length).map((_, i) => i);
  if (how === 'middle') {
    const mid = mul(pts.reduce<P>((s, i) => add(s, m.points[i]), [0, 0, 0]), 1 / pts.length);
    points.push(mid);
    for (const i of pts) to[i] = points.length - 1;
  } else {
    // Each still-unmerged point gathers those near it, at their middle.
    const free = new Set(pts);
    for (const i of pts) {
      if (!free.has(i)) continue;
      const group = pts.filter((j) => free.has(j) && len(sub(m.points[i], m.points[j])) <= distance);
      if (group.length < 2) continue;
      const mid = mul(group.reduce<P>((s, j) => add(s, m.points[j]), [0, 0, 0]), 1 / group.length);
      points.push(mid);
      for (const j of group) {
        to[j] = points.length - 1;
        free.delete(j);
      }
    }
  }
  const faces = m.faces.map((f) => ({ ...f, v: f.v.map((v) => to[v]) }));
  const { mesh, pointMap } = compact(points, faces);
  const merged = [...new Set(pts.map((i) => pointMap[to[i]]).filter((i) => i >= 0))].sort((x, y) => x - y);
  return mesh.faces.length ? { mesh, mode: 'points', ids: merged } : null;
}

/** The selected faces let go of the rest: their points shared with other faces copied, so they move on their own. */
export function splitFaces(m: Mesh, mode: ElementMode, ids: readonly number[]): OpResult | null {
  const chosen = new Set(facesOf(m, mode, ids));
  if (!chosen.size) return null;
  const others = new Set<number>();
  m.faces.forEach((f, i) => !chosen.has(i) && f.v.forEach((v) => others.add(v)));
  const points: Vec3[] = m.points.map((p) => [p[0], p[1], p[2]]);
  const copy = new Map<number, number>();
  const faces = m.faces.map((f, i) => {
    if (!chosen.has(i)) return f;
    return {
      ...f,
      v: f.v.map((v) => {
        if (!others.has(v)) return v;
        let c = copy.get(v);
        if (c === undefined) {
          c = points.length;
          points.push([...m.points[v]] as Vec3);
          copy.set(v, c);
        }
        return c;
      }),
    };
  });
  return { mesh: { points, faces }, mode: 'faces', ids: [...chosen].sort((x, y) => x - y) };
}

/** Holes closed: each loop of open edges among the selection (the open edges round it) gets a face. The new faces are selected. */
export function fillHoles(m: Mesh, mode: ElementMode, ids: readonly number[]): OpResult | null {
  const pts = new Set(selectionPoints(m, mode, ids));
  const filled = fillOpen(m.faces, (a, b) => pts.has(a) && pts.has(b));
  if (!filled.length) return null;
  const like0 = (f: Face) => {
    // A new face takes the colour of a face beside it.
    const beside = m.faces.find((g) => g.v.includes(f.v[0]) && g.v.includes(f.v[1]));
    return beside ? { ...f, color: beside.color } : f;
  };
  const mesh: Mesh = { points: m.points, faces: [...m.faces, ...filled.map(like0)] };
  return { mesh, mode: 'faces', ids: filled.map((_, i) => m.faces.length + i) };
}

/** The selection taken out: points with their faces, edges with the faces beside them, or faces. Null when no face would be left. */
export function deleteElements(m: Mesh, mode: ElementMode, ids: readonly number[]): OpResult | null {
  if (!ids.length) return null;
  let keep: (f: Face, i: number) => boolean;
  if (mode === 'points') {
    const gone = new Set(ids);
    keep = (f) => !f.v.some((v) => gone.has(v));
  } else if (mode === 'edges') {
    const edges = meshEdges(m);
    const gone = new Set(ids.flatMap((e) => edges[e]?.faces ?? []));
    keep = (_, i) => !gone.has(i);
  } else {
    const gone = new Set(ids);
    keep = (_, i) => !gone.has(i);
  }
  const faces = m.faces.filter(keep);
  if (!faces.length || faces.length === m.faces.length) return null;
  return { mesh: compact(m.points, faces).mesh, mode, ids: [] };
}

/** The selected faces turned to face the other way. */
export function flipFaces(m: Mesh, mode: ElementMode, ids: readonly number[]): OpResult | null {
  const chosen = new Set(facesOf(m, mode, ids));
  if (!chosen.size) return null;
  return { mesh: { points: m.points, faces: m.faces.map((f, i) => (chosen.has(i) ? flipFace(f) : f)) }, mode: 'faces', ids: [...chosen].sort((a, b) => a - b) };
}

/** The selected faces cut into triangles (selected). */
export function triangulateFaces(m: Mesh, mode: ElementMode, ids: readonly number[]): OpResult | null {
  const chosen = new Set(facesOf(m, mode, ids).filter((f) => m.faces[f].v.length > 3));
  if (!chosen.size) return null;
  const faces: Face[] = [];
  const picked: number[] = [];
  m.faces.forEach((f, i) => {
    if (!chosen.has(i)) {
      faces.push(f);
      return;
    }
    for (const [a, b, c] of triangulateFace(m.points, f)) {
      picked.push(faces.length);
      faces.push(like(f, [f.v[a], f.v[b], f.v[c]]));
    }
  });
  return { mesh: { points: m.points, faces }, mode: 'faces', ids: picked };
}

// ---- faces' colours ------------------------------------------------------------------------------

/** The selected faces given a colour of their own (null: their part's again). */
export function colorFaces(m: Mesh, ids: readonly number[], color: RGBA | null): Mesh {
  const chosen = new Set(ids);
  const same = (a: RGBA | null, b: RGBA | null) => (a === null || b === null ? a === b : a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a);
  if (![...chosen].some((i) => m.faces[i] && !same(m.faces[i].color, color))) return m;
  return { points: m.points, faces: m.faces.map((f, i) => (chosen.has(i) ? { ...f, color: color && { ...color } } : f)) };
}

/** Every face showing the same colour as any of the given ones (a face without its own shows its part's). */
export function facesAlike(m: Mesh, ids: readonly number[], partColor: RGBA): number[] {
  const hex = (c: RGBA) => `${c.r},${c.g},${c.b},${c.a}`;
  const shown = (i: number) => hex(m.faces[i].color ?? partColor);
  const wanted = new Set(ids.filter((i) => m.faces[i]).map(shown));
  return m.faces.flatMap((_, i) => (wanted.has(shown(i)) ? [i] : []));
}
