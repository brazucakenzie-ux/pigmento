import type { RGBA } from '../../core/color';
import { frameChain, frameInvert, IDENTITY_FRAME, type Frame } from '../../anim/frames';
import type { Vec3 } from '../../anim/space';
import { modelShape, shapeParams, type ModelShapeId } from '../library';
import { meshBounds, transformMesh } from '../mesh';
import { cleanProfile, profileMesh, type ExtrudeProfile, type PartProfile, type SpinProfile } from '../profile';
import { HOME_PLACE, newPartId, partFrame, partFrames, type Model, type Part, type PartPlace } from '../model';

/**
 * What the model editor does to a model's parts, as pure functions: each gives a new model (and
 * leaves the one it was given alone), for the editor to hand to the piece as one undo step.
 */

/** A part from the library, placed at `place`, at the end of the list. */
export function addPart(model: Model, shape: ModelShapeId, given: Readonly<Record<string, number>>, color: RGBA, name: string, place: PartPlace = HOME_PLACE): { model: Model; id: string } {
  const def = modelShape(shape);
  if (!def) throw new Error(`No 3D shape ${shape}`);
  const params = shapeParams(def, given);
  const part: Part = { id: newPartId(), name, mesh: def.build(params), color: { ...color }, place: clonePlace(place), parent: null, shape: { id: shape, params } };
  return { model: { ...model, parts: [...model.parts, part] }, id: part.id };
}

/**
 * Copies of parts (with what sits on them: a copied part keeps its own), moved by `offset` in the
 * model's space, after the originals. The copies' ids, in order.
 */
export function duplicateParts(model: Model, ids: readonly string[], offset: Readonly<Vec3> = [0, 0, 0]): { model: Model; ids: string[] } {
  const chosen = new Set(ids);
  const copies = new Map<string, string>();
  for (const p of model.parts) if (chosen.has(p.id)) copies.set(p.id, newPartId());
  if (!copies.size) return { model, ids: [] };
  const frames = partFrames(model);
  const made: Part[] = [];
  for (const p of model.parts) {
    const id = copies.get(p.id);
    if (!id) continue;
    // A copy sits on its original's parent, or on the copy of it when that was copied too.
    const parent = p.parent && copies.has(p.parent) ? copies.get(p.parent)! : p.parent;
    // Only the top copies move (the rest go with them).
    const moved = parent === p.parent ? movePlace(model, p, frames, offset) : clonePlace(p.place);
    made.push({ ...p, id, parent, place: moved });
  }
  return { model: { ...model, parts: [...model.parts, ...made] }, ids: made.map((p) => p.id) };
}

/** A part's place moved by `offset` in the model's space (through its parent's frame). */
function movePlace(model: Model, p: Part, frames: Map<string, Frame>, offset: Readonly<Vec3>): PartPlace {
  const parent = p.parent ? frames.get(p.parent) : undefined;
  const inv = parent ? frameInvert(parent) : IDENTITY_FRAME;
  // The offset as seen in the parent's space (a direction: no translation).
  const d: Vec3 = inv ? [0, 1, 2].map((i) => inv[i * 4] * offset[0] + inv[i * 4 + 1] * offset[1] + inv[i * 4 + 2] * offset[2]) as Vec3 : [...offset];
  return { ...clonePlace(p.place), position: [p.place.position[0] + d[0], p.place.position[1] + d[1], p.place.position[2] + d[2]] };
}

/**
 * Parts taken out. What sat on a part that goes sits on that part's parent instead, staying
 * where it was. Null when that would leave the model with no parts.
 */
export function deleteParts(model: Model, ids: readonly string[]): Model | null {
  const gone = new Set(ids);
  const kept = model.parts.filter((p) => !gone.has(p.id));
  if (!kept.length) return null;
  if (kept.length === model.parts.length) return model;
  const frames = partFrames(model);
  const byId = new Map(model.parts.map((p) => [p.id, p]));
  // The nearest parent that stays.
  const keeper = (id: string | null): string | null => {
    let at = id;
    const seen = new Set<string>();
    while (at && gone.has(at) && !seen.has(at)) {
      seen.add(at);
      at = byId.get(at)?.parent ?? null;
    }
    return at && !gone.has(at) ? at : null;
  };
  const parts = kept.map((p) => {
    if (!p.parent || !gone.has(p.parent)) return p;
    const parent = keeper(p.parent);
    // Its frame in the model kept, seen from its new parent.
    const world = frames.get(p.id) ?? partFrame(p.place);
    const base = parent ? frames.get(parent) : undefined;
    const inv = base ? frameInvert(base) : IDENTITY_FRAME;
    return { ...p, parent, place: placeFromFrame(inv ? frameChain(inv, world) : world) };
  });
  return { ...model, parts };
}

export function renamePart(model: Model, id: string, name: string): Model {
  const clean = name.trim().slice(0, 200);
  if (!clean) return model;
  return { ...model, parts: model.parts.map((p) => (p.id === id && p.name !== clean ? { ...p, name: clean } : p)) };
}

/** A part placed anew (in its parent's space). */
export function placePart(model: Model, id: string, place: PartPlace): Model {
  return { ...model, parts: model.parts.map((p) => (p.id === id ? { ...p, place: clonePlace(place) } : p)) };
}

