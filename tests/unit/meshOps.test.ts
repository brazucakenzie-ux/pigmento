import { describe, expect, it } from 'vitest';
import { buildShape } from '@engine/model/library';
import { faceCentre, faceNormal, meshBounds, meshProblem, type Mesh } from '@engine/model/mesh';
import { edgeBetween, meshEdges } from '@engine/model/meshEdit';
import { bevelEdges, colorFaces, deleteElements, extrudeFaces, facesAlike, fillHoles, flipFaces, insetFaces, knife, loopCut, mergePoints, splitFaces, triangulateFaces } from '@engine/model/meshOps';

/** Every edge is used once each way: a closed, consistently wound surface. */
function closed(m: Mesh): boolean {
  const seen = new Map<string, number>();
  for (const f of m.faces) for (let i = 0; i < f.v.length; i++) {
    const k = `${f.v[i]}>${f.v[(i + 1) % f.v.length]}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  for (const [k, n] of seen) {
    const [a, b] = k.split('>');
    if (n !== 1 || seen.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}

/** Each face points away from the middle (true of convex solids). */
function out(m: Mesh, mid: [number, number, number] = [0, 0, 0]): boolean {
  return m.faces.every((f) => {
    const c = faceCentre(m.points, f);
    const n = faceNormal(m.points, f);
    return n[0] * (c[0] - mid[0]) + n[1] * (c[1] - mid[1]) + n[2] * (c[2] - mid[2]) > 0;
  });
}

const box = () => buildShape('box', { width: 100, height: 60, depth: 40 });
const faceWhere = (m: Mesh, test: (p: readonly number[]) => boolean) => m.faces.findIndex((f) => f.v.every((v) => test(m.points[v])));
const top = (m: Mesh) => faceWhere(m, (p) => p[1] === -30);

describe('extrude, inset and bevel', () => {
  it('pulls a face out, walls round it, the face still selected', () => {
    const b = box();
    const r = extrudeFaces(b, 'faces', [top(b)], 20)!;
    expect(meshProblem(r.mesh)).toBeNull();
    expect(r.mesh.faces).toHaveLength(10);
    expect(closed(r.mesh)).toBe(true);
    expect(meshBounds(r.mesh)!.min[1]).toBe(-50);
    expect(r.ids).toHaveLength(1);
    expect(faceNormal(r.mesh.points, r.mesh.faces[r.ids[0]])[1]).toBeCloseTo(-1, 9);
    // Two faces side by side go out together, walls only round the outside of the pair.
    const front = faceWhere(b, (p) => p[2] === -20);
    const two = extrudeFaces(b, 'faces', [top(b), front], 10)!;
    expect(two.mesh.faces).toHaveLength(6 + 6);
    expect(closed(two.mesh)).toBe(true);
  });

  it('makes a face smaller inside itself, with a ring of faces round it', () => {
    const b = box();
    const r = insetFaces(b, 'faces', [top(b)], 5)!;
    expect(r.mesh.faces).toHaveLength(10);
    expect(closed(r.mesh)).toBe(true);
    const inner = r.mesh.faces[r.ids[0]].v.map((v) => r.mesh.points[v]);
    expect(Math.max(...inner.map((p) => p[0]))).toBeCloseTo(45, 9);
    expect(Math.max(...inner.map((p) => p[2]))).toBeCloseTo(15, 9);
  });

  it('bevels an edge, a face’s edges and every edge of a box, leaving it closed and facing out', () => {
    const b = box();
    const e = meshEdges(b).findIndex((x) => b.points[x.a][1] === -30 && b.points[x.b][1] === -30 && b.points[x.a][2] === -20 && b.points[x.b][2] === -20);
    const one = bevelEdges(b, 'edges', [e], 5)!;
    expect(one.mesh.faces).toHaveLength(7);
    expect(one.mesh.points).toHaveLength(10);
    expect(closed(one.mesh)).toBe(true);
    expect(out(one.mesh)).toBe(true);
    expect(one.ids).toHaveLength(1);
    const ring = bevelEdges(b, 'faces', [top(b)], 5)!;
    expect(ring.mesh.faces).toHaveLength(10);
    expect(closed(ring.mesh)).toBe(true);
    expect(out(ring.mesh)).toBe(true);
    const all = bevelEdges(b, 'edges', meshEdges(b).map((_, i) => i), 5)!;
    expect(all.mesh.faces).toHaveLength(6 + 12 + 8);
    expect(closed(all.mesh)).toBe(true);
    expect(out(all.mesh)).toBe(true);
  });

  it('bevels where four edges meet (a sphere’s middle), still closed', () => {
    const ball = buildShape('sphere', { sides: 8, rings: 4 });
    const e = meshEdges(ball).findIndex((x) => Math.abs(ball.points[x.a][1]) < 1e-9 && Math.abs(ball.points[x.b][1]) < 1e-9);
    const r = bevelEdges(ball, 'edges', [e], 3)!;
    expect(closed(r.mesh)).toBe(true);
    expect(meshProblem(r.mesh)).toBeNull();
  });
});

describe('loop cut and knife', () => {
  it('cuts round the ring of faces across an edge, the new loop selected', () => {
    const b = box();
    const e = edgeBetween(b, ...(meshEdges(b).map((x) => [x.a, x.b] as [number, number]).find(([a, c]) => b.points[a][0] !== b.points[c][0])!));
    const r = loopCut(b, e, 1)!;
    expect(r.mesh.faces).toHaveLength(10);
    expect(r.mesh.points).toHaveLength(12);
    expect(closed(r.mesh)).toBe(true);
    expect(r.ids).toHaveLength(4);
    // The new points halfway along the cut edges: x = 0.
    expect(r.mesh.points.filter((p) => p[0] === 0)).toHaveLength(4);
    const three = loopCut(b, e, 3)!;
    expect(three.mesh.faces).toHaveLength(2 + 4 * 4);
    expect(closed(three.mesh)).toBe(true);
    expect(three.ids).toHaveLength(12);
  });

  it('cuts a face in two between two of its points, or between the middles of two of its edges', () => {
    const b = box();
    const t = b.faces[top(b)].v;
    const r = knife(b, 'points', [t[0], t[2]])!;
    expect(r.mesh.faces).toHaveLength(7);
    expect(closed(r.mesh)).toBe(true);
    expect(r.ids).toHaveLength(1);
    // Two points next to each other: nothing to cut.
    expect(knife(b, 'points', [t[0], t[1]])).toBeNull();
    const e1 = edgeBetween(b, t[0], t[1]);
    const e2 = edgeBetween(b, t[2], t[3]);
    const mids = knife(b, 'edges', [e1, e2])!;
    expect(mids.mesh.faces).toHaveLength(7);
    expect(mids.mesh.points).toHaveLength(10);
    expect(closed(mids.mesh)).toBe(true);
  });
});

describe('merge, split, fill, delete, flip and triangulate', () => {
  it('merges points at their middle, the faces that collapse going', () => {
    const b = box();
    const r = mergePoints(b, 'faces', [top(b)], 'middle')!;
    expect(r.mesh.points).toHaveLength(5);
    expect(r.mesh.faces).toHaveLength(5);
    expect(closed(r.mesh)).toBe(true);
    expect(r.mesh.points[r.ids[0]]).toEqual([0, -30, 0]);
    // Nearby: only points within the distance merge.
    const twice = { points: [...b.points, [50, -30, -20.5] as [number, number, number]], faces: b.faces };
    const near = mergePoints(twice, 'points', [...Array(9).keys()], 'nearby', 1)!;
    expect(near.mesh.points).toHaveLength(8);
  });

  it('splits faces off, fills the hole a deleted face leaves, and won’t delete every face', () => {
    const b = box();
    const s = splitFaces(b, 'faces', [top(b)])!;
    expect(s.mesh.points).toHaveLength(12);
    expect(closed(s.mesh)).toBe(false);
    const holed = deleteElements(b, 'faces', [top(b)])!;
    expect(holed.mesh.faces).toHaveLength(5);
    expect(closed(holed.mesh)).toBe(false);
    const ring = holed.mesh.points.flatMap((p, i) => (p[1] === -30 ? [i] : []));
    const filled = fillHoles(holed.mesh, 'points', ring)!;
    expect(filled.mesh.faces).toHaveLength(6);
    expect(closed(filled.mesh)).toBe(true);
    expect(out(filled.mesh)).toBe(true);
    expect(deleteElements(b, 'faces', b.faces.map((_, i) => i))).toBeNull();
    // A point takes its faces with it.
    expect(deleteElements(b, 'points', [0])!.mesh.faces).toHaveLength(3);
  });

  it('flips faces and cuts them into triangles', () => {
    const b = box();
    const f = flipFaces(b, 'faces', [top(b)])!;
    expect(faceNormal(f.mesh.points, f.mesh.faces[top(b)])[1]).toBeCloseTo(1, 9);
    const tri = triangulateFaces(b, 'faces', [top(b)])!;
    expect(tri.mesh.faces).toHaveLength(7);
    expect(tri.ids).toHaveLength(2);
    expect(closed(tri.mesh)).toBe(true);
  });
});

describe('faces’ colours', () => {
  it('colours faces (or gives them back their part’s), and finds faces showing the same colour', () => {
    const b = box();
    const RED = { r: 200, g: 0, b: 0, a: 255 };
    const PART = { r: 1, g: 2, b: 3, a: 255 };
    const c = colorFaces(b, [0, 2], RED);
    expect(c.faces[0].color).toEqual(RED);
    expect(c.faces[1].color).toBeNull();
    expect(colorFaces(c, [0, 2], RED)).toBe(c);
    expect(facesAlike(c, [2], PART)).toEqual([0, 2]);
    expect(facesAlike(c, [1], PART)).toEqual([1, 3, 4, 5]);
    expect(colorFaces(c, [0], null).faces[0].color).toBeNull();
  });
});
