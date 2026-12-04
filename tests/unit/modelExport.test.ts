/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import validator from 'gltf-validator';
import { frameApply } from '@engine/anim/frames';
import { parseGltf } from '@engine/io/gltf';
import { parseObj } from '@engine/io/obj';
import { buildModel, type DecodedImage, type RawImage } from '@engine/io/modelImport';
import { writeGlb, writeObj, bakedTexture } from '@engine/io/modelExport';
import { buildShape, modelFromShape } from '@engine/model/library';
import { partFrames, type Model, type Part } from '@engine/model/model';
import { paintable } from '@engine/model/unwrap';
import { colorFaces } from '@engine/model/meshOps';

const RED = { r: 215, g: 38, b: 61, a: 255 };
const BLUE = { r: 30, g: 136, b: 229, a: 255 };
const BLACK = { r: 16, g: 16, b: 24, a: 255 };
const PICTURE = { w: 1280, h: 800 };

/** Pictures kept as they are (size, then RGBA): lossless, so paint comes back exactly. */
const fakeEncode = async (data: Uint8ClampedArray, w: number, h: number) => {
  const out = new Uint8Array(8 + data.length);
  new DataView(out.buffer).setUint32(0, w);
  new DataView(out.buffer).setUint32(4, h);
  out.set(data, 8);
  return out;
};
const fakeDecode = async (img: RawImage): Promise<DecodedImage> => {
  const b = img.bytes!;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { w: dv.getUint32(0), h: dv.getUint32(4), data: new Uint8ClampedArray(b.slice(8)) };
};

/** A real PNG (for the validator), unfiltered rows, deflated. */
function png(data: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Uint8Array) => {
    let c = 0xffffffff;
    for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, body: Uint8Array) => {
    const out = new Uint8Array(12 + body.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, body.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(body, 8);
    dv.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, w);
  new DataView(ihdr.buffer).setUint32(4, h);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = new Uint8Array(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) raw.set(data.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A plane-ish model: a body (one face black), a mirrored wing, a propeller on the body turning about a pivot, a painted fin; ink on. */
function plane(): Model {
  const body = modelFromShape('cylinder', { width: 60, height: 60, depth: 200, sides: 8 }, RED, 'Body').parts[0];
  const wing: Part = { id: 'wing', name: 'Wing', mesh: buildShape('box', { width: 120, height: 6, depth: 50 }), color: BLUE, place: { position: [90, 10, 0], rotation: [0, 0.2, 0], scale: [1, 1, 1] }, parent: null, mirror: true };
  const prop: Part = { id: 'prop', name: 'Propeller', mesh: buildShape('box', { width: 100, height: 8, depth: 4 }), color: BLACK, place: { position: [0, 0, -110], rotation: [0, 0, 0.4], scale: [1, 1.5, 1] }, parent: body.id, pivot: [5, 2, 0] };
  const fin = paintable({ mesh: buildShape('box', { width: 6, height: 50, depth: 40 }) });
  fin.texture.fillRect({ x: 20, y: 30, w: 60, h: 20 }, { r: 250, g: 250, b: 250, a: 255 });
  const finPart: Part = { id: 'fin', name: 'Fin', mesh: fin.mesh, color: RED, place: { position: [0, -45, 80], rotation: [0, 0, 0], scale: [1, 1, 1] }, parent: null, texture: fin.texture };
  return {
    parts: [{ ...body, mesh: colorFaces(body.mesh, [0], BLACK) }, wing, prop, finPart],
    look: { outline: true, outlineColor: { r: 20, g: 10, b: 40, a: 255 }, outlineWidth: 2.5 },
  };
}

/** Every part's points where its frames put them (sorted), to compare. */
function world(m: Model): Record<string, number[][]> {
  const frames = partFrames(m);
  return Object.fromEntries(m.parts.map((p) => [p.name, p.mesh.points.map((q) => frameApply(frames.get(p.id)!, q[0], q[1], q[2])).map((q) => q.map((v) => Math.round(v * 100) / 100 + 0)).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])]));
}

