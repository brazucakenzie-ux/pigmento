import type { Frame } from '../../anim/frames';
import type { Space, Vec3 } from '../../anim/space';
import { modelBounds, type Model } from '../model';

/**
 * The model editor's view: how the model is turned and zoomed in front of the camera. Model space
 * is the picture's: x to the right, y down, z away from the viewer. The view turns the model round
 * the upright (yaw, its right side going away) and then tilts it (pitch, its top coming towards
 * you), scales it, and puts `target` in the middle of the view. Front, Side and Top are seen
 * straight on; Perspective, and any view turned by hand, with perspective.
 */

export type ModelViewName = 'front' | 'side' | 'top' | 'perspective';

export interface ModelCamera {
  /** Turned round the upright, radians (+ turns the model's right side away). */
  yaw: number;
  /** Then tilted round the view's horizontal, radians (− brings its top towards you). */
  pitch: number;
  /** Screen pixels per model pixel. */
  scale: number;
  /** The model point in the middle of the view. */
  target: Vec3;
  /** Straight on (no perspective). */
  ortho: boolean;
}

export const VIEW_ANGLES: Readonly<Record<ModelViewName, { yaw: number; pitch: number; ortho: boolean }>> = {
  front: { yaw: 0, pitch: 0, ortho: true },
  // From its right: its back on the right of the view.
  side: { yaw: -Math.PI / 2, pitch: 0, ortho: true },
  // From above: its front at the bottom of the view.
  top: { yaw: 0, pitch: -Math.PI / 2, ortho: true },
  perspective: { yaw: (-30 * Math.PI) / 180, pitch: (-20 * Math.PI) / 180, ortho: false },
};

export const MIN_SCALE = 0.02;
export const MAX_SCALE = 50;
/** Tilted at most this far (just short of straight down or up), so the view never flips. */
const MAX_PITCH = (89.5 * Math.PI) / 180;

/** The view's rotation, row by row: R = Rx(pitch) · Ry(yaw). */
export function viewRotation(cam: Pick<ModelCamera, 'yaw' | 'pitch'>): [Vec3, Vec3, Vec3] {
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  // Ry: x' = cy·x − sy·z, z' = sy·x + cy·z; then Rx: y' = cp·y + sp·z, z' = −sp·y + cp·z.
  return [
    [cy, 0, -sy],
    [sp * sy, cp, sp * cy],
    [cp * sy, -sp, cp * cy],
  ];
}

/** How far the camera is from the middle of the view in perspective, for a view of size w × h. */
export function focalLength(w: number, h: number): number {
  // About a 50° view from top to bottom.
  return Math.max(1, Math.max(w, h) * 1.1);
}

/** The frame placing model points in the view (before the camera's perspective). */
export function viewFrame(cam: ModelCamera, w: number, h: number): Frame {
  const R = viewRotation(cam);
  const s = cam.scale;
  const t = cam.target;
  const mid = [w / 2, h / 2, 0];
  const row = (i: number): [number, number, number, number] => [s * R[i][0], s * R[i][1], s * R[i][2], mid[i] - s * (R[i][0] * t[0] + R[i][1] * t[1] + R[i][2] * t[2])];
  return [...row(0), ...row(1), ...row(2)] as Frame;
}

/** The camera for a view of size w × h. */
export function viewSpace(w: number, h: number): Space {
  return { cx: w / 2, cy: h / 2, f: focalLength(w, h), px: 0, py: 0, pz: 0 };
}

/** Where model point P shows in the view, and how far it is in front (null behind the camera). */
export function projectPoint(cam: ModelCamera, w: number, h: number, P: Readonly<Vec3>): { x: number; y: number; z: number } | null {
  const F = viewFrame(cam, w, h);
  const X = F[0] * P[0] + F[1] * P[1] + F[2] * P[2] + F[3];
  const Y = F[4] * P[0] + F[5] * P[1] + F[6] * P[2] + F[7];
  const Z = F[8] * P[0] + F[9] * P[1] + F[10] * P[2] + F[11];
  if (cam.ortho) return { x: X, y: Y, z: Z };
  const f = focalLength(w, h);
  const z = Z + f;
  if (z <= f * 0.01) return null;
  return { x: w / 2 + (f * (X - w / 2)) / z, y: h / 2 + (f * (Y - h / 2)) / z, z };
}

