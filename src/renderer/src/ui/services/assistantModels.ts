import type { AssistantResult } from '@shared/ipc';
import { toHex8, type RGBA } from '@engine/core/color';
import type { Vec3 } from '@engine/anim/space';
import { frameApply } from '@engine/anim/frames';
import { brushRegistry } from '@engine/brush/BrushRegistry';
import { MODEL_SHAPES, modelFromShape, type ModelShapeId } from '@engine/model/library';
import { faceNormal, type Mesh } from '@engine/model/mesh';
import { modelAt, modelBounds, partFrames, type Model, type Part } from '@engine/model/model';
import { rasterizeModel, screenModelAt } from '@engine/model/modelDraw';
import { addPart, addProfilePart, colorParts, deleteParts, mirrorParts, placePart, renamePart, setPartMesh, setPartPivot, setPartSpin, setTextureSize } from '@engine/model/editor/partOps';
import { bevelEdges, colorFaces, deleteElements, extrudeFaces, flipFaces, insetFaces, triangulateFaces } from '@engine/model/meshOps';
import { cleanProfile, profileProblem, type PartProfile, type ProfilePlane } from '@engine/model/profile';
import { fitView, projectPoint, VIEW_ANGLES, viewFrame, viewSpace, type ModelCamera } from '@engine/model/editor/modelCamera';
import { ModelPainter } from '@engine/model/editor/ModelPaint';
import { parseGltf } from '@engine/io/gltf';
import { parseObj } from '@engine/io/obj';
import { buildModel, ModelImportError } from '@engine/io/modelImport';
import { writeGlb, writeObj } from '@engine/io/modelExport';
import { t } from '../../i18n';
import { engine } from '../state/engine';
import { bool, colorArg, num, str, type Handler } from './assistantArgs';
import { pngBase64 } from './assistantLook';

/**
 * The window's side of 3D models (Stop 9E): making a model piece, editing one as its editor
 * does (each call one undo step), seeing it from any side, and importing and exporting.
 */

const CLAY: RGBA = { r: 188, g: 196, b: 214, a: 255 };
const DEG = Math.PI / 180;
const VIEWS = ['front', 'back', 'left', 'right', 'top', 'bottom', 'perspective'] as const;
type View = (typeof VIEWS)[number];

/** A model piece the assistant named. */
function modelPiece(v: unknown): { id: string; name: string; model: Model } {
  const p = engine.anim.piece(str(v) ?? null);
  if (!p?.model) {
    const models = engine.doc.pieces.filter((q) => q.model).map((q) => `${q.id} (${q.name})`);
    throw new Error(`There’s no model piece ${String(v)}.${models.length ? ` The models are ${models.join(', ')}.` : ' make_model makes one.'}`);
  }
  return { id: p.id, name: p.name, model: p.model };
}

/** A part named by id or name. */
function partOf(m: Model, v: unknown): Part {
  const key = str(v);
  const p = m.parts.find((q) => q.id === key) ?? m.parts.find((q) => q.name === key);
  if (!p) throw new Error(`There’s no part ${String(v)}. The parts are ${m.parts.map((q) => `${q.id} (${q.name})`).join(', ')}.`);
  return p;
}

const vec = (v: unknown, what: string): Vec3 | undefined => {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length !== 3 || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) throw new Error(`${what} should be three numbers.`);
  return [v[0], v[1], v[2]];
};

/** What a model's parts are, for the answer. */
function partsInfo(m: Model) {
  return m.parts.map((p) => ({ id: p.id, name: p.name, faces: p.mesh.faces.length, color: toHex8(p.color), parent: p.parent, mirror: p.mirror === true, texture: p.texture?.width ?? null }));
}

/** The camera that sees a whole model from a side, on a w × h view. */
function cameraFor(m: Model, view: View, w: number, h: number): ModelCamera {
  const angles: Record<View, { yaw: number; pitch: number; ortho: boolean }> = {
    front: VIEW_ANGLES.front,
    right: VIEW_ANGLES.side,
    top: VIEW_ANGLES.top,
    perspective: VIEW_ANGLES.perspective,
    back: { yaw: Math.PI, pitch: 0, ortho: true },
    left: { yaw: Math.PI / 2, pitch: 0, ortho: true },
    bottom: { yaw: 0, pitch: Math.PI / 2, ortho: true },
  };
  return fitView({ ...angles[view], scale: 1, target: [0, 0, 0] }, w, h, modelBounds(m));
}