describe('exporting glTF', () => {
  it('comes back into Pigmento as it was: parts, parents, pivots, mirrors, colours, faces, paint and ink', async () => {
    const m = plane();
    const glb = await writeGlb(m, fakeEncode);
    const { model: back, scaled } = await buildModel(parseGltf(glb), PICTURE, fakeDecode);
    expect(scaled).toBe(false);
    expect(back.parts.map((p) => p.name)).toEqual(['Body', 'Wing', 'Propeller', 'Fin']);
    const byName = Object.fromEntries(back.parts.map((p) => [p.name, p]));
    expect(byName.Propeller.parent).toBe(byName.Body.id);
    expect(byName.Wing.mirror).toBe(true);
    expect(byName.Propeller.pivot!.map((v) => Math.round(v * 1e4) / 1e4 + 0)).toEqual([5, 2, 0]);
    for (const p of m.parts) {
      const q = byName[p.name];
      expect(q.color).toEqual(p.color);
      // The same faces (as polygons again) with the same colours.
      expect(q.mesh.faces.map((f) => f.v.length).sort()).toEqual(p.mesh.faces.map((f) => f.v.length).sort());
      expect(q.mesh.faces.filter((f) => f.color).map((f) => f.color)).toEqual(p.mesh.faces.filter((f) => f.color).map((f) => f.color));
    }
    const a = world(m);
    const b = world(back);
    for (const name of Object.keys(a)) {
      expect(b[name]).toHaveLength(a[name].length);
      a[name].forEach((p, i) => p.forEach((v, k) => expect(b[name][i][k]).toBeCloseTo(v, 1)));
    }
    // The paint itself, texel for texel, and the ink.
    expect(byName.Fin.texture!.toRGBA()).toEqual(m.parts[3].texture!.toRGBA());
    expect(back.look).toEqual(m.look);
  });

  it('gives other apps the faces’ colours under the paint, and passes the Khronos glTF Validator', async () => {
    const m = plane();
    const baked = bakedTexture(m.parts[3])!;
    // Where the fin isn't painted, its colour; where it is, the paint.
    const at = (x: number, y: number) => [...baked.data.subarray((y * baked.size + x) * 4, (y * baked.size + x) * 4 + 4)];
    expect(at(25, 35)).toEqual([250, 250, 250, 255]);
    const glb = await writeGlb(m, async (d, w, h) => png(d, w, h));
    const report = await validator.validateBytes(glb);
    const problems = report.issues.messages.filter((x: { severity: number }) => x.severity <= 1);
    expect(problems).toEqual([]);
    expect(report.issues.numErrors).toBe(0);
    expect(report.info.totalVertexCount).toBeGreaterThan(0);
  });
});

describe('exporting OBJ', () => {
  it('writes parts, colours and the pictures other apps need, and reads back the same shapes and colours', async () => {
    const m = plane();
    const { obj, mtl, pictures } = await writeObj(m, 'my plane', fakeEncode);
    expect(obj).toContain('mtllib my_plane.mtl');
    expect(pictures.map((p) => p.name)).toEqual(['my_plane-4.png']);
    expect(mtl).toContain('map_Kd my_plane-4.png');
    const files = new Map<string, Uint8Array>([['my_plane.mtl', new TextEncoder().encode(mtl)], ...pictures.map((p) => [p.name, p.bytes] as [string, Uint8Array])]);
    const { model: back } = await buildModel(parseObj(obj, files), PICTURE, fakeDecode);
    // The mirrored wing's copy is a part of its own.
    expect(back.parts.map((p) => p.name)).toEqual(['Body', 'Wing', 'Wing_mirror', 'Propeller', 'Fin']);
    const byName = Object.fromEntries(back.parts.map((p) => [p.name, p]));
    const close = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) <= 3;
    expect(close(byName.Body.color, RED)).toBe(true);
    expect(close(byName.Wing.color, BLUE)).toBe(true);
    expect(byName.Fin.texture?.width).toBe(512);
    const a = world(m);
    const b = world(back);
    for (const name of ['Body', 'Wing', 'Propeller', 'Fin']) a[name].forEach((p, i) => p.forEach((v, k) => expect(b[name][i][k]).toBeCloseTo(v, 1)));
  });
});
