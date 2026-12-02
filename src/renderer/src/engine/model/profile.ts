import type { Frame } from '../anim/frames';
import type { Vec3 } from '../anim/space';
import { face, faceNormal, flipFace, transformMesh, type Face, type Mesh } from './mesh';

/**
 * Parts made from outlines: an outline pulled out into a solid (extruded, with its edges bevelled
 * if you like), or a half-outline spun round an axis (a nose cone, a rocket's body). An outline
 * lies in one of the editor's straight-on views' planes, in that view's own directions (u to the
 * right, v down); the solid stands out of it along the way the view looks (n).
 */

export type ProfilePlane = 'xy' | 'zy' | 'xz';
export type Outline = readonly (readonly [number, number])[];

export interface ExtrudeProfile {
  kind: 'extrude';
  plane: ProfilePlane;
  /** A closed outline about the part's origin, in model pixels. */
  outline: Outline;
  /** How thick, in model pixels. */
  depth: number;
  /** How far its edges are cut back, and in how many steps (1 a flat cut, more a rounded one). */
  bevel: number;
  bevelSteps: number;
}

export interface SpinProfile {
  kind: 'spin';
  plane: ProfilePlane;
  /** A half-outline about the part's origin: the axis runs through the origin (upright or across). */
  outline: Outline;
  axis: 'vertical' | 'horizontal';
  /** How many sides all the way round, and how far round it goes (radians, up to a full turn). */
  sides: number;
  angle: number;
}

export type PartProfile = ExtrudeProfile | SpinProfile;

export const PROFILE_LIMITS = {
  points: 1024,
  depth: [1, 4096],
  bevel: [0, 1024],
  bevelSteps: [1, 8],
  sides: [3, 64],
  angle: [Math.PI / 180, Math.PI * 2],
} as const;

/** A view's directions in the model's space: right (u), down (v), and the way it looks (n). */
export function planeBasis(plane: ProfilePlane): [Vec3, Vec3, Vec3] {
  if (plane === 'zy') return [[0, 0, 1], [0, 1, 0], [-1, 0, 0]];
  if (plane === 'xz') return [[1, 0, 0], [0, 0, -1], [0, 1, 0]];
  return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
}

/** The plane coordinates (u, v) of model point P. */
export function toPlane(plane: ProfilePlane, P: Readonly<Vec3>): [number, number] {
  const [U, V] = planeBasis(plane);
  return [U[0] * P[0] + U[1] * P[1] + U[2] * P[2], V[0] * P[0] + V[1] * P[1] + V[2] * P[2]];
}

/** Model point at plane coordinates (u, v), n along the view. */
export function fromPlane(plane: ProfilePlane, u: number, v: number, n = 0): Vec3 {
  const [U, V, N] = planeBasis(plane);
  return [0, 1, 2].map((i) => U[i] * u + V[i] * v + N[i] * n) as Vec3;
}

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

/** A profile's settings brought into range. */
export function cleanProfile<P extends PartProfile>(p: P): P {
  if (p.kind === 'extrude') return { ...p, depth: clamp(p.depth, PROFILE_LIMITS.depth), bevel: clamp(p.bevel, PROFILE_LIMITS.bevel), bevelSteps: Math.round(clamp(p.bevelSteps, PROFILE_LIMITS.bevelSteps)) };
  return { ...p, sides: Math.round(clamp(p.sides, PROFILE_LIMITS.sides)), angle: clamp(p.angle, PROFILE_LIMITS.angle) };
}

/** What's wrong with a profile's outline (too few points, no area, all on the axis), or null. */
export function profileProblem(p: PartProfile): 'tooFew' | 'flat' | null {
  const o = dedupe(p.outline, p.kind === 'extrude');
  if (p.kind === 'extrude') {
    if (o.length < 3) return 'tooFew';
    return Math.abs(signedArea(o)) < 1e-6 ? 'flat' : null;
  }
  if (o.length < 2) return 'tooFew';
  const across = p.axis === 'vertical' ? 0 : 1;
  return o.every((q) => Math.abs(q[across]) < 1e-6) ? 'flat' : null;
}

