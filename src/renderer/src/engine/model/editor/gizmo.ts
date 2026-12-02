import type { Point } from '../../core/geometry';
import type { Vec3 } from '../../anim/space';
import { focalLength, projectPoint, viewFrame, viewRay, viewRotation, type ModelCamera } from './modelCamera';

/**
 * The model editor's gizmo, worked out on the view: arrows to move a part along an axis (and a
 * square in the middle to move it freely), rings to turn it round an axis (and an outer ring to
 * turn it round the view), and boxes to stretch it along its own axes (and the middle one to scale
 * it all). Its size on the view stays the same however near or far the part is.
 */

export type GizmoMode = 'move' | 'turn' | 'scale';
export type GizmoHandle = { kind: 'axis'; axis: 0 | 1 | 2 } | { kind: 'free' };

export interface GizmoShape {
  centre: Point;
  /** Model pixels per view pixel at the pivot. */
  unit: number;
  /** For each axis: its tip on the view, its direction there (unit), and whether it's long enough to grab. */
  axes: { tip: Point; dir: Point; shown: boolean }[];
  /** Turning: each axis's ring on the view, and the outer ring round the view. */
  rings: Point[][];
  /** How squarely each ring faces the view (0 edge-on … 1 face-on). */
  facing: number[];
  outer: number;
}

/** How long the arrows are, and the rings' radius, in view pixels. */
export const ARROW = 90;
const RING = 78;
const OUTER = 96;
const GRAB = 7;

/** View pixels per model pixel at model point P. */
export function pixelsPerUnit(cam: ModelCamera, w: number, h: number, P: Readonly<Vec3>): number {
  if (cam.ortho) return cam.scale;
  const F = viewFrame(cam, w, h);
  const z = F[8] * P[0] + F[9] * P[1] + F[10] * P[2] + F[11] + focalLength(w, h);
  return (cam.scale * focalLength(w, h)) / Math.max(1e-6, z);
}

/**
 * The gizmo at model point `pivot`, its axes `axes` (unit vectors in the model's space: the
 * model's own for moving and turning, the part's for stretching). Null when the pivot is behind the camera.
 */
export function gizmoShape(cam: ModelCamera, w: number, h: number, pivot: Readonly<Vec3>, axes: readonly Vec3[]): GizmoShape | null {
  const c = projectPoint(cam, w, h, pivot);
  if (!c) return null;
  const unit = 1 / pixelsPerUnit(cam, w, h, pivot);
  const at = (d: Readonly<Vec3>, len: number): Point | null => projectPoint(cam, w, h, [pivot[0] + d[0] * len * unit, pivot[1] + d[1] * len * unit, pivot[2] + d[2] * len * unit]);
  const shown = axes.map((a) => {
    const tip = at(a, ARROW) ?? c;
    const dx = tip.x - c.x;
    const dy = tip.y - c.y;
    const l = Math.hypot(dx, dy);
    return { tip, dir: l > 1e-9 ? { x: dx / l, y: dy / l } : { x: 1, y: 0 }, shown: l > 14 };
  });
  const rings = axes.map((a) => {
    // Two directions across the axis.
    const u = perpendicular(a);
    const v = cross(a, u);
    const pts: Point[] = [];
    for (let k = 0; k <= 64; k++) {
      const t = (k / 64) * Math.PI * 2;
      const p = at([u[0] * Math.cos(t) + v[0] * Math.sin(t), u[1] * Math.cos(t) + v[1] * Math.sin(t), u[2] * Math.cos(t) + v[2] * Math.sin(t)], RING);
      if (p) pts.push(p);
    }
    return pts;
  });
  const look = viewDirection(cam);
  const facing = axes.map((a) => Math.abs(a[0] * look[0] + a[1] * look[1] + a[2] * look[2]));
  return { centre: { x: c.x, y: c.y }, unit, axes: shown, rings, facing, outer: OUTER };
}

/** The handle under view point sp, or null. */
export function hitGizmo(g: GizmoShape, mode: GizmoMode, sp: Point): GizmoHandle | null {
  const d = Math.hypot(sp.x - g.centre.x, sp.y - g.centre.y);
  if (mode === 'turn') {
    let best: GizmoHandle | null = null;
    let near = GRAB;
    g.rings.forEach((ring, i) => {
      // A ring seen edge-on (a line on the view) gives way to one that faces you.
      const r = distanceToLine(sp, ring) + (g.facing[i] < 0.25 ? 4 : 0);
      if (r < near) {
        near = r;
        best = { kind: 'axis', axis: i as 0 | 1 | 2 };
      }
    });
    if (best) return best;
    return Math.abs(d - g.outer) < GRAB ? { kind: 'free' } : null;
  }
  if (d < 9) return { kind: 'free' };
  let best: GizmoHandle | null = null;
  let near = GRAB;
  g.axes.forEach((a, i) => {
    if (!a.shown) return;
    const r = distanceToLine(sp, [g.centre, a.tip]);
    if (r < near) {
      near = r;
      best = { kind: 'axis', axis: i as 0 | 1 | 2 };
    }
  });
  return best;
}

/** How far along the model-space line through `origin` in direction `dir` (unit) the view point sp points: the nearest point to the pointer's ray. */
export function alongLine(cam: ModelCamera, w: number, h: number, origin: Readonly<Vec3>, dir: Readonly<Vec3>, sp: Point): number {
  const ray = viewRay(cam, w, h, sp.x, sp.y);
  // Closest points between two lines: origin + t·dir and ray.origin + s·ray.dir.
  const r = [0, 1, 2].map((i) => origin[i] - ray.origin[i]);
  const a = dot(dir, dir);
  const b = dot(dir, ray.dir);
  const c = dot(ray.dir, ray.dir);
  const d = dot(dir, r);
  const e = dot(ray.dir, r);
  const den = a * c - b * b;
  if (Math.abs(den) < 1e-9) return 0;
  return (b * e - c * d) / den;
}

/** Where the pointer's ray meets the plane through `origin` facing the camera, in the model's space. */
export function onViewPlane(cam: ModelCamera, w: number, h: number, origin: Readonly<Vec3>, sp: Point): Vec3 {
  const R = viewRotation(cam);
  const n: Vec3 = [R[2][0], R[2][1], R[2][2]];
  const ray = viewRay(cam, w, h, sp.x, sp.y);
  const den = dot(n, ray.dir);
  const t = Math.abs(den) < 1e-9 ? 0 : dot(n, [origin[0] - ray.origin[0], origin[1] - ray.origin[1], origin[2] - ray.origin[2]]) / den;
  return [ray.origin[0] + ray.dir[0] * t, ray.origin[1] + ray.dir[1] * t, ray.origin[2] + ray.dir[2] * t];
}

/** Which way the view looks, in the model's space (towards the model, away from you). */
export function viewDirection(cam: ModelCamera): Vec3 {
  const R = viewRotation(cam);
  return [R[2][0], R[2][1], R[2][2]];
}

/** Rotation by `angle` radians round unit axis `a` (right-handed in the model's space), as rows. */
export function axisRotation(a: Readonly<Vec3>, angle: number): [Vec3, Vec3, Vec3] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  const [x, y, z] = a;
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
}

function distanceToLine(p: Point, pts: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)));
  }
  return best;
}

function perpendicular(a: Readonly<Vec3>): Vec3 {
  const o: Vec3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const p = cross(a, o);
  const l = Math.hypot(p[0], p[1], p[2]) || 1;
  return [p[0] / l, p[1] / l, p[2] / l];
}

function cross(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
