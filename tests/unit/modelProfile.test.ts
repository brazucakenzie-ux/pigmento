import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@engine/anim/space';
import { faceCentre, faceNormal, meshBounds, meshProblem, type Mesh } from '@engine/model/mesh';
import { extrudeMesh, profileMesh, profileProblem, spinMesh, type PartProfile } from '@engine/model/profile';

/** Every edge is shared by exactly two faces, going opposite ways (a closed, consistently wound surface). */
function closedAndConsistent(m: Mesh): boolean {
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

/** Each face points away from point `mid` (true of convex solids). */
function facesOut(m: Mesh, mid: Vec3): boolean {
  return m.faces.every((f) => {
    const c = faceCentre(m.points, f);
    const n = faceNormal(m.points, f);
    return n[0] * (c[0] - mid[0]) + n[1] * (c[1] - mid[1]) + n[2] * (c[2] - mid[2]) > 0;
  });
}

const square: [number, number][] = [
  [-50, -30],
  [50, -30],
  [50, 30],
  [-50, 30],
];

describe('extruding an outline', () => {
  it('makes a closed solid as thick as asked, its faces out, whichever way the outline goes', () => {
    for (const outline of [square, [...square].reverse()]) {
      const m = extrudeMesh(outline, 20, 0, 1);
      expect(meshProblem(m)).toBeNull();
      expect(m.faces).toHaveLength(6);
      expect(meshBounds(m)).toEqual({ min: [-50, -30, -10], max: [50, 30, 10] });
      expect(closedAndConsistent(m)).toBe(true);
      expect(facesOut(m, [0, 0, 0])).toBe(true);
    }
  });

  it('bevels its edges: the caps cut back, the sides meeting them in steps', () => {
    const flat = extrudeMesh(square, 20, 5, 1);
    // Two caps, and for each side: the front cut, the wall and the back cut.
    expect(flat.faces).toHaveLength(2 + 4 * 3);
    expect(meshBounds(flat)).toEqual({ min: [-50, -30, -10], max: [50, 30, 10] });
    const front = flat.points.filter((p) => p[2] === -10);
    expect(Math.max(...front.map((p) => p[0]))).toBeCloseTo(45, 9);
    expect(closedAndConsistent(flat)).toBe(true);
    expect(facesOut(flat, [0, 0, 0])).toBe(true);
    const round = extrudeMesh(square, 20, 5, 3);
    expect(round.faces).toHaveLength(2 + 4 * 7);
    expect(closedAndConsistent(round)).toBe(true);
    // A cut too big for it is kept to half its thickness.
    expect(meshBounds(extrudeMesh(square, 6, 50, 1))).toEqual({ min: [-50, -30, -3], max: [50, 30, 3] });
  });

  it('pulls out a concave outline with every side facing out of it', () => {
    const L: [number, number][] = [
      [0, 0],
      [100, 0],
      [100, 30],
      [30, 30],
      [30, 100],
      [0, 100],
    ];
    const m = extrudeMesh(L, 10, 0, 1);
    expect(closedAndConsistent(m)).toBe(true);
    // The inner corner's sides face into the notch (towards +x, +y), not into the L.
    const inner = m.faces.filter((f) => {
      const c = faceCentre(m.points, f);
      return Math.abs(c[0] - 30) < 1e-9 && c[1] > 30;
    });
    expect(inner).toHaveLength(1);
    expect(faceNormal(m.points, inner[0])[0]).toBeGreaterThan(0.99);
  });
});

describe('spinning a half-outline', () => {
  const diamond: [number, number][] = [
    [0, -50],
    [40, 0],
    [0, 50],
  ];

  it('goes all the way round, closed, its faces out, the axis points shared', () => {
    const m = spinMesh(diamond, 8, Math.PI * 2);
    expect(m.faces).toHaveLength(16);
    expect(m.points).toHaveLength(2 + 8);
    expect(closedAndConsistent(m)).toBe(true);
    expect(facesOut(m, [0, 0, 0])).toBe(true);
    // Drawn the other way round, the same.
    expect(facesOut(spinMesh([...diamond].reverse(), 8, Math.PI * 2), [0, 0, 0])).toBe(true);
  });

  it('closes its cut sides when it goes part of the way', () => {
    const m = spinMesh(diamond, 8, Math.PI);
    expect(closedAndConsistent(m)).toBe(true);
    // Half a turn from +x round to −x through +z: the middle of what's left is on +z.
    expect(facesOut(m, [0, 0, 10])).toBe(true);
    // A body with flat ends (off the axis) closes them too.
    const tube = spinMesh(
      [
        [0, -40],
        [20, -40],
        [25, 40],
        [0, 40],
      ],
      12,
      Math.PI * 2,
    );
    expect(closedAndConsistent(tube)).toBe(true);
    expect(facesOut(tube, [0, 0, 0])).toBe(true);
  });
});

describe('a part’s profile', () => {
  it('stands out of the plane it was drawn in, and spins round the upright or across', () => {
    const wing: PartProfile = { kind: 'extrude', plane: 'zy', outline: square, depth: 12, bevel: 0, bevelSteps: 1 };
    // Drawn from the side: its thickness runs along x.
    expect(meshBounds(profileMesh(wing))).toEqual({ min: [-6, -30, -50], max: [6, 30, 50] });
    const across: PartProfile = {
      kind: 'spin',
      plane: 'xy',
      outline: [
        [-60, 0],
        [0, -20],
        [60, 0],
      ],
      axis: 'horizontal',
      sides: 8,
      angle: Math.PI * 2,
    };
    const b = meshBounds(profileMesh(across))!;
    expect(b.min[0]).toBeCloseTo(-60, 9);
    expect(b.max[0]).toBeCloseTo(60, 9);
    expect(b.max[1]).toBeCloseTo(20, 9);
    expect(b.max[2]).toBeCloseTo(20, 9);
    expect(closedAndConsistent(profileMesh(across))).toBe(true);
    expect(facesOut(profileMesh(across), [0, 0, 0])).toBe(true);
  });

  it('knows when its outline can’t make a part', () => {
    expect(profileProblem({ kind: 'extrude', plane: 'xy', outline: square.slice(0, 2), depth: 10, bevel: 0, bevelSteps: 1 })).toBe('tooFew');
    expect(profileProblem({ kind: 'extrude', plane: 'xy', outline: [[0, 0], [10, 0], [20, 0]], depth: 10, bevel: 0, bevelSteps: 1 })).toBe('flat');
    expect(profileProblem({ kind: 'spin', plane: 'xy', outline: [[0, 0], [0, 10]], axis: 'vertical', sides: 8, angle: Math.PI * 2 })).toBe('flat');
    expect(profileProblem({ kind: 'spin', plane: 'xy', outline: [[0, 0], [10, 10]], axis: 'vertical', sides: 8, angle: Math.PI * 2 })).toBeNull();
  });
});
