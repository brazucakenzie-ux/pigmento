import { describe, expect, it } from 'vitest';
import { buildShape } from '@engine/model/library';
import { faceArea, faceNormal, triangulateFace, type Mesh } from '@engine/model/mesh';
import { deleteElements, extrudeFaces, insetFaces, knife, loopCut, triangulateFaces } from '@engine/model/meshOps';
import { edgeBetween, movePoints } from '@engine/model/meshEdit';
import { carryPaint, chartsOf, layOut, paintable, resizeTexture, texelDensity, texturePad, triangleTexels, unwrapMesh } from '@engine/model/unwrap';
import { setTextureSize } from '@engine/model/editor/partOps';
import { Surface } from '@engine/raster/Surface';
import type { Model } from '@engine/model/model';

const SIZE = 512;
const RED = [200, 20, 30, 255];
const box = (w = 100, h = 60, d = 40) => buildShape('box', { width: w, height: h, depth: d });
const faceWhere = (m: Mesh, test: (n: readonly number[]) => boolean) => m.faces.findIndex((f) => test(faceNormal(m.points, f)));
const front = (m: Mesh) => faceWhere(m, (n) => n[2] < -0.99);
const top = (m: Mesh) => faceWhere(m, (n) => n[1] < -0.99);

/** Which face covers each texel (−1: none), failing on texels two faces cover. */
function coverage(m: Mesh, size: number): Int32Array {
  const who = new Int32Array(size * size).fill(-1);
  m.faces.forEach((f, i) => {
    for (const [a, b, c] of triangulateFace(m.points, f)) {
      const uv = (k: number) => [f.uv![k][0] * size, f.uv![k][1] * size] as const;
      triangleTexels(uv(a), uv(b), uv(c), size, 0, (x, y) => {
        const t = y * size + x;
        // Texels on an edge two triangles share are fine; on another face's, not.
        if (who[t] >= 0 && who[t] !== i) throw new Error(`faces ${who[t]} and ${i} share texel ${x}, ${y}`);
        who[t] = i;
      });
    }
  });
  return who;
}

/** A texture with one face painted solid. */
function paintFace(m: Mesh, face: number, size: number, rgba = RED): Surface {
  const buf = new Uint8ClampedArray(size * size * 4);
  const f = m.faces[face];
  for (const [a, b, c] of triangulateFace(m.points, f)) {
    const uv = (k: number) => [f.uv![k][0] * size, f.uv![k][1] * size] as const;
    triangleTexels(uv(a), uv(b), uv(c), size, texturePad(size), (x, y) => buf.set(rgba, (y * size + x) * 4));
  }
  return Surface.fromRGBA(size, size, buf);
}

/** The paint at a face's middle. */
function paintAt(m: Mesh, face: number, tex: Surface): number[] {
  const f = m.faces[face];
  const [i0, i1, i2] = triangulateFace(m.points, f)[0];
  const u = (f.uv![i0][0] + f.uv![i1][0] + f.uv![i2][0]) / 3;
  const v = (f.uv![i0][1] + f.uv![i1][1] + f.uv![i2][1]) / 3;
  const c = tex.getPixel(Math.floor(u * tex.width), Math.floor(v * tex.width));
  return [c.r, c.g, c.b, c.a];
}

/** Each face's texels for each unit of its area. */
const ratios = (m: Mesh, size: number) =>
  m.faces.map((f) => {
    let a = 0;
    for (let k = 1; k < f.uv!.length - 1; k++) a += ((f.uv![k][0] - f.uv![0][0]) * (f.uv![k + 1][1] - f.uv![0][1]) - (f.uv![k][1] - f.uv![0][1]) * (f.uv![k + 1][0] - f.uv![0][0])) / 2;
    return (Math.abs(a) * size * size) / faceArea(m.points, f);
  });

