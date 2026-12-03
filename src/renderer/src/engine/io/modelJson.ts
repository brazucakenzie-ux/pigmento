import { z } from 'zod';
import { parseHex, toHex8, type RGBA } from '../core/color';
import type { Vec3 } from '../anim/space';
import { meshProblem, type Face, type Mesh } from '../model/mesh';
import { MAX_MODEL_TRIANGLES, MAX_PARTS, modelTriangles, newPartId, type Model, type Part } from '../model/model';
import { MODEL_SHAPES, modelShape, shapeParams, type ModelShapeId } from '../model/library';
import { cleanProfile, PROFILE_LIMITS, type PartProfile } from '../model/profile';
import { EASINGS, type Easing } from '../anim/interpolate';
import { cleanSpin, MAX_SPIN_KEYS } from '../anim/spin';
import { MAX_FRAMES } from '../anim/timeline';
import { MAX_KEYFRAMES } from '../anim/piece';
import type { Surface } from '../raster/Surface';
import { TEXTURE_SIZES } from '../model/unwrap';

/**
 * A 3D model in a `.pigm` file (version 6; see docs/project-format.md): its parts, each a mesh
 * (points as a flat list of x, y, z, faces as lists of point numbers, wound anticlockwise as seen
 * from outside), a colour, a place in the model and the part it sits on, and the model's look.
 */

/** Most points a model's part may have (three corners a triangle of the most a model may have). */
const MAX_PART_POINTS = 3 * MAX_MODEL_TRIANGLES;
/** Most corners a face may have. */
const MAX_FACE_SIDES = 1024;

const num = z.number().finite();
const Hex8 = z.string().regex(/^#[0-9a-f]{8}$/i);
const Vec3Json = z.tuple([num, num, num]);
const Index = z.number().int().min(0).max(MAX_PART_POINTS - 1);

const Plane = z.enum(['xy', 'zy', 'xz']);
const OutlineJson = z.array(num).min(2).max(2 * PROFILE_LIMITS.points);
/** The outline (extruded or spun) and settings that made a part's mesh. */
const ProfileJson = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('extrude'), plane: Plane, outline: OutlineJson, depth: num, bevel: num, bevelSteps: num }),
  z.object({ kind: z.literal('spin'), plane: Plane, outline: OutlineJson, axis: z.enum(['vertical', 'horizontal']), sides: num, angle: num }),
]);

const PlaceJson = z.object({ position: Vec3Json, rotation: Vec3Json, scale: Vec3Json });
const EasingJson = z.enum(EASINGS as [Easing, ...Easing[]]);
const Frame = z.number().int().min(0).max(MAX_FRAMES - 1);

const PartJson = z.object({
  id: z.string().min(1).max(100),
  name: z.string().max(200),
  color: Hex8,
  place: PlaceJson,
  /** The point of its own it turns and scales about (left out: its origin). */
  pivot: Vec3Json.default([0, 0, 0]),
  /** Its place keyed over time (left out: none). */
  keys: z.array(z.object({ frame: Frame, place: PlaceJson, easing: EasingJson })).max(MAX_KEYFRAMES).default([]),
  /** Turning on and on, as a piece's spin (left out: it doesn't). */
  spin: z
    .object({ keys: z.array(z.object({ frame: Frame, spin: num, tilt: num, turn: num, easing: EasingJson })).min(1).max(MAX_SPIN_KEYS) })
    .nullable()
    .default(null),
  parent: z.string().min(1).max(100).nullable(),
  /** Shown again mirrored across the model's middle (left out: no). */
  mirror: z.boolean().default(false),
  /** The library shape and settings that made its mesh, while it's still just that shape. */
  shape: z
    .object({ id: z.enum(MODEL_SHAPES.map((s) => s.id) as [ModelShapeId, ...ModelShapeId[]]), params: z.record(z.string().max(40), num) })
    .nullable()
    .default(null),
  /** The outline and settings that made its mesh, while it's still just that profile. */
  profile: ProfileJson.nullable().default(null),
  points: z.array(num).max(3 * MAX_PART_POINTS),
  faces: z.array(z.array(Index).min(3).max(MAX_FACE_SIDES)).max(MAX_MODEL_TRIANGLES),
  /** Faces with a colour of their own (left out: none), one entry a face. */
  faceColors: z.array(Hex8.nullable()).max(MAX_MODEL_TRIANGLES).optional(),
  /** Where each face's corners are on the part's picture (left out: none), one entry a face. */
  faceUvs: z
    .array(z.array(z.tuple([num, num])).max(MAX_FACE_SIDES).nullable())
    .max(MAX_MODEL_TRIANGLES)
    .optional(),
  /** Its paint: a square PNG in the file (left out: never painted). */
  texture: z.object({ file: z.string().min(1).max(200), size: z.number().int().refine((s) => (TEXTURE_SIZES as readonly number[]).includes(s)) }).optional(),
});