/** The line through view point (sx, sy), in model space: where it starts (at the camera, or on the view's plane straight on) and which way it goes. */
export function viewRay(cam: ModelCamera, w: number, h: number, sx: number, sy: number): { origin: Vec3; dir: Vec3 } {
  const R = viewRotation(cam);
  const s = cam.scale;
  // View space back to model space: P = target + Rᵀ·(V − mid) / s.
  const toModel = (v: Vec3): Vec3 => {
    const d: Vec3 = [(v[0] - w / 2) / s, (v[1] - h / 2) / s, v[2] / s];
    return [0, 1, 2].map((i) => cam.target[i] + R[0][i] * d[0] + R[1][i] * d[1] + R[2][i] * d[2]) as Vec3;
  };
  const turn = (v: Vec3): Vec3 => [0, 1, 2].map((i) => R[0][i] * v[0] + R[1][i] * v[1] + R[2][i] * v[2]) as Vec3;
  if (cam.ortho) return { origin: toModel([sx, sy, 0]), dir: turn([0, 0, 1]) };
  const f = focalLength(w, h);
  // The camera sits f in front of the view's plane, looking through (sx, sy) on it.
  const origin = toModel([w / 2, h / 2, -f]);
  const d: Vec3 = [sx - w / 2, sy - h / 2, f];
  const l = Math.hypot(d[0], d[1], d[2]);
  return { origin, dir: turn([d[0] / l, d[1] / l, d[2] / l]) };
}

/** A named view, keeping where it looks and how close. */
export function namedView(cam: ModelCamera, name: ModelViewName): ModelCamera {
  return { ...cam, ...VIEW_ANGLES[name] };
}

/** Turned by hand (a drag of dx, dy view pixels): always with perspective. */
export function orbit(cam: ModelCamera, dx: number, dy: number): ModelCamera {
  const k = 0.008;
  return { ...cam, yaw: cam.yaw - dx * k, pitch: Math.max(-MAX_PITCH, Math.min(MAX_PITCH, cam.pitch + dy * k)), ortho: false };
}

/** Slid by a drag of dx, dy view pixels: the model follows the pointer. */
export function pan(cam: ModelCamera, dx: number, dy: number): ModelCamera {
  const R = viewRotation(cam);
  const ux = -dx / cam.scale;
  const uy = -dy / cam.scale;
  return { ...cam, target: [0, 1, 2].map((i) => cam.target[i] + R[0][i] * ux + R[1][i] * uy) as Vec3 };
}

/** Zoomed by `factor` about view point (sx, sy), which stays over the same point of the model. */
export function zoomAt(cam: ModelCamera, w: number, h: number, factor: number, sx: number, sy: number): ModelCamera {
  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, cam.scale * factor));
  // The model point under it moves with the zoom unless the target moves the other way: exact
  // straight on, and for the view's plane through the target with perspective.
  const k = 1 / cam.scale - 1 / scale;
  const R = viewRotation(cam);
  const ux = (sx - w / 2) * k;
  const uy = (sy - h / 2) * k;
  return { ...cam, scale, target: [0, 1, 2].map((i) => cam.target[i] + R[0][i] * ux + R[1][i] * uy) as Vec3 };
}

/** Looking at the whole model (or the box given) from the camera's angle, filling most of a w × h view. */
export function fitView(cam: ModelCamera, w: number, h: number, box: { min: Readonly<Vec3>; max: Readonly<Vec3> } | null): ModelCamera {
  if (!box) return { ...cam, target: [0, 0, 0], scale: 1 };
  const target: Vec3 = [0, 1, 2].map((i) => (box.min[i] + box.max[i]) / 2) as Vec3;
  const r = Math.max(1, Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2);
  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, (0.4 * Math.min(w, h)) / r));
  return { ...cam, target, scale };
}

/** The editor's first view of a model: in perspective, the whole model in view. */
export function startView(model: Model, w: number, h: number): ModelCamera {
  return fitView({ ...VIEW_ANGLES.perspective, scale: 1, target: [0, 0, 0] }, w, h, modelBounds(model));
}

/** The plane the ground grid lies in for a view: facing the camera straight on, the ground otherwise. */
export function gridPlane(name: ModelViewName | null): 'xy' | 'zy' | 'xz' {
  return name === 'front' ? 'xy' : name === 'side' ? 'zy' : 'xz';
}

/** Which named view a camera is (its angles one's, straight on), or null when turned by hand. */
export function viewName(cam: ModelCamera): ModelViewName | null {
  for (const [name, v] of Object.entries(VIEW_ANGLES) as [ModelViewName, (typeof VIEW_ANGLES)['front']][]) {
    if (v.ortho === cam.ortho && Math.abs(v.yaw - cam.yaw) < 1e-9 && Math.abs(v.pitch - cam.pitch) < 1e-9) return name;
  }
  return null;
}