describe('unwrapping', () => {
  it('lays a box’s faces out flat, apart, inside the texture, all at one scale', () => {
    const m = unwrapMesh(box(), SIZE);
    expect(m.faces.every((f) => f.uv && f.uv.every(([u, v]) => u >= 0 && u <= 1 && v >= 0 && v <= 1))).toBe(true);
    expect(chartsOf(m, m.faces.map((_, i) => i))).toHaveLength(6);
    coverage(m, SIZE);
    const r = ratios(m, SIZE);
    for (const x of r) expect(x / r[0]).toBeCloseTo(1, 6);
    // The texture is used well: over half of it.
    expect(m.faces.reduce((s, f) => s + faceArea(m.points, f), 0) * r[0]).toBeGreaterThan(0.5 * SIZE * SIZE);
  });

  it('keeps upright faces upright and nothing mirrored', () => {
    const m = unwrapMesh(box(), SIZE);
    const f = m.faces[front(m)];
    // Seen from the front, right is right and down is down.
    for (let i = 0; i < f.v.length; i++)
      for (let j = 0; j < f.v.length; j++) {
        const [p, q] = [m.points[f.v[i]], m.points[f.v[j]]];
        if (p[0] < q[0]) expect(f.uv![i][0]).toBeLessThan(f.uv![j][0]);
        if (p[1] < q[1]) expect(f.uv![i][1]).toBeLessThan(f.uv![j][1]);
      }
    // Every face's UVs go round the same way as its corners seen from outside (anticlockwise, y down).
    for (const g of m.faces) {
      let s = 0;
      for (let k = 0; k < g.uv!.length; k++) {
        const [a, b] = [g.uv![k], g.uv![(k + 1) % g.uv!.length]];
        s += a[0] * b[1] - b[0] * a[1];
      }
      expect(s).toBeLessThan(0);
    }
  });

  it('gathers faces that face within 60° of each other, and keeps charts apart by the room round them', () => {
    const can = unwrapMesh(buildShape('cylinder', { sides: 8 }), SIZE);
    coverage(can, SIZE);
    const charts = chartsOf(can, can.faces.map((_, i) => i));
    // Ends alone; the sides (45° apart) in threes and the rest.
    expect(charts.length).toBeGreaterThan(3);
    expect(charts.length).toBeLessThan(8);
    const ball = unwrapMesh(buildShape('sphere', { sides: 12, rings: 8 }), SIZE);
    coverage(ball, SIZE);
    // Boxes round each chart's texels: never nearer each other than twice the room round them.
    const pad = texturePad(SIZE);
    const boxes = chartsOf(ball, ball.faces.map((_, i) => i)).map((c) => {
      const uvs = c.faces.flatMap((f) => ball.faces[f].uv!.map(([u, v]) => [u * SIZE, v * SIZE]));
      return [Math.min(...uvs.map((p) => p[0])), Math.min(...uvs.map((p) => p[1])), Math.max(...uvs.map((p) => p[0])), Math.max(...uvs.map((p) => p[1]))];
    });
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        const gap = Math.max(b[0] - a[2], a[0] - b[2], b[1] - a[3], a[1] - b[3]);
        expect(gap).toBeGreaterThanOrEqual(2 * pad - 1e-6);
      }
  });

  it('paints the room round a triangle with its edge’s weights', () => {
    const seen: [number, number, boolean][] = [];
    triangleTexels([10, 10], [20, 10], [10, 20], 64, 2, (x, y, w0, w1, w2, inside) => {
      expect(w0 + w1 + w2).toBeCloseTo(1, 9);
      expect(Math.min(w0, w1, w2)).toBeGreaterThanOrEqual(-1e-9);
      seen.push([x, y, inside]);
    });
    expect(seen.some(([x, y, inside]) => x === 12 && y === 12 && inside)).toBe(true);
    expect(seen.some(([x, y, inside]) => x === 12 && y === 8 && !inside)).toBe(true);
    expect(seen.some(([x, y]) => x === 12 && y === 6)).toBe(false);
  });
});

