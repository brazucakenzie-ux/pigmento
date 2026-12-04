/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { frameApply } from '@engine/anim/frames';
import { parseGltf } from '@engine/io/gltf';
import { parseObj, objMaterialFiles, mtlPictureFiles } from '@engine/io/obj';
import { buildModel, ModelImportError, type DecodedImage, type RawModel } from '@engine/io/modelImport';
import { faceNormal, type Mesh } from '@engine/model/mesh';
import { mergeFlatTriangles, weldPoints } from '@engine/model/mergeFaces';
import { partFrames, type Model } from '@engine/model/model';

const DIR = path.join(__dirname, '..', 'fixtures', 'models');
const file = (name: string) => new Uint8Array(readFileSync(path.join(DIR, name)));
const PICTURE = { w: 1280, h: 800 };
/** Pictures aren't decoded here: each stands in as a 128 px square of one colour. */
const decode = async (): Promise<DecodedImage> => ({ w: 128, h: 128, data: new Uint8ClampedArray(128 * 128 * 4).fill(200) });

/** Every edge used once each way. */
function closed(m: Mesh): boolean {
  const seen = new Map<string, number>();
  for (const f of m.faces) for (let i = 0; i < f.v.length; i++) seen.set(`${f.v[i]}>${f.v[(i + 1) % f.v.length]}`, (seen.get(`${f.v[i]}>${f.v[(i + 1) % f.v.length]}`) ?? 0) + 1);
  for (const [k, n] of seen) {
    const [a, b] = k.split('>');
    if (n !== 1 || seen.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}

/** Each part's box in the model, rounded to a tenth of a pixel. */
function boxes(m: Model): Record<string, number[]> {
  const frames = partFrames(m);
  const out: Record<string, number[]> = {};
  for (const p of m.parts) {
    const pts = p.mesh.points.map((q) => frameApply(frames.get(p.id)!, q[0], q[1], q[2]));
    const r = (v: number) => Math.round(v * 10) / 10 + 0;
    out[p.name] = [0, 1, 2].flatMap((k) => [r(Math.min(...pts.map((q) => q[k]))), r(Math.max(...pts.map((q) => q[k])))]);
  }
  return out;
}

const fromGlb = () => buildModel(parseGltf(file('house.glb')), PICTURE, decode);

describe('importing glTF', () => {
  it('reads a house made in Blender: its parts, which sits on which, their sizes (100 px a metre) and y down', async () => {
    const { model, scaled } = await fromGlb();
    expect(scaled).toBe(false);
    expect(model.parts.map((p) => p.name)).toEqual(['Body', 'Roof', 'Chimney', 'Sign']);
    const byName = Object.fromEntries(model.parts.map((p) => [p.name, p]));
    expect(byName.Chimney.parent).toBe(byName.Roof.id);
    const b = boxes(model);
    // The body 2 m square and 1.5 m high, standing on the ground (y = 0), up being −y.
    expect(b.Body).toEqual([-100, 100, -150, 0, -100, 100]);
    // The chimney where Blender had it: x 0.6 m, up 2.3 m, back 0.3 m (away from the viewer: +z).
    const c = b.Chimney;
    expect([(c[0] + c[1]) / 2, (c[2] + c[3]) / 2, (c[4] + c[5]) / 2]).toEqual([60, -230, 30]);
    // The sign on the front (towards the viewer: −z).
    expect(b.Sign[4]).toBeCloseTo(-101, 1);
    expect(b.Sign[5]).toBeCloseTo(-101, 1);
  });

  it('merges the triangles back into the polygons they came from, closed and facing out', async () => {
    const { model } = await fromGlb();
    const byName = Object.fromEntries(model.parts.map((p) => [p.name, p]));
    const body = byName.Body.mesh;
    expect(body.faces).toHaveLength(6);
    expect(body.faces.every((f) => f.v.length === 4)).toBe(true);
    expect(body.points).toHaveLength(8);
    expect(closed(body)).toBe(true);
    // Each face's normal points away from the body's middle (its own origin).
    for (const f of body.faces) {
      const n = faceNormal(body.points, f);
      const c = f.v.reduce((s, v) => [s[0] + body.points[v][0] / 4, s[1] + body.points[v][1] / 4, s[2] + body.points[v][2] / 4], [0, 0, 0]);
      expect(n[0] * c[0] + n[1] * c[1] + n[2] * c[2]).toBeGreaterThan(0);
    }
    // The roof: four triangles and a square base.
    expect(byName.Roof.mesh.faces.map((f) => f.v.length).sort()).toEqual([3, 3, 3, 3, 4]);
    expect(closed(byName.Roof.mesh)).toBe(true);
    expect(byName.Sign.mesh.faces).toHaveLength(1);
  });

  it('takes materials as colours (from linear) and a picture as the paint, the UVs on it', async () => {
    const { model } = await fromGlb();
    const byName = Object.fromEntries(model.parts.map((p) => [p.name, p]));
    // Blender's (0.6, 0.05, 0.04) linear is about (203, 63, 56) in sRGB.
    expect(byName.Body.color).toEqual({ r: 203, g: 63, b: 56, a: 255 });
    expect(byName.Roof.color).toEqual({ r: 63, g: 97, b: 188, a: 255 });
    expect(byName.Body.texture).toBeUndefined();
    const sign = byName.Sign;
    expect(sign.texture?.width).toBe(256);
    expect(sign.mesh.faces[0].uv).not.toBeNull();
    expect(sign.texture!.getPixel(100, 100)).toEqual({ r: 200, g: 200, b: 200, a: 200 });
  });

  it('reads the same house from a .gltf with its .bin and picture beside it', async () => {
    const files = new Map([['house-separate.bin', file('house-separate.bin')], ['sign.png', file('sign.png')]]);
    const { model } = await buildModel(parseGltf(file('house-separate.gltf'), files), PICTURE, decode);
    expect(boxes(model)).toEqual(boxes((await fromGlb()).model));
    expect(() => parseGltf(file('house-separate.gltf'))).toThrow(ModelImportError);
  });

  it('refuses what it can’t read, saying why', () => {
    const json = (j: object) => new TextEncoder().encode(JSON.stringify(j));
    const err = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e instanceof ModelImportError ? [e.key, e.params] : String(e);
      }
      return null;
    };
    expect(err(() => parseGltf(json({ asset: { version: '2.0' }, extensionsRequired: ['KHR_draco_mesh_compression'] })))).toEqual(['error.modelUnsupported', { feature: 'KHR_draco_mesh_compression' }]);
    expect(err(() => parseGltf(json({ asset: { version: '1.0' } })))).toEqual(['error.modelInvalid', { reason: 'not glTF 2.0' }]);
    expect(err(() => parseGltf(new TextEncoder().encode('hello')))).toEqual(['error.modelInvalid', { reason: 'not glTF' }]);
  });
});