export const ModelJson = z.object({
  parts: z.array(PartJson).min(1).max(MAX_PARTS),
  look: z.object({ outline: z.boolean(), outlineColor: Hex8, outlineWidth: z.number().min(0.5).max(50) }),
});

export type ModelJsonT = z.infer<typeof ModelJson>;

/** A model as written in a file; `textureFile` names the file a part's paint is written to. */
export function modelToJson(m: Model, textureFile: (t: Surface) => string = () => ''): z.input<typeof ModelJson> {
  return {
    parts: m.parts.map((p) => {
      const colored = p.mesh.faces.some((f) => f.color);
      const mapped = p.mesh.faces.some((f) => f.uv);
      return {
        id: p.id,
        name: p.name,
        color: toHex8(p.color),
        place: { position: [...p.place.position], rotation: [...p.place.rotation], scale: [...p.place.scale] },
        parent: p.parent,
        ...(p.mirror ? { mirror: true } : {}),
        ...(p.pivot && p.pivot.some((v) => v !== 0) ? { pivot: [...p.pivot] as [number, number, number] } : {}),
        ...(p.keys?.length ? { keys: p.keys.map((k) => ({ frame: k.frame, place: { position: [...k.place.position], rotation: [...k.place.rotation], scale: [...k.place.scale] }, easing: k.easing })) } : {}),
        ...(p.spin?.keys.length ? { spin: { keys: p.spin.keys.map((k) => ({ ...k })) } } : {}),
        shape: p.shape ? { id: p.shape.id, params: { ...p.shape.params } } : null,
        profile: p.profile ? profileToJson(p.profile) : null,
        points: p.mesh.points.flat(),
        faces: p.mesh.faces.map((f) => [...f.v]),
        ...(colored ? { faceColors: p.mesh.faces.map((f) => (f.color ? toHex8(f.color) : null)) } : {}),
        ...(mapped ? { faceUvs: p.mesh.faces.map((f) => (f.uv ? f.uv.map(([u, v]) => [u, v] as [number, number]) : null)) } : {}),
        ...(p.texture ? { texture: { file: textureFile(p.texture), size: p.texture.width } } : {}),
      };
    }),
    look: { outline: m.look.outline, outlineColor: toHex8(m.look.outlineColor), outlineWidth: m.look.outlineWidth },
  };
}

function profileToJson(p: PartProfile): z.input<typeof ProfileJson> {
  const outline = p.outline.flatMap(([u, v]) => [u, v]);
  return p.kind === 'extrude' ? { kind: 'extrude', plane: p.plane, outline, depth: p.depth, bevel: p.bevel, bevelSteps: p.bevelSteps } : { kind: 'spin', plane: p.plane, outline, axis: p.axis, sides: p.sides, angle: p.angle };
}