/** Faces of a part by a way they face in the model (within 45°), all, or by number. */
function facesOf(m: Model, part: Part, v: unknown): number[] {
  const n = part.mesh.faces.length;
  if (v === undefined || v === 'all') return [...Array(n).keys()];
  if (Array.isArray(v)) {
    const bad = v.filter((i) => typeof i !== 'number' || i < 0 || i >= n);
    if (bad.length) throw new Error(`“${part.name}” has faces 0 to ${n - 1}.`);
    return [...new Set(v as number[])];
  }
  const dirs: Record<string, Vec3> = { front: [0, 0, -1], back: [0, 0, 1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, -1, 0], bottom: [0, 1, 0] };
  const d = dirs[String(v)];
  if (!d) throw new Error('faces should be all, front, back, left, right, top, bottom, or face numbers.');
  const F = partFrames(m).get(part.id)!;
  const out = part.mesh.faces.flatMap((f, i) => {
    const nl = faceNormal(part.mesh.points, f);
    // The normal as the part sits in the model (its frame's turning, ignoring a scale's stretch).
    const w = [0, 1, 2].map((r) => F[r * 4] * nl[0] + F[r * 4 + 1] * nl[1] + F[r * 4 + 2] * nl[2]);
    const l = Math.hypot(w[0], w[1], w[2]) || 1;
    return (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / l > Math.SQRT1_2 ? [i] : [];
  });
  if (!out.length) throw new Error(`No face of “${part.name}” faces ${String(v)}.`);
  return out;
}

const PLANES: Record<string, ProfilePlane> = { front: 'xy', side: 'zy', top: 'xz' };

/** One change to a model; what it did, in words. */
async function change(m: Model, c: Record<string, unknown>, frame: number, fps: number): Promise<{ model: Model; said: string }> {
  const what = str(c.do);
  const color = colorArg(c.color);
  const name = str(c.name);
  const position = vec(c.position, 'position');
  const rotation = vec(c.rotation, 'rotation');
  const scaleV = typeof c.scale === 'number' ? ([c.scale, c.scale, c.scale] as Vec3) : vec(c.scale, 'scale');
  const placeOf = (p: Part) => ({ position: position ?? p.place.position, rotation: rotation ? (rotation.map((r) => r * DEG) as Vec3) : p.place.rotation, scale: scaleV ?? p.place.scale });
  const finish = (model: Model, id: string, said: string) => {
    let out = model;
    const p = out.parts.find((q) => q.id === id)!;
    if (c.parent !== undefined) {
      const parent = c.parent === null ? null : partOf(out, c.parent).id;
      if (parent === id) throw new Error('A part can’t sit on itself.');
      out = { ...out, parts: out.parts.map((q) => (q.id === id ? { ...q, parent } : q)) };
    }
    if (bool(c.mirror) !== undefined) out = mirrorParts(out, [id], bool(c.mirror)!);
    if (position || rotation || scaleV) out = placePart(out, id, placeOf(p));
    return { model: out, said };
  };
  switch (what) {
    case 'add_part': {
      const shape = str(c.shape) as ModelShapeId | undefined;
      if (!shape || !MODEL_SHAPES.some((s) => s.id === shape)) throw new Error(`add_part needs a shape: ${MODEL_SHAPES.map((s) => s.id).join(', ')}.`);
      const label = name ?? t(MODEL_SHAPES.find((s) => s.id === shape)!.labelKey);
      const made = addPart(m, shape, (c.params as Record<string, number>) ?? {}, color ?? CLAY, label);
      return finish(made.model, made.id, `Added the part “${label}” (${made.id}).`);
    }
    case 'add_profile': {
      const kind = str(c.kind);
      const plane = PLANES[str(c.plane) ?? 'front'];
      const outline = (Array.isArray(c.outline) ? c.outline : []).map((q) => [Number((q as number[])[0]), Number((q as number[])[1])] as [number, number]);
      if ((kind !== 'extrude' && kind !== 'spin') || !plane) throw new Error('add_profile needs kind (extrude or spin), plane (front, side or top) and an outline.');
      const profile: PartProfile =
        kind === 'extrude'
          ? { kind, plane, outline, depth: num(c.depth) ?? 20, bevel: num(c.bevel) ?? 0, bevelSteps: 1 }
          : { kind, plane, outline, axis: str(c.axis) === 'horizontal' ? 'horizontal' : 'vertical', sides: num(c.sides) ?? 12, angle: (num(c.angle) ?? 360) * DEG };
      const problem = profileProblem(cleanProfile(profile));
      if (problem) throw new Error(`That outline can’t be ${kind === 'extrude' ? 'extruded' : 'spun'}: ${problem === 'tooFew' ? 'it needs at least three corners (two for a spin)' : 'its corners are all in a line'}.`);
      const label = name ?? (kind === 'extrude' ? 'Extrusion' : 'Spun part');
      const made = addProfilePart(m, profile, color ?? CLAY, label, position ?? [0, 0, 0]);
      return finish(made.model, made.id, `Added the part “${label}” (${made.id}), ${kind === 'extrude' ? 'extruded' : 'spun'} from its outline.`);
    }
    case 'set_part': {
      const p = partOf(m, c.part);
      let out = m;
      if (name) out = renamePart(out, p.id, name);
      if (color) out = colorParts(out, [p.id], color);
      const pivot = vec(c.pivot, 'pivot');
      if (pivot) out = setPartPivot(out, p.id, pivot);
      const spin = vec(c.spin, 'spin');
      if (spin) out = setPartSpin(out, p.id, { spin: spin[0], tilt: spin[1], turn: spin[2] });
      const size = num(c.textureSize);
      if (size) out = setTextureSize(out, p.id, size);
      return finish(out, p.id, `Changed “${name ?? p.name}”.`);
    }
    case 'delete_part': {
      const p = partOf(m, c.part);
      const out = deleteParts(m, [p.id]);
      if (!out) throw new Error('A model keeps at least one part.');
      return { model: out, said: `Deleted “${p.name}”.` };
    }
    case 'faces': {
      const p = partOf(m, c.part);
      const ids = facesOf(m, p, c.faces);
      const op = str(c.op) ?? '';
      const amount = num(c.amount);
      const ops: Record<string, () => Mesh | null> = {
        extrude: () => extrudeFaces(p.mesh, 'faces', ids, amount ?? 20)?.mesh ?? null,
        inset: () => insetFaces(p.mesh, 'faces', ids, amount ?? 5)?.mesh ?? null,
        bevel: () => bevelEdges(p.mesh, 'faces', ids, amount ?? 5)?.mesh ?? null,
        delete: () => deleteElements(p.mesh, 'faces', ids)?.mesh ?? null,
        flip: () => flipFaces(p.mesh, 'faces', ids)?.mesh ?? null,
        triangulate: () => triangulateFaces(p.mesh, 'faces', ids)?.mesh ?? null,
        color: () => colorFaces(p.mesh, ids, color ?? null),
      };
      if (!ops[op]) throw new Error('faces needs an op: extrude, inset, bevel, delete, flip, triangulate or color.');
      const mesh = ops[op]();
      if (!mesh) throw new Error(`“${p.name}”’s ${ids.length} face${ids.length === 1 ? '' : 's'} couldn’t be ${op === 'color' ? 'coloured' : `${op}d`} (deleting every face isn’t allowed).`);
      const out = setPartMesh(m, p.id, mesh);
      return { model: out, said: `${op[0].toUpperCase()}${op.slice(1)} on ${ids.length} face${ids.length === 1 ? '' : 's'} of “${p.name}” (it now has ${mesh.faces.length}).` };
    }
    case 'paint':
    case 'fill': {
      const part = c.part !== undefined ? partOf(m, c.part) : null;
      if (what === 'fill' && !part) throw new Error('fill needs a part.');
      const faces = part ? new Set(facesOf(m, part, c.faces)) : null;
      const W = 1024;
      const view = (VIEWS as readonly string[]).includes(str(c.view) ?? '') ? (c.view as View) : 'perspective';
      const posed = modelAt(m, frame, fps);
      const cam = cameraFor(posed, view, W, W);
      const painter = new ModelPainter({ model: m, pose: (x) => modelAt(x, frame, fps), view: { base: viewFrame(cam, W, W), space: viewSpace(W, W), ortho: cam.ortho, w: W, h: W }, only: part && faces ? { partId: part.id, faces } : null }, () => undefined);
      const paint = color ?? { r: 0, g: 0, b: 0, a: 255 };
      if (what === 'fill') painter.fill(part!.id, faces!, paint);
      else {
        const pts = (Array.isArray(c.stroke) ? c.stroke : []).map((q, i) => vec(q, `stroke point ${i + 1}`)!);
        if (!pts.length) throw new Error('paint needs a stroke: points in the model, as [x, y, z].');
        const def = brushRegistry.get(str(c.brush) ?? 'round');
        if (!def) throw new Error(`There’s no brush ${String(c.brush)} (list_available brushes).`);
        const screen = pts.map((P) => projectPoint(cam, W, W, P));
        if (screen.some((s) => !s)) throw new Error('A stroke point is behind the view; paint it from another side.');
        const sample = (s: { x: number; y: number }) => ({ x: s.x, y: s.y, pressure: 1, tilt: 0, speed: 0 });
        painter.begin(sample(screen[0]!), { settings: def.settings, size: (num(c.size) ?? 8) * cam.scale, opacity: 1, pressure: false }, paint, bool(c.erase) ? 'erase' : 'over');
        for (const s of screen.slice(1)) painter.to(sample(s!));
        if (!painter.hasTargets) throw new Error(`Nothing of ${part ? `“${part.name}”` : 'the model'} shows from the ${view}.`);
      }
      const out = painter.finish();
      if (!out) throw new Error(what === 'fill' ? 'Those faces already have that paint.' : `The stroke didn’t land on ${part ? `“${part.name}”` : 'the model'} as seen from the ${view}: give points on its surface that face that way.`);
      return { model: out, said: what === 'fill' ? `Filled ${faces!.size} face${faces!.size === 1 ? '' : 's'} of “${part!.name}”.` : `${bool(c.erase) ? 'Erased' : 'Painted'} a stroke from the ${view}.` };
    }
    case 'look': {
      const inkColor = colorArg(c.inkColor);
      const look = { ...m.look, ...(bool(c.ink) !== undefined ? { outline: bool(c.ink)! } : {}), ...(inkColor ? { outlineColor: inkColor } : {}), ...(num(c.inkWidth) !== undefined ? { outlineWidth: Math.max(0.5, Math.min(50, num(c.inkWidth)!)) } : {}) };
      return { model: { ...m, look }, said: `Ink ${look.outline ? `on (${toHex8(look.outlineColor)}, ${look.outlineWidth} px)` : 'off'}.` };
    }
    default:
      throw new Error('Each change needs do: add_part, add_profile, set_part, delete_part, faces, paint, fill or look.');
  }
}

/** A model piece on its own, from a side, as a PNG on a clear background. */
export async function modelImage(id: unknown, viewArg: unknown, maxSize: number): Promise<AssistantResult> {
  const { id: pid, name, model } = modelPiece(id);
  const view: View = (VIEWS as readonly string[]).includes(str(viewArg) ?? '') ? (viewArg as View) : 'perspective';
  const W = Math.max(16, Math.min(2048, maxSize));
  const posed = modelAt(model, engine.doc.timeline.frame, engine.doc.timeline.fps);
  const cam = cameraFor(posed, view, W, W);
  const piece = engine.anim.piece(pid)!;
  const sm = screenModelAt(posed, piece.shade, viewFrame(cam, W, W), viewSpace(W, W), engine.doc.light, { ortho: cam.ortho });
  const img = rasterizeModel(sm, { x: 0, y: 0, w: W, h: W });
  const canvas = new OffscreenCanvas(W, W);
  if (img.w > 0 && img.h > 0) canvas.getContext('2d')!.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.w, img.h), img.x, img.y);
  return {
    text: `The model “${name}” from the ${view}, ${W} × ${W}.`,
    data: { model: pid, view, width: W, height: W, parts: partsInfo(model) },
    images: [{ mimeType: 'image/png', base64: await pngBase64(canvas) }],
  };
}