describe('keeping paint through edits', () => {
  const painted = () => {
    const mesh = unwrapMesh(box(), SIZE);
    return { mesh, texture: paintFace(mesh, front(mesh), SIZE) };
  };

  it('leaves a part never painted as it comes', () => {
    const b = box();
    const next = box(120);
    expect(carryPaint({ mesh: b }, next)).toEqual({ mesh: next });
  });

  it('keeps UVs and paint where faces only moved, or the shape was made again at new sizes', () => {
    const p = painted();
    const moved = movePoints(p.mesh, [p.mesh.faces[front(p.mesh)].v[0]], [1, 0, 0, -5, 0, 1, 0, -5, 0, 0, 1, 0], false);
    const a = carryPaint(p, moved);
    expect(a.mesh.faces.map((f) => f.uv)).toEqual(p.mesh.faces.map((f) => f.uv));
    expect(a.texture).toBe(p.texture);
    const bigger = carryPaint(p, box(160, 60, 40));
    expect(bigger.mesh.faces.map((f) => f.uv)).toEqual(p.mesh.faces.map((f) => f.uv));
    expect(paintAt(bigger.mesh, front(bigger.mesh), bigger.texture!)).toEqual(RED);
  });

  it('gives faces cut from a painted face its paint (knife, loop cut, inset, triangulate)', () => {
    const p = painted();
    const f = front(p.mesh);
    const t = p.mesh.faces[f].v;
    const cut = carryPaint(p, knife(p.mesh, 'points', [t[0], t[2]])!.mesh);
    const halves = cut.mesh.faces.flatMap((g, i) => (faceNormal(cut.mesh.points, g)[2] < -0.99 ? [i] : []));
    expect(halves).toHaveLength(2);
    for (const i of halves) expect(paintAt(cut.mesh, i, cut.texture!)).toEqual(RED);
    const e = edgeBetween(p.mesh, t[0], t[1]);
    const loop = carryPaint(p, loopCut(p.mesh, e, 2)!.mesh);
    const strips = loop.mesh.faces.flatMap((g, i) => (faceNormal(loop.mesh.points, g)[2] < -0.99 ? [i] : []));
    expect(strips).toHaveLength(3);
    for (const i of strips) expect(paintAt(loop.mesh, i, loop.texture!)).toEqual(RED);
    const inset = carryPaint(p, insetFaces(p.mesh, 'faces', [f], 8)!.mesh);
    const ring = inset.mesh.faces.flatMap((g, i) => (faceNormal(inset.mesh.points, g)[2] < -0.99 ? [i] : []));
    expect(ring).toHaveLength(5);
    for (const i of ring) expect(paintAt(inset.mesh, i, inset.texture!)).toEqual(RED);
    const tri = carryPaint(p, triangulateFaces(p.mesh, 'faces', [f])!.mesh);
    for (const g of tri.mesh.faces.flatMap((g, i) => (faceNormal(tri.mesh.points, g)[2] < -0.99 ? [i] : []))) expect(paintAt(tri.mesh, g, tri.texture!)).toEqual(RED);
    // Unpainted faces stay clear.
    expect(paintAt(tri.mesh, top(tri.mesh), tri.texture!)[3]).toBe(0);
  });

  it('fits new faces (an extrusion’s walls) into the room left, the rest staying where they were', () => {
    const p = painted();
    const r = extrudeFaces(p.mesh, 'faces', [front(p.mesh)], 30)!;
    const out = carryPaint(p, r.mesh);
    expect(out.mesh.faces.every((f) => f.uv)).toBe(true);
    coverage(out.mesh, SIZE);
    // The pulled-out face kept its UVs and paint; every face that was there kept its UVs.
    expect(paintAt(out.mesh, r.ids[0], out.texture!)).toEqual(RED);
    const kept = new Set(p.mesh.faces.map((f) => JSON.stringify(f.uv)));
    expect(out.mesh.faces.filter((f) => kept.has(JSON.stringify(f.uv)))).toHaveLength(6);
    // The walls at the same scale as the rest.
    const d = texelDensity(p.mesh, SIZE);
    expect(texelDensity(out.mesh, SIZE) / d).toBeGreaterThan(0.24);
    // The painted texture otherwise unchanged, and the one before untouched.
    expect(paintFace(p.mesh, front(p.mesh), SIZE).toRGBA()).toEqual(p.texture.toRGBA());
  });

  it('clears old paint where new faces go, and lays everything out again (paint moved with it) when there’s no room', () => {
    // A deleted painted face's room taken by new faces: no paint on them.
    const p = painted();
    const gone = carryPaint(p, deleteElements(p.mesh, 'faces', [front(p.mesh)])!.mesh);
    expect(gone.mesh.faces.every((f) => f.uv)).toBe(true);
    // A face filling the whole texture: no room for the others, so all of it is laid out again.
    const b = box();
    const f = front(b);
    const full: Mesh = { points: b.points, faces: b.faces.map((g, i) => (i === f ? { ...g, uv: [[0, 0], [1, 0], [1, 1], [0, 1]] as const } : g)) };
    const solid = Surface.fromRGBA(SIZE, SIZE, new Uint8ClampedArray(SIZE * SIZE * 4).fill(255));
    solid.fillRect({ x: 0, y: 0, w: SIZE, h: SIZE }, { r: RED[0], g: RED[1], b: RED[2], a: 255 });
    const again = layOut(full, solid);
    expect(again.mesh.faces.every((g) => g.uv)).toBe(true);
    coverage(again.mesh, SIZE);
    expect(paintAt(again.mesh, f, again.texture)).toEqual(RED);
    expect(paintAt(again.mesh, top(again.mesh), again.texture)[3]).toBe(0);
  });

  it('makes a part paintable, and its texture another size with the paint scaled', () => {
    const b = paintable({ mesh: box() });
    expect(b.texture.width).toBe(512);
    expect(b.mesh.faces.every((f) => f.uv)).toBe(true);
    const p = painted();
    const small = resizeTexture(p.texture, 256);
    expect(small.width).toBe(256);
    expect(paintAt(p.mesh, front(p.mesh), small)).toEqual(RED);
    const big = resizeTexture(p.texture, 1024);
    expect(paintAt(p.mesh, front(p.mesh), big)).toEqual(RED);
    const model: Model = { parts: [{ id: 'a', name: 'Box', mesh: p.mesh, color: { r: 1, g: 2, b: 3, a: 255 }, place: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, parent: null, texture: p.texture }], look: { outline: false, outlineColor: { r: 0, g: 0, b: 0, a: 255 }, outlineWidth: 2 } };
    const sized = setTextureSize(model, 'a', 2048).parts[0];
    expect(sized.texture!.width).toBe(2048);
    expect(paintAt(sized.mesh, front(sized.mesh), sized.texture!)).toEqual(RED);
    expect(setTextureSize(model, 'a', 512)).toEqual(model);
  });
});
