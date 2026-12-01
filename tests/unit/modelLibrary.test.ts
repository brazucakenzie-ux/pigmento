import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@engine/anim/space';
import { buildShape, MODEL_SHAPES, modelShape, shapeParams, type ModelShapeId } from '@engine/model/library';
import { faceCentre, faceNormal, meshBounds, meshProblem, meshTriangles, type Mesh } from '@engine/model/mesh';

/** Every edge is shared by exactly two faces, running opposite ways (closed, and wound one way). */
function closedAndWoundOneWay(m: Mesh): boolean {
  const seen = new Map<string, number>();
  for (const f of m.faces) {
    for (let i = 0; i < f.v.length; i++) {
      const key = `${f.v[i]}>${f.v[(i + 1) % f.v.length]}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  for (const [key, n] of seen) {
    const [a, b] = key.split('>');
    if (n !== 1 || seen.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const TRIANGLES: Record<ModelShapeId, number> = { box: 12, wedge: 8, pyramid: 6, prism: 20, cylinder: 44, cone: 22, sphere: 120, torus: 256, plane: 2 };

describe('the 3D shape library', () => {
  for (const def of MODEL_SHAPES) {
    it(`makes a sound ${def.id}: closed, facing out, its size, and its triangles`, () => {
      const p = shapeParams(def);
      const m = def.build(p);
      expect(meshProblem(m)).toBeNull();
      expect(meshTriangles(m)).toBe(TRIANGLES[def.id]);
      const b = meshBounds(m)!;
      const want: Vec3 = [p.width, p.height ?? 0, p.depth];
      for (let k = 0; k < 3; k++) expect(b.max[k] - b.min[k]).toBeCloseTo(want[k], 6);
      // Centred on its pivot.
      for (let k = 0; k < 3; k++) expect(b.max[k] + b.min[k]).toBeCloseTo(0, 6);
      if (def.id === 'plane') {
        expect(faceNormal(m.points, m.faces[0])).toEqual([0, -1, 0]);
        return;
      }
      expect(closedAndWoundOneWay(m)).toBe(true);
      for (const f of m.faces) {
        const c = faceCentre(m.points, f);
        const n = faceNormal(m.points, f);
        // Out from the middle of its points (inside a solid that's convex).
        let inside: Vec3 = [0, 1, 2].map((k) => m.points.reduce((t, q) => t + q[k], 0) / m.points.length) as Vec3;
        if (def.id === 'torus') {
          // The middle line of its tube, nearest the face.
          const a = Math.atan2(c[2], c[0]);
          const r = (p.width - p.height) / 2;
          inside = [r * Math.cos(a), 0, r * Math.sin(a)];
        }
        expect(dot(n, [c[0] - inside[0], c[1] - inside[1], c[2] - inside[2]])).toBeGreaterThan(0);
      }
    });
  }

  it('stands round shapes upright, the top up (-y)', () => {
    const cone = buildShape('cone', { width: 100, height: 200, depth: 100 });
    const top = cone.points.reduce((a, q) => (q[1] < a[1] ? q : a));
    expect(top[1]).toBeCloseTo(-100, 6);
    expect(Math.hypot(top[0], top[2])).toBeCloseTo(0, 6);
    const pyramid = buildShape('pyramid', { width: 100, height: 100, depth: 100, sides: 4 });
    // A square pyramid's base fills its width exactly, its edges lined up with the axes.
    const base = pyramid.points.filter((q) => q[1] > 0);
    expect(base.map((q) => [Math.round(q[0]), Math.round(q[2])]).sort()).toEqual([
      [-50, -50],
      [-50, 50],
      [50, -50],
      [50, 50],
    ]);
  });

  it('keeps settings in range and counts whole', () => {
    const def = modelShape('cylinder')!;
    expect(shapeParams(def, { sides: 100, width: -5, height: 7.4 })).toMatchObject({ sides: 32, width: 1, height: 7.4 });
    expect(shapeParams(def, { sides: 5.6 }).sides).toBe(6);
    expect(buildShape('cylinder', { sides: 5 }).points).toHaveLength(10);
    expect(() => buildShape('nope' as ModelShapeId)).toThrow();
  });
});