/** The part's mesh, in its own space (the outline's plane about its origin). */
export function profileMesh(p: PartProfile): Mesh {
  const [U, V, N] = planeBasis(p.plane);
  const c = cleanProfile(p);
  if (c.kind === 'extrude') {
    const m = extrudeMesh(dedupe(c.outline, true), c.depth, c.bevel, c.bevelSteps);
    return transformMesh(m, basisFrame(U, V, N));
  }
  const vertical = c.axis === 'vertical';
  // Distance from the axis and the way along it.
  const half = dedupe(c.outline, false).map(([u, v]) => (vertical ? [Math.abs(u), v] : [Math.abs(v), u]) as [number, number]);
  const m = spinMesh(half, c.sides, c.angle);
  // The spin's axis (its own y) along the view's upright or across.
  return transformMesh(m, vertical ? basisFrame(U, V, N) : basisFrame(V, U, N));
}

function basisFrame(X: Vec3, Y: Vec3, Z: Vec3): Frame {
  return [X[0], Y[0], Z[0], 0, X[1], Y[1], Z[1], 0, X[2], Y[2], Z[2], 0];
}

/** Without points that repeat the one before (and, closed, the last that repeats the first). */
function dedupe(o: Outline, closed: boolean): [number, number][] {
  const out: [number, number][] = [];
  for (const q of o) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-6) out.push([q[0], q[1]]);
  }
  if (closed && out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-6) out.pop();
  return out;
}

function signedArea(o: readonly (readonly [number, number])[]): number {
  let a = 0;
  for (let i = 0; i < o.length; i++) {
    const [x0, y0] = o[i];
    const [x1, y1] = o[(i + 1) % o.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}


/** The outline moved inwards by d (each corner along the line between its two sides', the miter capped). */
function inset(o: readonly (readonly [number, number])[], d: number): [number, number][] {
  if (d <= 0) return o.map((q) => [q[0], q[1]]);
  const s = signedArea(o) > 0 ? 1 : -1;
  const n = o.length;
  // Each side's inward normal.
  const normal = (i: number): [number, number] => {
    const [x0, y0] = o[i];
    const [x1, y1] = o[(i + 1) % n];
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    return [(-s * (y1 - y0)) / l, (s * (x1 - x0)) / l];
  };
  return o.map((q, i) => {
    const a = normal((i - 1 + n) % n);
    const b = normal(i);
    let mx = a[0] + b[0];
    let my = a[1] + b[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-9) return [q[0] + a[0] * d, q[1] + a[1] * d];
    mx /= ml;
    my /= ml;
    // As far as keeps both sides d away, but never more than 3 d (a sharp point).
    const k = Math.min(3, 1 / Math.max(1e-6, mx * a[0] + my * a[1]));
    return [q[0] + mx * d * k, q[1] + my * d * k];
  });
}

/**
 * An outline (x, y) pulled out along z, `depth` thick about z = 0, its front and back edges cut
 * back by `bevel` in `steps` steps. Every face faces outwards.
 */
export function extrudeMesh(outline: readonly (readonly [number, number])[], depth: number, bevel: number, steps: number): Mesh {
  const n = outline.length;
  // The cut can't take more than half the thickness, nor more than a little under half the shortest side.
  let shortest = Infinity;
  for (let i = 0; i < n; i++) shortest = Math.min(shortest, Math.hypot(outline[(i + 1) % n][0] - outline[i][0], outline[(i + 1) % n][1] - outline[i][1]));
  const cut = Math.max(0, Math.min(bevel, depth / 2 - 1e-6, shortest * 0.45));
  const half = depth / 2;
  // The rings from the front cap (z = −half) to the back one: each an inset outline at a depth.
  const rings: { z: number; at: [number, number][] }[] = [];
  const k = cut > 0 ? Math.max(1, Math.round(steps)) : 0;
  for (let j = k; j >= 0; j--) {
    const a = (Math.PI / 2) * (j / Math.max(1, k));
    rings.push({ z: -half + cut - cut * Math.sin(a), at: inset(outline, cut * (1 - Math.cos(a))) });
  }
  if (cut > 0 && half - cut > -half + cut + 1e-9) rings.push({ z: half - cut, at: inset(outline, 0) });
  for (let j = 1; j <= k; j++) {
    const a = (Math.PI / 2) * (j / k);
    rings.push({ z: half - cut + cut * Math.sin(a), at: inset(outline, cut * (1 - Math.cos(a))) });
  }
  if (!cut) rings.push({ z: half, at: inset(outline, 0) });
  const points: Vec3[] = rings.flatMap((r) => r.at.map(([x, y]) => [x, y, r.z] as Vec3));
  const at = (r: number, i: number) => r * n + (i % n);
  const faces: Face[] = [];
  // The front cap faces the viewer (−z); the back one away.
  const front = face(...outline.map((_, i) => at(0, i)));
  faces.push(faceNormal(points, front)[2] < 0 ? front : flipFace(front));
  const last = rings.length - 1;
  const back = face(...outline.map((_, i) => at(last, i)));
  faces.push(faceNormal(points, back)[2] > 0 ? back : flipFace(back));
  // Each side of the outline faces out of it (the cuts lean towards the caps, but still out).
  const turn = signedArea(outline) > 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % n];
    const out = [turn * (y1 - y0), -turn * (x1 - x0)];
    for (let r = 0; r < last; r++) {
      const f = face(at(r, i), at(r, i + 1), at(r + 1, i + 1), at(r + 1, i));
      const nn = faceNormal(points, f);
      faces.push(nn[0] * out[0] + nn[1] * out[1] >= 0 ? f : flipFace(f));
    }
  }
  return { points, faces };
}

