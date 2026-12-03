import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { PaintDocument } from '@engine/doc/Document';
import { History } from '@engine/history/History';
import { AnimationController, type AnimHost } from '@engine/anim/AnimationController';
import { loadProject, saveProject, versionFor, type PngCodec } from '@engine/io/project';
import { buildShape, modelFromShape } from '@engine/model/library';
import { MAX_MODEL_TRIANGLES, type Model } from '@engine/model/model';
import { addProfilePart, keyPart, placePartAt, setPartPivot, setPartSpin } from '@engine/model/editor/partOps';
import { paintable } from '@engine/model/unwrap';

/** Version 6: 3D models, saved and opened again. */

const codec: PngCodec = {
  async encode(data, w, h) {
    const out = new Uint8Array(8 + data.length);
    new DataView(out.buffer).setUint32(0, w);
    new DataView(out.buffer).setUint32(4, h);
    out.set(data, 8);
    return out;
  },
  async decode(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { w: dv.getUint32(0), h: dv.getUint32(4), data: new Uint8ClampedArray(bytes.slice(8)) };
  },
};

const CLAY = { r: 188, g: 196, b: 214, a: 255 };
const RED = { r: 220, g: 30, b: 30, a: 255 };

/** A cone with a box sitting on it (moved, turned and stretched), one of its faces red and mapped, with ink. */
function model(): Model {
  const cone = modelFromShape('cone', { sides: 7, height: 240 }, CLAY, 'Cone');
  const box = buildShape('box', { width: 60, height: 40, depth: 30 });
  const faces = box.faces.map((f, i) => (i === 0 ? { ...f, color: RED, uv: f.v.map((_, k) => [k / 4, 1 - k / 4] as const) } : f));
  return {
    parts: [cone.parts[0], { id: 'lid', name: 'Lid', mesh: { points: box.points, faces }, color: CLAY, place: { position: [0, -140, 5], rotation: [0.1, 0.2, 0.3], scale: [1, 2, 1] }, parent: cone.parts[0].id, shape: null }],
    look: { outline: true, outlineColor: { r: 20, g: 10, b: 40, a: 255 }, outlineWidth: 2.5 },
  };
}

/** A picture with the model in it, turned, its pivot moved off its origin. */
function picture(m: Model = model()): PaintDocument {
  const doc = new PaintDocument({ width: 800, height: 600 });
  const host: AnimHost = { get doc() { return doc; }, history: new History(), commitLive: () => undefined, notify: () => undefined, animationChanged: () => undefined };
  const anim = new AnimationController(host);
  anim.namer = (n) => `Model ${n}`;
  const p = anim.addModel(m, doc.layers[0].id, { x: 400, y: 300 })!;
  anim.setKey(p.id, 10, { x: 500, turn: 1 });
  anim.setPivot(p.id, { x: p.pivot.x + 20, y: p.pivot.y - 10 });
  return doc;
}

type Json = { version: number; animation: { pieces: Record<string, unknown>[] } };

async function reopen(doc: PaintDocument): Promise<{ doc: PaintDocument; json: Json }> {
  const bytes = await saveProject(doc, codec);
  const json = JSON.parse(strFromU8(unzipSync(bytes)['document.json'])) as Json;
  return { doc: await loadProject(bytes, codec), json };
}

/** Save, change the model in document.json (and add pieces), and open it again. */
async function edited(change: (m: Record<string, unknown>, pieces: Record<string, unknown>[]) => void, doc = picture()): Promise<PaintDocument> {
  const files = unzipSync(await saveProject(doc, codec));
  const json = JSON.parse(strFromU8(files['document.json'])) as Json;
  change(json.animation.pieces[0].model as Record<string, unknown>, json.animation.pieces);
  files['document.json'] = strToU8(JSON.stringify(json));
  return loadProject(zipSync(files), codec);
}