describe('importing OBJ', () => {
  it('names its .mtl and pictures, and reads the same house: parts, places, colours and paint', async () => {
    const text = new TextDecoder().decode(file('house.obj'));
    expect(objMaterialFiles(text)).toEqual(['house.mtl']);
    expect(mtlPictureFiles(new TextDecoder().decode(file('house.mtl')))).toEqual(['sign.png']);
    const raw = parseObj(text, new Map([['house.mtl', file('house.mtl')], ['sign.png', file('sign.png')]]));
    const { model } = await buildModel(raw, PICTURE, decode);
    const glb = (await fromGlb()).model;
    expect(model.parts.map((p) => p.name)).toEqual(['Body', 'Roof', 'Chimney', 'Sign']);
    // OBJ has no parts on parts: the same places, each part on its own.
    const ours = boxes(model);
    for (const [name, box] of Object.entries(boxes(glb))) for (let k = 0; k < 6; k++) expect(ours[name][k]).toBeCloseTo(box[k], 0);
    const byName = Object.fromEntries(model.parts.map((p) => [p.name, p]));
    expect(byName.Body.color).toEqual(Object.fromEntries(glb.parts.map((p) => [p.name, p]))!.Body.color);
    expect(byName.Body.mesh.faces).toHaveLength(6);
    expect(byName.Sign.texture?.width).toBe(256);
  });
});

