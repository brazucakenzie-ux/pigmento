import { describe, expect, it } from 'vitest';
import { frameApply } from '@engine/anim/frames';
import type { Vec3 } from '@engine/anim/space';
import { face, faceArea, faceNormal, meshBounds, meshProblem, meshTriangles, transformMesh, triangulateFace, type Mesh } from '@engine/model/mesh';
import { DEFAULT_LOOK, HOME_PLACE, modelBounds, modelTriangles, partFrame, partFrames, type Model, type Part } from '@engine/model/model';

const close = (a: readonly number[], b: readonly number[], eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < eps);

/** A cube from -1 to 1, its faces wound so their normals point out. */
const CUBE: Mesh = {
  points: [
    [-1, -1, -1],
    [1, -1, -1],
    [1, 1, -1],
    [-1, 1, -1],
    [-1, -1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-1, 1, 1],
  ],
  faces: [
    face(0, 3, 2, 1), // front (z = -1, facing the viewer)
    face(4, 5, 6, 7), // back
    face(0, 1, 5, 4), // top (y = -1)
    face(3, 7, 6, 2), // bottom
    face(0, 4, 7, 3), // left
    face(1, 2, 6, 5), // right
  ],
};

const part = (id: string, mesh: Mesh, place = HOME_PLACE, parent: string | null = null): Part => ({ id, name: id, mesh, color: { r: 200, g: 60, b: 60, a: 255 }, place, parent });

describe('meshes', () => {
  it('give each face an outward normal, wound anticlockwise on screen as seen from outside', () => {
    const normals = CUBE.faces.map((f) => faceNormal(CUBE.points, f));
    expect(normals).toEqual([
      [0, 0, -1],
      [0, 0, 1],
      [0, -1, 0],
      [0, 1, 0],
      [-1, 0, 0],
      [1, 0, 0],
    ]);
    expect(faceArea(CUBE.points, CUBE.faces[0])).toBeCloseTo(4, 12);
  });

  it('cut concave faces into triangles that cover them exactly, keeping their winding', () => {
    // An L, flat on the canvas, wound to face the viewer.
    const points: Vec3[] = [
      [0, 0, 0],
      [0, 3, 0],
      [3, 3, 0],
      [3, 2, 0],
      [1, 2, 0],
      [1, 0, 0],
    ];
    const L = face(0, 1, 2, 3, 4, 5);
    const n = faceNormal(points, L);
    const tris = triangulateFace(points, L);
    expect(tris).toHaveLength(4);
    let area = 0;
    for (const [a, b, c] of tris) {
      const t = face(L.v[a], L.v[b], L.v[c]);
      area += faceArea(points, t);
      expect(close(faceNormal(points, t), n)).toBe(true);
    }
    expect(area).toBeCloseTo(faceArea(points, L), 9);
    expect(faceArea(points, L)).toBeCloseTo(5, 9);
  });

  it('count triangles, find their bounds, and say what’s wrong with a broken one', () => {
    expect(meshTriangles(CUBE)).toBe(12);
    expect(meshBounds(CUBE)).toEqual({ min: [-1, -1, -1], max: [1, 1, 1] });
    expect(meshProblem(CUBE)).toBeNull();
    expect(meshProblem({ points: CUBE.points, faces: [face(0, 1)] })).toMatch(/fewer than 3/);
    expect(meshProblem({ points: CUBE.points, faces: [face(0, 1, 9)] })).toMatch(/doesn’t have/);
    expect(meshProblem({ points: CUBE.points, faces: [face(0, 1, 1)] })).toMatch(/twice/);
  });

  it('keep their outsides out when mirrored', () => {
    const mirrored = transformMesh(CUBE, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
    const right = mirrored.faces.map((f) => faceNormal(mirrored.points, f));
    // The cube's front still faces the viewer, and its old left side is now on the right, facing right.
    expect(right[0]).toEqual([0, 0, -1]);
    expect(right[4]).toEqual([1, 0, 0]);
  });
});

describe('models', () => {
  it('place a part: spun in its plane, then tilted (top back), then turned (right side back), as a piece', () => {
    const spun = partFrame({ ...HOME_PLACE, rotation: [0, 0, Math.PI / 2] });
    expect(close(frameApply(spun, 1, 0, 0), [0, 1, 0])).toBe(true);
    const tilted = partFrame({ ...HOME_PLACE, rotation: [Math.PI / 2, 0, 0] });
    expect(close(frameApply(tilted, 0, -1, 0), [0, 0, 1])).toBe(true);
    const turned = partFrame({ ...HOME_PLACE, rotation: [0, Math.PI / 2, 0] });
    expect(close(frameApply(turned, 1, 0, 0), [0, 0, 1])).toBe(true);
    const moved = partFrame({ position: [10, 20, 30], rotation: [0, 0, 0], scale: [2, 3, 4] });
    expect(frameApply(moved, 1, 1, 1)).toEqual([12, 23, 34]);
  });

  it('chain parts on parts, so a propeller moves with what it’s on', () => {
    const model: Model = {
      parts: [part('body', CUBE, { ...HOME_PLACE, position: [100, 0, 0], rotation: [0, 0, Math.PI / 2] }), part('prop', CUBE, { ...HOME_PLACE, position: [10, 0, 0] }, 'body')],
      look: DEFAULT_LOOK,
    };
    const frames = partFrames(model);
    expect(close(frameApply(frames.get('prop')!, 0, 0, 0), [100, 10, 0])).toBe(true);
    expect(modelTriangles(model)).toBe(24);
    const b = modelBounds(model)!;
    expect(close(b.min, [99, -1, -1])).toBe(true);
    expect(close(b.max, [101, 11, 1])).toBe(true);
  });

  it('stay safe from a loop of parents', () => {
    const model: Model = { parts: [part('a', CUBE, HOME_PLACE, 'b'), part('b', CUBE, HOME_PLACE, 'a')], look: DEFAULT_LOOK };
    expect(partFrames(model).size).toBe(2);
  });
});