/**
 * A half-outline (distance from the axis, way along it) spun round the y axis by `angle` in
 * `sides` steps a full turn. Points on the axis are shared. Short of a full turn, its two cut sides
 * are closed with the outline and the axis.
 */
export function spinMesh(half: readonly (readonly [number, number])[], sides: number, angle: number): Mesh {
  const full = angle >= Math.PI * 2 - 1e-9;
  const steps = full ? sides : Math.max(1, Math.round((sides * angle) / (Math.PI * 2)));
  const rings = full ? steps : steps + 1;
  const points: Vec3[] = [];
  // Each outline point's index on each ring (one shared index on the axis).
  const idx: number[][] = half.map(([r, y]) => {
    if (r < 1e-9) {
      points.push([0, y, 0]);
      return Array(rings).fill(points.length - 1);
    }
    return Array.from({ length: rings }, (_, k) => {
      const a = (angle * k) / steps;
      points.push([r * Math.cos(a), y, r * Math.sin(a)]);
      return points.length - 1;
    });
  });
  // The region between the outline and the axis, closed along the axis: which way round it goes
  // says which side of each piece of the outline is outside.
  const closed: [number, number][] = [...half.map(([r, y]) => [r, y] as [number, number]), [0, half[half.length - 1][1]], [0, half[0][1]]];
  const turn = signedArea(closed) >= 0 ? 1 : -1;
  const faces: Face[] = [];
  const toward = (f: Face, want: Vec3) => {
    const n = faceNormal(points, f);
    return n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0 ? flipFace(f) : f;
  };
  for (let j = 0; j + 1 < half.length; j++) {
    const dr = half[j + 1][0] - half[j][0];
    const dy = half[j + 1][1] - half[j][1];
    // Outside this piece of the outline, in the (distance, way along) half-plane.
    const nr = turn * dy;
    const ny = -turn * dr;
    for (let k = 0; k < steps; k++) {
      const k1 = full ? (k + 1) % rings : k + 1;
      const v = [idx[j][k], idx[j][k1], idx[j + 1][k1], idx[j + 1][k]];
      const unique = v.filter((x, i) => v.indexOf(x) === i);
      if (unique.length < 3) continue;
      const a = (angle * (k + 0.5)) / steps;
      faces.push(toward(face(...unique), [nr * Math.cos(a), ny, nr * Math.sin(a)]));
    }
  }
  if (!full) {
    // The two cut sides: the outline at each end, closed along the axis; facing back along the
    // turn at its start, and on along it at its end.
    for (const [k, a, sign] of [
      [0, 0, -1],
      [rings - 1, angle, 1],
    ] as const) {
      const ring = half.map((_, j) => idx[j][k]);
      const ends: number[] = [];
      const [r1, y1] = half[half.length - 1];
      const [r0, y0] = half[0];
      if (r1 >= 1e-9) {
        points.push([0, y1, 0]);
        ends.push(points.length - 1);
      }
      if (r0 >= 1e-9) {
        points.push([0, y0, 0]);
        ends.push(points.length - 1);
      }
      const v = [...ring, ...ends];
      const unique = v.filter((x, i) => v.indexOf(x) === i);
      if (unique.length >= 3) faces.push(toward(face(...unique), [-sign * Math.sin(a), 0, sign * Math.cos(a)]));
    }
  }
  return { points, faces };
}