describe('the size and the limits', () => {
  const tri = (k: number): RawModel => ({
    parts: [{ name: 'T', parent: null, frame: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], points: [[0, 0, 0], [k, 0, 0], [0, k, 0]], faces: [{ v: [0, 1, 2], uv: null, material: -1 }] }],
    materials: [],
    images: [],
  });

  it('keeps 100 px a metre, scaling only a model that would be tiny or bigger than the picture', async () => {
    expect((await buildModel(tri(1), PICTURE, decode)).scaled).toBe(false);
    for (const k of [0.01, 50]) {
      const { model, scaled } = await buildModel(tri(k), PICTURE, decode);
      expect(scaled).toBe(true);
      const xs = model.parts[0].mesh.points.map((p) => p[0]);
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(400, 6);
    }
  });

  it('refuses a model with nothing to show, too many parts or too many triangles', async () => {
    const many = (n: number, faces: number): RawModel => ({ ...tri(1), parts: Array.from({ length: n }, () => ({ ...tri(1).parts[0], faces: Array.from({ length: faces }, () => ({ v: [0, 1, 2], uv: null, material: -1 })) })) });
    const key = async (r: RawModel) => buildModel(r, PICTURE, decode).then(() => null, (e: ModelImportError) => e.key);
    expect(await key({ parts: [], materials: [], images: [] })).toBe('error.modelEmpty');
    expect(await key(many(257, 1))).toBe('error.modelTooManyParts');
    expect(await key(many(2, 25_001))).toBe('error.modelTooManyTriangles');
  });
});

describe('tidying meshes from other apps', () => {
  const grid: Mesh = {
    // A 2 × 2 square of squares, each cut into two triangles, every corner repeated per triangle.
    points: [],
    faces: [],
  };
  const pts: [number, number, number][] = [];
  const faces: Mesh['faces'][number][] = [];
  for (let y = 0; y < 2; y++)
    for (let x = 0; x < 2; x++) {
      const at = (dx: number, dy: number) => pts.push([x + dx, y + dy, 0]) - 1;
      const [a, b, c, d] = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)];
      faces.push({ v: [a, d, c], uv: null, color: null }, { v: [a, c, b], uv: null, color: null });
    }
  Object.assign(grid, { points: pts, faces });

  it('makes points at one place one, and merges a flat square of triangles into one polygon', () => {
    const w = weldPoints(grid);
    expect(w.points).toHaveLength(9);
    const m = mergeFlatTriangles(w);
    expect(m.faces).toHaveLength(1);
    // Its outline: the square's eight edge points (the middle one isn't on it), wound as before.
    expect(m.faces[0].v).toHaveLength(8);
    expect(faceNormal(m.points, m.faces[0])[2]).toBeCloseTo(faceNormal(w.points, w.faces[0])[2], 9);
  });

  it('keeps triangles apart across a fold, a colour change, a seam in the UVs, or round a hole', () => {
    const w = weldPoints(grid);
    const RED = { r: 255, g: 0, b: 0, a: 255 };
    const coloured = { ...w, faces: w.faces.map((f, i) => (i < 2 ? { ...f, color: RED } : f)) };
    expect(mergeFlatTriangles(coloured).faces).toHaveLength(2);
    const folded = { ...w, points: w.points.map((p) => [p[0], p[1], p[0] > 1 ? p[0] - 1 : 0] as [number, number, number]) };
    expect(mergeFlatTriangles(folded).faces).toHaveLength(2);
    // UVs: the left half laid on one place, the right on another (a seam down the middle).
    const uv = (f: Mesh['faces'][number]) => f.v.map((v) => [w.points[v][0] / 4 + (f.v.some((x) => w.points[x][0] > 1) ? 0.5 : 0), w.points[v][1] / 4] as const);
    expect(mergeFlatTriangles({ ...w, faces: w.faces.map((f) => ({ ...f, uv: uv(f) })) }).faces).toHaveLength(2);
    // A ring (a square with the middle square out): left as triangles.
    const ring: Mesh = { points: [], faces: [] };
    const rp: [number, number, number][] = [];
    const rf: Mesh['faces'][number][] = [];
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 3; x++) {
        if (x === 1 && y === 1) continue;
        const at = (dx: number, dy: number) => rp.push([x + dx, y + dy, 0]) - 1;
        const [a, b, c, d] = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)];
        rf.push({ v: [a, d, c], uv: null, color: null }, { v: [a, c, b], uv: null, color: null });
      }
    Object.assign(ring, { points: rp, faces: rf });
    expect(mergeFlatTriangles(weldPoints(ring)).faces).toHaveLength(16);
  });
});
