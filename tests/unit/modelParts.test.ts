import { describe, expect, it } from 'vitest';
import { frameApply } from '@engine/anim/frames';
import type { Vec3 } from '@engine/anim/space';
import { buildShape, modelFromShape } from '@engine/model/library';
import { HOME_PLACE, partFrame, partFrames, type Model, type PartPlace } from '@engine/model/model';
import { addPart, deleteParts, duplicateParts, partBoxes, placeFromFrame, placePart, renamePart, reshapePart } from '@engine/model/editor/partOps';

const CLAY = { r: 188, g: 196, b: 214, a: 255 };
const RED = { r: 200, g: 40, b: 40, a: 255 };

/** A body with a wing on it (the wing moved, turned and stretched, on the body that's moved too). */
function plane(): Model {
  const body = modelFromShape('cylinder', { width: 60, height: 200, depth: 60 }, CLAY, 'Body');
  const b = { ...body.parts[0], place: { position: [10, 0, 0] as Vec3, rotation: [0.3, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3 } };
  const wing = { id: 'wing', name: 'Wing', mesh: buildShape('box', { width: 200, height: 10, depth: 50 }), color: RED, place: { position: [0, -20, 5] as Vec3, rotation: [0.1, 0.4, -0.2] as Vec3, scale: [1, 2, 1] as Vec3 }, parent: b.id };
  return { ...body, parts: [b, wing] };
}

/** Where every point of every part is in the model's space. */
function worldPoints(m: Model): Map<string, Vec3[]> {
  const frames = partFrames(m);
  return new Map(m.parts.map((p) => [p.id, p.mesh.points.map((q) => frameApply(frames.get(p.id)!, q[0], q[1], q[2]))]));
}

function expectClose(a: readonly Vec3[], b: readonly Vec3[]) {
  expect(a.length).toBe(b.length);
  a.forEach((p, i) => p.forEach((v, k) => expect(v).toBeCloseTo(b[i][k], 6)));
}

describe('a part’s place and its frame', () => {
  it('come back the same either way, mirrored ones too', () => {
    const places: PartPlace[] = [
      { position: [1, 2, 3], rotation: [0.4, -1.1, 2.0], scale: [1, 2, 0.5] },
      { position: [-5, 0, 7], rotation: [-1.2, 2.9, -0.3], scale: [-1, 1, 1] },
      { position: [0, 0, 0], rotation: [Math.PI / 2, 0.7, 0.2], scale: [3, 3, 3] },
    ];
    for (const p of places) {
      const back = partFrame(placeFromFrame(partFrame(p)));
      partFrame(p).forEach((v, i) => expect(back[i]).toBeCloseTo(v, 9));
    }
  });
});

describe('editing parts', () => {
  it('adds a library part, remembering its shape, at the end of the list', () => {
    const m = plane();
    const { model, id } = addPart(m, 'cone', { sides: 5 }, CLAY, 'Nose', { ...HOME_PLACE, position: [0, -120, 0] });
    expect(model.parts.map((p) => p.name)).toEqual(['Body', 'Wing', 'Nose']);
    const nose = model.parts[2];
    expect(nose).toMatchObject({ id, parent: null, shape: { id: 'cone', params: expect.objectContaining({ sides: 5 }) } });
    expect(nose.place.position).toEqual([0, -120, 0]);
    // The model given is left as it was.
    expect(m.parts).toHaveLength(2);
  });

  it('duplicates parts with what sits on them, moved by the offset in the model’s space', () => {
    const m = plane();
    const body = m.parts[0].id;
    const { model, ids } = duplicateParts(m, [body, 'wing'], [40, 0, 0]);
    expect(ids).toHaveLength(2);
    expect(model.parts).toHaveLength(4);
    const [bodyCopy, wingCopy] = model.parts.slice(2);
    expect(wingCopy.parent).toBe(bodyCopy.id);
    // Every point of each copy is its original's, 40 px to the right.
    const was = worldPoints(m);
    const now = worldPoints(model);
    expectClose(now.get(bodyCopy.id)!, was.get(body)!.map((p) => [p[0] + 40, p[1], p[2]] as Vec3));
    expectClose(now.get(wingCopy.id)!, was.get('wing')!.map((p) => [p[0] + 40, p[1], p[2]] as Vec3));
    // A part copied without its parent sits on the same parent, moved in the model's space too.
    const alone = duplicateParts(m, ['wing'], [0, 0, 30]);
    const copy = alone.model.parts[2];
    expect(copy.parent).toBe(body);
    expectClose(worldPoints(alone.model).get(copy.id)!, was.get('wing')!.map((p) => [p[0], p[1], p[2] + 30] as Vec3));
  });

  it('deletes parts; what sat on them stays where it was; never the last part', () => {
    const m = plane();
    const was = worldPoints(m).get('wing')!;
    const left = deleteParts(m, [m.parts[0].id])!;
    expect(left.parts.map((p) => p.id)).toEqual(['wing']);
    expect(left.parts[0].parent).toBeNull();
    expectClose(worldPoints(left).get('wing')!, was);
    expect(deleteParts(m, m.parts.map((p) => p.id))).toBeNull();
    expect(deleteParts(m, ['nothing'])).toBe(m);
  });

  it('renames (trimmed, never to nothing), places and reshapes', () => {
    const m = plane();
    expect(renamePart(m, 'wing', '  Left wing ').parts[1].name).toBe('Left wing');
    expect(renamePart(m, 'wing', '   ').parts[1].name).toBe('Wing');
    const placed = placePart(m, 'wing', { position: [1, 2, 3], rotation: [0, 0, 0], scale: [2, 2, 2] });
    expect(placed.parts[1].place).toEqual({ position: [1, 2, 3], rotation: [0, 0, 0], scale: [2, 2, 2] });
    // A library part made again with more sides keeps its place; one that isn't from the library is left alone.
    const body = m.parts[0];
    const more = reshapePart(m, body.id, { sides: 20 });
    expect(more.parts[0].shape!.params.sides).toBe(20);
    expect(more.parts[0].mesh.faces.length).toBeGreaterThan(body.mesh.faces.length);
    expect(more.parts[0].place).toEqual(body.place);
    expect(reshapePart(m, 'wing', { width: 10 }).parts[1]).toBe(m.parts[1]);
  });

  it('knows each part’s box in the model', () => {
    const m = modelFromShape('box', { width: 100, height: 40, depth: 20 }, CLAY, 'Box');
    const moved = placePart(m, m.parts[0].id, { ...HOME_PLACE, position: [50, 0, 0] });
    expect(partBoxes(moved).get(m.parts[0].id)).toEqual({ min: [0, -20, -10], max: [100, 20, 10] });
  });
});
