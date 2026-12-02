import { describe, expect, it } from 'vitest';
import { frameApply } from '@engine/anim/frames';
import type { Vec3 } from '@engine/anim/space';
import { modelFromShape } from '@engine/model/library';
import { keyedPlaceAt, modelAt, partFrames, partPlaceAt, type Model, type Part, type PartPlace } from '@engine/model/model';
import { keyPart, movePartKey, placePartAt, setPartKeyEasing, setPartPivot, setPartSpin, unkeyPart } from '@engine/model/editor/partOps';

const CLAY = { r: 188, g: 196, b: 214, a: 255 };
const at = (x: number, turn = 0): PartPlace => ({ position: [x, 0, 0], rotation: [0, turn, 0], scale: [1, 1, 1] });

function oneBox(): { m: Model; id: string } {
  const m = modelFromShape('box', { width: 40, height: 40, depth: 40 }, CLAY, 'Box');
  return { m, id: m.parts[0].id };
}

const part = (m: Model) => m.parts[0];

describe('a part’s moves', () => {
  it('eases between its keys, held before the first and after the last', () => {
    const box = oneBox();
    const id = box.id;
    let m = box.m;
    m = keyPart(m, id, 0);
    m = placePartAt(m, id, at(100), 10, 12);
    expect(part(m).keys!.map((k) => k.frame)).toEqual([0, 10]);
    expect(keyedPlaceAt(part(m), 5).position[0]).toBeCloseTo(50, 9);
    expect(keyedPlaceAt(part(m), -3).position[0]).toBe(0);
    expect(keyedPlaceAt(part(m), 30).position[0]).toBe(100);
    m = setPartKeyEasing(m, id, 0, 'hold');
    expect(keyedPlaceAt(part(m), 9).position[0]).toBe(0);
    // Retimed, then the first key taken out: the part stays where its keys say.
    m = movePartKey(m, id, 10, 20);
    expect(part(m).keys!.map((k) => k.frame)).toEqual([0, 20]);
    m = unkeyPart(m, id, 0);
    m = unkeyPart(m, id, 20);
    expect(part(m).keys).toEqual([]);
    expect(part(m).place.position[0]).toBe(100);
  });

  it('spins on top of its place, and placing it at a frame takes the spin back out', () => {
    const box = oneBox();
    const id = box.id;
    let m = box.m;
    m = setPartSpin(m, id, { spin: 0, tilt: 0, turn: 0.5 });
    // Half a turn a second at 12 fps: a quarter turn by frame 6.
    expect(partPlaceAt(part(m), 6, 12).rotation[1]).toBeCloseTo(Math.PI / 2, 6);
    // Put where it shows at frame 6, moved: it keeps spinning from its place.
    const shown = partPlaceAt(part(m), 6, 12);
    m = placePartAt(m, id, { ...shown, position: [30, 0, 0] }, 6, 12);
    expect(part(m).place.position[0]).toBe(30);
    expect(part(m).place.rotation[1]).toBeCloseTo(0, 9);
    expect(setPartSpin(m, id, { spin: 0, tilt: 0, turn: 0 }).parts[0].spin).toBeNull();
  });

  it('is shown at a frame by modelAt, the same model when nothing moves', () => {
    const box = oneBox();
    const id = box.id;
    let m = box.m;
    expect(modelAt(m, 5, 12)).toBe(m);
    m = keyPart(m, id, 0);
    m = placePartAt(m, id, at(80), 8, 12);
    expect(modelAt(m, 4, 12).parts[0].place.position[0]).toBeCloseTo(40, 9);
    expect(modelAt(m, 4, 12)).toBe(modelAt(m, 4, 12));
  });

  it('moves its pivot without moving: its points stay put, and it turns about the new one', () => {
    const box = oneBox();
    const id = box.id;
    let m = box.m;
    m = { ...m, parts: [{ ...part(m), place: at(10, 0.7) } as Part] };
    const points = (x: Model) => {
      const F = partFrames(x).get(id)!;
      return part(x).mesh.points.map((q) => frameApply(F, q[0], q[1], q[2]));
    };
    const before = points(m);
    const moved = setPartPivot(m, id, [20, 0, 0]);
    points(moved).forEach((p, i) => p.forEach((v, k) => expect(v).toBeCloseTo(before[i][k], 9)));
    // Its pivot (20, 0, 0 of its own) is now its position: the right side's middle.
    const F = partFrames(moved).get(id)!;
    const pivot: Vec3 = frameApply(F, 20, 0, 0);
    part(moved).place.position.forEach((v, k) => expect(v).toBeCloseTo(pivot[k], 9));
  });
});