/** A profile from a file, its settings brought into range (an odd number of outline values loses the last). */
function profileFromJson(j: z.infer<typeof ProfileJson>): PartProfile {
  const outline: [number, number][] = [];
  for (let i = 0; i + 1 < j.outline.length; i += 2) outline.push([j.outline[i], j.outline[i + 1]]);
  return cleanProfile(j.kind === 'extrude' ? { ...j, outline } : { ...j, outline });
}

/** A model read from a file (its parts' paint read already, by file name), or what's wrong with it. Duplicate part ids get fresh ones. */
export function modelFromJson(j: ModelJsonT, textures: ReadonlyMap<string, Surface> = new Map()): { model: Model } | { problem: string } {
  const color = (hex: string): RGBA | null => parseHex(hex);
  const ids = new Set<string>();
  const parts: Part[] = [];
  for (const p of j.parts) {
    if (p.points.length % 3 !== 0) return { problem: `part ${p.name}: its points aren’t in threes` };
    const points: Vec3[] = [];
    for (let i = 0; i < p.points.length; i += 3) points.push([p.points[i], p.points[i + 1], p.points[i + 2]]);
    if (p.faceColors && p.faceColors.length !== p.faces.length) return { problem: `part ${p.name}: face colours don’t match its faces` };
    if (p.faceUvs && p.faceUvs.length !== p.faces.length) return { problem: `part ${p.name}: face UVs don’t match its faces` };
    const faces: Face[] = [];
    for (let i = 0; i < p.faces.length; i++) {
      const hex = p.faceColors?.[i] ?? null;
      const c = hex ? color(hex) : null;
      if (hex && !c) return { problem: 'bad colour' };
      faces.push({ v: [...p.faces[i]], uv: p.faceUvs?.[i]?.map(([u, v]) => [u, v] as const) ?? null, color: c });
    }
    const mesh: Mesh = { points, faces };
    const problem = meshProblem(mesh);
    if (problem) return { problem: `part ${p.name}: ${problem}` };
    const c = color(p.color);
    if (!c) return { problem: 'bad colour' };
    const def = p.shape ? modelShape(p.shape.id) : undefined;
    const texture = p.texture ? textures.get(p.texture.file) : undefined;
    if (p.texture && (!texture || texture.width !== p.texture.size || texture.height !== p.texture.size)) return { problem: `part ${p.name}: its paint (${p.texture.file}) is missing or the wrong size` };
    const id = ids.has(p.id) ? newPartId() : p.id;
    ids.add(id);
    parts.push({
      id,
      name: p.name,
      mesh,
      color: c,
      place: { position: [...p.place.position], rotation: [...p.place.rotation], scale: [...p.place.scale] },
      parent: p.parent,
      shape: def ? { id: def.id, params: shapeParams(def, p.shape!.params) } : null,
      ...(p.profile ? { profile: profileFromJson(p.profile) } : {}),
      ...(p.mirror ? { mirror: true } : {}),
      ...(p.pivot.some((v) => v !== 0) ? { pivot: [...p.pivot] as Vec3 } : {}),
      // One key a frame (the last given wins), in order.
      ...(p.keys.length ? { keys: [...new Map(p.keys.map((k) => [k.frame, { frame: k.frame, place: { position: [...k.place.position] as Vec3, rotation: [...k.place.rotation] as Vec3, scale: [...k.place.scale] as Vec3 }, easing: k.easing }])).values()].sort((a, b) => a.frame - b.frame) } : {}),
      ...(p.spin ? { spin: cleanSpin({ keys: p.spin.keys.map((k) => ({ ...k })) }) } : {}),
      ...(texture ? { texture } : {}),
    });
  }
  const outlineColor = color(j.look.outlineColor);
  if (!outlineColor) return { problem: 'bad colour' };
  const model: Model = { parts, look: { outline: j.look.outline, outlineColor, outlineWidth: j.look.outlineWidth } };
  const tris = modelTriangles(model);
  if (tris > MAX_MODEL_TRIANGLES) return { problem: `${tris} triangles (a model can have ${MAX_MODEL_TRIANGLES})` };
  return { model };
}