export const MODEL_HANDLERS: Record<string, Handler> = {
  make_model: (args) => {
    const shape = str(args.shape) as ModelShapeId;
    if (!MODEL_SHAPES.some((s) => s.id === shape)) throw new Error(`There’s no shape ${String(args.shape)}: ${MODEL_SHAPES.map((s) => s.id).join(', ')}.`);
    const color = colorArg(args.color) ?? CLAY;
    const label = str(args.name) ?? t(MODEL_SHAPES.find((s) => s.id === shape)!.labelKey);
    const at = { x: num(args.x), y: num(args.y) };
    return {
      label: 'assistant.step.make_model',
      apply: () => {
        const model = modelFromShape(shape, (args.params as Record<string, number>) ?? {}, color, label);
        const id = engine.addModel(model, label);
        if (!id) throw new Error('Pigmento couldn’t add a model here (the layer may be locked, or the picture full).');
        if (at.x !== undefined || at.y !== undefined) engine.anim.setKey(id, engine.anim.frame, { ...(at.x !== undefined ? { x: at.x } : {}), ...(at.y !== undefined ? { y: at.y } : {}) });
        const p = engine.anim.piece(id)!;
        return { text: `Made the model “${p.name}” (${id}) from a ${shape}. Its part: ${p.model!.parts[0].id}.`, data: { model: id, parts: partsInfo(p.model!) } };
      },
    };
  },

  edit_model: (args) => {
    const { id, name } = modelPiece(args.model);
    const changes = Array.isArray(args.changes) ? (args.changes as Record<string, unknown>[]) : [];
    if (!changes.length) throw new Error('Say what to change (changes).');
    return {
      label: 'assistant.step.edit_model',
      apply: async () => {
        let m = engine.anim.piece(id)!.model!;
        const said: string[] = [];
        for (const [i, c] of changes.entries()) {
          try {
            const r = await change(m, c, engine.anim.frame, engine.doc.timeline.fps);
            m = r.model;
            said.push(r.said);
          } catch (err) {
            throw new Error(`Change ${i + 1} (${String(c.do)}): ${err instanceof Error ? err.message : String(err)}${said.length ? ` Nothing was changed (the changes before it went too).` : ''}`, { cause: err });
          }
        }
        if (!engine.anim.setModel(id, m)) throw new Error('Pigmento couldn’t change the model (too many parts or triangles?).');
        return { text: `${said.join(' ')} The model “${name}” has ${m.parts.length} part${m.parts.length === 1 ? '' : 's'}.`, data: { model: id, parts: partsInfo(m) } };
      },
    };
  },

  /** open_file with a 3D model: added to this picture (main read it and its files beside it). */
  import_model: (args) => {
    const fileName = str(args.name) ?? 'model';
    const bytes = args.bytes as Uint8Array;
    const files = new Map(Object.entries((args.files as Record<string, Uint8Array>) ?? {}));
    return {
      label: 'assistant.step.import_model',
      apply: async () => {
        try {
          const raw = /\.obj$/i.test(fileName) ? parseObj(new TextDecoder().decode(bytes), files) : parseGltf(bytes, files);
          const { model, scaled } = await buildModel(raw, { w: engine.doc.width, h: engine.doc.height }, async (img) => engine.codecs.decode(img.bytes!).catch(() => null));
          const id = engine.addModel(model, fileName.replace(/\.(glb|gltf|obj)$/i, ''));
          if (!id) throw new Error('Pigmento couldn’t add the model here (the layer may be locked, or the picture full).');
          return { text: `Added ${fileName} to the picture as the model “${engine.anim.piece(id)!.name}” (${id}), ${model.parts.length} part${model.parts.length === 1 ? '' : 's'}${scaled ? ', scaled to fit the picture' : ''}.`, data: { model: id, parts: partsInfo(model) } };
        } catch (err) {
          if (err instanceof ModelImportError) throw new Error(t(err.key, { ...err.params, name: fileName }), { cause: err });
          throw err;
        }
      },
    };
  },

  /** export_image to .glb or .obj: the model's files, for main to write. */
  export_model: async (args) => {
    const pick = args.model !== undefined ? args.model : (engine.anim.selectedId && engine.anim.piece(engine.anim.selectedId)?.model ? engine.anim.selectedId : engine.doc.pieces.find((p) => p.model)?.id);
    const { id, name, model } = modelPiece(pick);
    const encode = (data: Uint8ClampedArray, w: number, h: number) => engine.codecs.encode('png', w, h, new Uint8ClampedArray(data), 100, 72);
    if (args.format === 'glb') return { text: 'Written.', data: { main: await writeGlb(model, encode), side: {}, piece: id, name } };
    const { obj, mtl, pictures } = await writeObj(model, str(args.base) ?? name, encode);
    const mtlName = obj.match(/^mtllib (.+)$/m)![1];
    return { text: 'Written.', data: { main: new TextEncoder().encode(obj), side: { [mtlName]: new TextEncoder().encode(mtl), ...Object.fromEntries(pictures.map((p) => [p.name, p.bytes])) }, piece: id, name } };
  },
};

/** The parts of a model piece, as get_picture_info lists them. */
export function modelPartsInfo(m: Model) {
  const frames = partFrames(m);
  return m.parts.map((p) => {
    const F = frames.get(p.id)!;
    const at = frameApply(F, 0, 0, 0);
    return { id: p.id, name: p.name, faces: p.mesh.faces.length, color: toHex8(p.color), at: at.map((v) => Math.round(v * 10) / 10), parent: p.parent, mirror: p.mirror === true, painted: p.texture !== undefined };
  });
}