/** A library part made again with new settings (sizes, sides), keeping its place and colour. */
export function reshapePart(model: Model, id: string, given: Readonly<Record<string, number>>): Model {
  return {
    ...model,
    parts: model.parts.map((p) => {
      const def = p.id === id && p.shape ? modelShape(p.shape.id) : undefined;
      if (!def || !p.shape) return p;
      const params = shapeParams(def, { ...p.shape.params, ...given });
      return { ...p, mesh: def.build(params), shape: { id: p.shape.id, params } };
    }),
  };
}

/** A part made from a profile (an outline extruded or spun), placed at `position`, at the end of the list. */
export function addProfilePart(model: Model, profile: PartProfile, color: RGBA, name: string, position: Readonly<Vec3>): { model: Model; id: string } {
  const p = cleanProfile(profile);
  const part: Part = { id: newPartId(), name, mesh: profileMesh(p), color: { ...color }, place: { position: [...position], rotation: [0, 0, 0], scale: [1, 1, 1] }, parent: null, shape: null, profile: p };
  return { model: { ...model, parts: [...model.parts, part] }, id: part.id };
}

/** A profile part made again with new settings (thickness, bevel, sides, angle), keeping its place. */
export function reprofilePart(model: Model, id: string, change: Partial<Omit<ExtrudeProfile, 'kind' | 'plane' | 'outline'>> | Partial<Omit<SpinProfile, 'kind' | 'plane' | 'outline'>>): Model {
  return {
    ...model,
    parts: model.parts.map((p) => {
      if (p.id !== id || !p.profile) return p;
      const profile = cleanProfile({ ...p.profile, ...change } as PartProfile);
      return { ...p, mesh: profileMesh(profile), profile };
    }),
  };
}

/** Parts mirrored across the model's middle, or not. */
export function mirrorParts(model: Model, ids: readonly string[], on: boolean): Model {
  const chosen = new Set(ids);
  return { ...model, parts: model.parts.map((p) => (chosen.has(p.id) && (p.mirror === true) !== on ? { ...p, mirror: on } : p)) };
}

/** Parts given a colour (their faces with colours of their own keep them). */
export function colorParts(model: Model, ids: readonly string[], color: RGBA): Model {
  const chosen = new Set(ids);
  const same = (a: RGBA, b: RGBA) => a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
  return { ...model, parts: model.parts.map((p) => (chosen.has(p.id) && !same(p.color, color) ? { ...p, color: { ...color } } : p)) };
}

/** Each part's box in the model's space (its mesh where it's placed), by id. */
export function partBoxes(model: Model): Map<string, { min: Vec3; max: Vec3 }> {
  const frames = partFrames(model);
  const out = new Map<string, { min: Vec3; max: Vec3 }>();
  for (const p of model.parts) {
    const b = meshBounds(transformMesh(p.mesh, frames.get(p.id) ?? IDENTITY_FRAME));
    if (b) out.set(p.id, b);
  }
  return out;
}

export function clonePlace(p: Readonly<PartPlace>): PartPlace {
  return { position: [...p.position], rotation: [...p.rotation], scale: [...p.scale] };
}

/**
 * The place (position, rotation and scale) a frame comes from: the inverse of partFrame. A frame
 * with shear (a turned part on a stretched one) comes out as near as a place can be.
 */
export function placeFromFrame(F: Readonly<Frame>): PartPlace {
  const col = (i: number): Vec3 => [F[i], F[4 + i], F[8 + i]];
  const cols = [col(0), col(1), col(2)];
  const scale = cols.map((c) => Math.hypot(c[0], c[1], c[2])) as Vec3;
  const unit = cols.map((c, i) => (scale[i] > 1e-12 ? (c.map((v) => v / scale[i]) as Vec3) : ([i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0] as Vec3)));
  // A mirrored frame: one scale is negative (x's, by convention).
  const det = unit[0][0] * (unit[1][1] * unit[2][2] - unit[2][1] * unit[1][2]) - unit[1][0] * (unit[0][1] * unit[2][2] - unit[2][1] * unit[0][2]) + unit[2][0] * (unit[0][1] * unit[1][2] - unit[1][1] * unit[0][2]);
  if (det < 0) {
    scale[0] = -scale[0];
    unit[0] = unit[0].map((v) => -v) as Vec3;
  }
  return { position: [F[3], F[7], F[11]], rotation: eulerOf(unit), scale };
}

/**
 * Tilt, turn and spin (as a part's rotation) of rotation matrix R given by its columns:
 * R = Ry(turn) · Rx(tilt) · Rz(spin), as partFrame builds it.
 */
export function eulerOf(c: readonly (readonly number[])[]): Vec3 {
  // R[row][col] = c[col][row].
  const R = (r: number, k: number) => c[k][r];
  const st = Math.max(-1, Math.min(1, R(1, 2)));
  const tilt = Math.asin(st);
  if (Math.abs(st) < 1 - 1e-9) return [tilt, Math.atan2(-R(0, 2), R(2, 2)), Math.atan2(R(1, 0), R(1, 1))];
  // Straight up or down: the turn and spin go round the same way; all of it is the turn.
  return [tilt, Math.atan2(R(2, 0), R(0, 0)), 0];
}
