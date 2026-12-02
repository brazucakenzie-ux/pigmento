import type { RGBA } from '../core/color';
import type { ModelShapeId } from './library';
import type { PartProfile } from './profile';
import { frameChain, IDENTITY_FRAME, type Frame } from '../anim/frames';
import { rotation, type Vec3 } from '../anim/space';
import { meshBounds, meshTriangles, transformMesh, type Mesh } from './mesh';

/**
 * Models: a model is made of parts, each a mesh with its own colour, placed in the model by a
 * position, a rotation and a scale. A part turns and scales about its own origin (its pivot).
 * Parts can sit on other parts (parent), so a propeller turns with the plane it's on.
 *
 * A part's rotation is in radians and goes as a piece's does: spun in its own plane first (z),
 * then tilted round the horizontal axis (x, its top going back), then turned round the upright
 * (y, its right side going back).
 */

export interface PartPlace {
  position: Vec3;
  /** Tilt (round x), turn (round y) and spin (round z), radians. */
  rotation: Vec3;
  scale: Vec3;
}

export interface Part {
  readonly id: string;
  readonly name: string;
  readonly mesh: Mesh;
  /** Its faces' colour (a face can have its own). */
  readonly color: RGBA;
  readonly place: PartPlace;
  /** The part it sits on (and moves with), or null for the model itself. */
  readonly parent: string | null;
  /** The library shape and settings that made its mesh, while it's still just that shape. */
  readonly shape?: PartShape | null;
  /** The outline (extruded or spun) and settings that made its mesh, while it's still just that. */
  readonly profile?: PartProfile | null;
  /** Shown again mirrored across the model's middle (x = 0), following every change to it. */
  readonly mirror?: boolean;
}

/** A library shape with its settings. */
export interface PartShape {
  readonly id: ModelShapeId;
  readonly params: Readonly<Record<string, number>>;
}

/** How a model is drawn beyond its colours. */
export interface ModelLook {
  /** Ink outlines round its edge and along creases between its faces. */
  outline: boolean;
  outlineColor: RGBA;
  /** In picture pixels. */
  outlineWidth: number;
}

export interface Model {
  readonly parts: readonly Part[];
  readonly look: ModelLook;
}

/** The most triangles a model may have, and all the models in a picture together. */
export const MAX_MODEL_TRIANGLES = 50_000;
export const MAX_PICTURE_TRIANGLES = 200_000;

/** The most parts a model may have. */
export const MAX_PARTS = 256;

export const DEFAULT_LOOK: ModelLook = { outline: false, outlineColor: { r: 24, g: 22, b: 34, a: 255 }, outlineWidth: 3 };

export const HOME_PLACE: PartPlace = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

let nextPart = 1;

/** A new, unique part id. */
export function newPartId(): string {
  return `part-${nextPart++}-${Date.now().toString(36)}`;
}

/** Where a part's own points land in its parent's space. */
export function partFrame(p: Readonly<PartPlace>): Frame {
  const [tilt, turn, spin] = p.rotation;
  const [sx, sy, sz] = p.scale;
  const { c0, c1, c2 } = rotation(tilt, turn);
  // In-plane spin first (as a piece's angle: clockwise on screen, with y down), then tilt and turn.
  const cs = Math.cos(spin);
  const sn = Math.sin(spin);
  const s0: Vec3 = [c0[0] * cs + c1[0] * sn, c0[1] * cs + c1[1] * sn, c0[2] * cs + c1[2] * sn];
  const s1: Vec3 = [-c0[0] * sn + c1[0] * cs, -c0[1] * sn + c1[1] * cs, -c0[2] * sn + c1[2] * cs];
  const row = (i: number): [number, number, number, number] => [s0[i] * sx, s1[i] * sy, c2[i] * sz, p.position[i]];
  return [...row(0), ...row(1), ...row(2)] as Frame;
}

/** Each part's frame in the model's space (parts on parts chained); a part whose parent is missing sits on the model. */
export function partFrames(m: Model): Map<string, Frame> {
  const byId = new Map(m.parts.map((p) => [p.id, p]));
  const out = new Map<string, Frame>();
  const frameOf = (p: Part, seen: Set<string>): Frame => {
    const done = out.get(p.id);
    if (done) return done;
    const parent = p.parent ? byId.get(p.parent) : undefined;
    // A loop of parents (never made, but kept safe) stops at the model.
    const base = parent && !seen.has(parent.id) ? frameOf(parent, new Set(seen).add(p.id)) : IDENTITY_FRAME;
    const f = frameChain(base, partFrame(p.place));
    out.set(p.id, f);
    return f;
  };
  for (const p of m.parts) frameOf(p, new Set([p.id]));
  return out;
}

/** Across the model's middle: x turned round. */
export const MIRROR_FRAME: Readonly<Frame> = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** Every time a part shows: its frame in the model, and a mirrored part once more, mirrored. */
export function partInstances(m: Model): { part: Part; index: number; frame: Frame; mirrored: boolean }[] {
  const frames = partFrames(m);
  return m.parts.flatMap((part, index) => {
    const frame = frames.get(part.id) ?? ([...IDENTITY_FRAME] as Frame);
    const one = { part, index, frame, mirrored: false };
    return part.mirror ? [one, { part, index, frame: frameChain(MIRROR_FRAME, frame), mirrored: true }] : [one];
  });
}

/** Every part's mesh in the model's space (a mirrored part's twice), with its part. */
export function placedMeshes(m: Model): { part: Part; mesh: Mesh }[] {
  return partInstances(m).map(({ part, frame }) => ({ part, mesh: transformMesh(part.mesh, frame) }));
}

/** How many triangles a model draws as (a mirrored part's twice). */
export function modelTriangles(m: Model): number {
  return m.parts.reduce((n, p) => n + meshTriangles(p.mesh) * (p.mirror ? 2 : 1), 0);
}

/** The box round a model, in its own space, or null when it has no points. */
export function modelBounds(m: Model): { min: Vec3; max: Vec3 } | null {
  let out: { min: Vec3; max: Vec3 } | null = null;
  for (const { mesh } of placedMeshes(m)) {
    const b = meshBounds(mesh);
    if (!b) continue;
    out = out ? { min: [0, 1, 2].map((k) => Math.min(out!.min[k], b.min[k])) as Vec3, max: [0, 1, 2].map((k) => Math.max(out!.max[k], b.max[k])) as Vec3 } : b;
  }
  return out;
}

/** A model's front view's box: the sheet that places it as a piece, the model's origin at its pivot. */
export function modelSheet(model: Model): { w: number; h: number; pivot: { x: number; y: number } } {
  const b = modelBounds(model) ?? { min: [0, 0, 0], max: [1, 1, 1] };
  return { w: Math.max(1, Math.ceil(b.max[0] - b.min[0])), h: Math.max(1, Math.ceil(b.max[1] - b.min[1])), pivot: { x: -b.min[0], y: -b.min[1] } };
}
