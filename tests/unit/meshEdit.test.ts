import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@engine/anim/space';
import { buildShape } from '@engine/model/library';
import { face, faceCentre, type Mesh } from '@engine/model/mesh';
import { convertSelection, edgeBetween, edgeLoop, faceLoop, meshEdges, selectionPoints, twinPoints, withTwins } from '@engine/model/meshEdit';

/** A flat grid of n × n squares, 10 px each, in the x–y plane. */
function grid(n: number): Mesh {
  const points: Vec3[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) points.push([i * 10, j * 10, 0]);
  const at = (i: number, j: number) => j * (n + 1) + i;
  const faces = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) faces.push(face(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)));
  return { points, faces };
}

describe('a mesh’s edges and selections', () => {
  const box = buildShape('box', { width: 100, height: 60, depth: 40 });

  it('lists each edge once, with the faces beside it', () => {
    const edges = meshEdges(box);
    expect(edges).toHaveLength(12);
    for (const e of edges) expect(e.faces).toHaveLength(2);
    expect(edgeBetween(box, edges[3].b, edges[3].a)).toBe(3);
  });

  it('turns a selection of one kind into another', () => {
    const top = [0];
    const pts = selectionPoints(box, 'faces', top);
    expect(pts).toHaveLength(4);
    expect(convertSelection(box, 'faces', top, 'edges')).toHaveLength(4);
    expect(convertSelection(box, 'points', pts, 'faces')).toEqual([0]);
    expect(convertSelection(box, 'points', pts, 'edges')).toHaveLength(4);
    // Three points of a face make no face, but two edges.
    expect(convertSelection(box, 'points', pts.slice(0, 3), 'faces')).toEqual([]);
    expect(convertSelection(box, 'edges', convertSelection(box, 'faces', top, 'edges'), 'faces')).toEqual([0]);
  });

  it('follows edge loops through four-way points, and face rings across quads', () => {
    const g = grid(4);
    // The vertical edge in the middle of the second row: on up and down the middle line.
    const e = edgeBetween(g, 2 + 5, 2 + 10);
    const loop = edgeLoop(g, e);
    expect(loop).toHaveLength(4);
    expect(selectionPoints(g, 'edges', loop).every((p) => g.points[p][0] === 20)).toBe(true);
    // The faces across it: the row of four.
    const ring = faceLoop(g, e);
    expect(ring).toHaveLength(4);
    expect(new Set(ring.map((f) => faceCentre(g.points, g.faces[f])[1]))).toEqual(new Set([15]));
    // On a box every corner has three edges: an edge's loop is just itself, its ring goes round.
    expect(edgeLoop(box, 0)).toEqual([0]);
    expect(faceLoop(box, 0)).toHaveLength(4);
    // Round a sphere's middle: a closed loop.
    const ball = buildShape('sphere', { sides: 8, rings: 4 });
    const middle = meshEdges(ball).findIndex((x) => Math.abs(ball.points[x.a][1]) < 1e-9 && Math.abs(ball.points[x.b][1]) < 1e-9);
    expect(edgeLoop(ball, middle)).toHaveLength(8);
  });

  it('finds each point’s twin across the middle, and the twins of a selection', () => {
    const twin = twinPoints(box);
    box.points.forEach((p, i) => {
      expect(twin[i]).toBeGreaterThanOrEqual(0);
      expect(box.points[twin[i]]).toEqual([-p[0], p[1], p[2]]);
    });
    // The face on the right (x = 50) and the one on the left.
    const right = box.faces.findIndex((f) => f.v.every((v) => box.points[v][0] === 50));
    const left = box.faces.findIndex((f) => f.v.every((v) => box.points[v][0] === -50));
    expect(withTwins(box, 'faces', [right])).toEqual([right, left].sort((a, b) => a - b));
    // A grid from x = 0 to the right: its points on the middle are their own twins, the rest have none.
    const g = grid(2);
    const t = twinPoints(g);
    g.points.forEach((p, i) => expect(t[i]).toBe(p[0] === 0 ? i : -1));
  });
});