describe('projects, version 6', () => {
  it('keep models: parts, meshes, colours, places, shapes and ink, with the piece’s moves and pivot', async () => {
    const doc = picture();
    expect(versionFor(doc)).toBe(6);
    const { doc: back, json } = await reopen(doc);
    expect(json.version).toBe(6);
    const [was, p] = [doc.pieces[0], back.pieces[0]];
    expect(p.model).toEqual(was.model);
    expect(p.model!.parts[1].mesh.faces[0]).toMatchObject({ color: RED, uv: [[0, 1], [0.25, 0.75], [0.5, 0.5], [0.75, 0.25]] });
    expect(p.model!.parts[0].shape).toEqual(was.model!.parts[0].shape);
    expect(p).toMatchObject({ kind: 'piece', pivot: was.pivot, home: was.home, shade: was.shade, drawings: null });
    expect(p.keyframes).toEqual(was.keyframes);
    // Its sheet is clear, the size of its front view.
    expect([p.src.width, p.src.height]).toEqual([was.src.width, was.src.height]);
    // Faces are written as lists of points, colours and UVs only when a part has them.
    const parts = (json.animation.pieces[0].model as { parts: Record<string, unknown>[] }).parts;
    expect(parts[0].faceColors).toBeUndefined();
    expect(parts[0].faceUvs).toBeUndefined();
    expect((parts[1].faceColors as unknown[]).length).toBe(6);
  });

  it('keeps parts made from outlines with their profiles', async () => {
    const m = model();
    const wing = addProfilePart(m, { kind: 'extrude', plane: 'zy', outline: [[0, 0], [80, 10], [80, 30], [0, 40]], depth: 6, bevel: 2, bevelSteps: 2 }, CLAY, 'Wing', [0, 0, 0]);
    wing.model = { ...wing.model, parts: wing.model.parts.map((p) => (p.id === wing.id ? { ...p, mirror: true } : p)) };
    const nose = addProfilePart(wing.model, { kind: 'spin', plane: 'xy', outline: [[0, -40], [20, 0], [0, 40]], axis: 'vertical', sides: 9, angle: Math.PI }, CLAY, 'Nose', [10, 0, 0]);
    nose.model = setPartSpin(setPartPivot(keyPart(placePartAt(keyPart(nose.model, nose.id, 0), nose.id, { position: [40, 5, 0], rotation: [0, 1, 0], scale: [1, 1, 1] }, 12, 12), nose.id, 12), nose.id, [0, 10, 0]), nose.id, { spin: 1.5, tilt: 0, turn: 0 });
    const doc = picture(nose.model);
    const { doc: back } = await reopen(doc);
    expect(back.pieces[0].model).toEqual(doc.pieces[0].model);
    expect(back.pieces[0].model!.parts.at(-1)!.profile).toMatchObject({ kind: 'spin', sides: 9, axis: 'vertical' });
    expect(back.pieces[0].model!.parts.at(-2)!.mirror).toBe(true);
    expect(back.pieces[0].model!.parts.at(-1)).toMatchObject({ pivot: [0, 10, 0], keys: [{ frame: 0 }, { frame: 12 }], spin: { keys: [{ spin: 1.5 }] } });
  });

  it('keeps parts’ paint (each texture once) with their UVs', async () => {
    const painted = paintable({ mesh: buildShape('box', { width: 60, height: 40, depth: 30 }) });
    painted.texture.fillRect({ x: 10, y: 20, w: 30, h: 5 }, RED);
    const m = model();
    const part = { ...m.parts[1], mesh: painted.mesh, texture: painted.texture };
    const back = await reopen(picture({ ...m, parts: [m.parts[0], part, { ...part, id: 'twin', name: 'Twin' }] }));
    const parts = back.doc.pieces[0].model!.parts;
    expect(parts[1].texture!.width).toBe(512);
    expect(parts[1].texture!.getPixel(15, 22)).toEqual(RED);
    expect(parts[1].texture!.getPixel(15, 30).a).toBe(0);
    expect(parts[1].mesh.faces.map((f) => f.uv)).toEqual(painted.mesh.faces.map((f) => f.uv));
    expect(parts[2].texture).toBe(parts[1].texture);
    expect(parts[0].texture).toBeUndefined();
  });

  it('is only written when there are models', () => {
    const doc = picture();
    doc.pieces = [];
    expect(versionFor(doc)).toBeLessThan(6);
  });

  it('refuses models that are broken or too big', async () => {
    const bad: [Promise<PaintDocument>, RegExp][] = [
      // A face naming a point the part doesn't have.
      [edited((m) => ((m.parts as { faces: number[][] }[])[0].faces[0] = [0, 1, 9999])), /face 0 names a point/],
      // Points not in threes.
      [edited((m) => (m.parts as { points: number[] }[])[0].points.push(1)), /aren’t in threes/],
      // A shape the library doesn't have.
      [edited((m) => ((m.parts as { shape: { id: string } }[])[0].shape.id = 'teapot')), /./],
      // Face colours that don't go with the faces.
      [edited((m) => ((m.parts as { faceColors: unknown[] }[])[1].faceColors = ['#ff0000ff'])), /face colours don’t match/],
      // Too many triangles in one model.
      [edited((m) => ((m.parts as { faces: number[][] }[])[0].faces = Array.from({ length: MAX_MODEL_TRIANGLES + 1 }, () => [0, 1, 2]))), /./],
      // Too many in the picture: five models of 49,000 triangles each.
      [
        edited((m, pieces) => {
        const part = (m.parts as { faces: number[][] }[])[0];
        part.faces = Array.from({ length: 49_000 }, () => [0, 1, 2]);
        (m.parts as unknown[]).length = 1;
        for (let i = 1; i < 5; i++) pieces.push({ ...pieces[0], id: `copy${i}` });
        }),
        /Too many triangles/,
      ],
    ];
    for (const [b, why] of bad) await expect(b).rejects.toMatchObject({ key: 'error.projectInvalid', message: expect.stringMatching(why) });
  });

  it('takes duplicate part ids, keeping the first and giving the others fresh ones', async () => {
    const back = await edited((m) => ((m.parts as { id: string }[])[1].id = (m.parts as { id: string }[])[0].id));
    const ids = back.pieces[0].model!.parts.map((p) => p.id);
    expect(new Set(ids).size).toBe(2);
  });
});
