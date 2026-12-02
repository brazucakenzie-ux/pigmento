import { describe, expect, it } from 'vitest';
import { buildShape, modelFromShape } from '@engine/model/library';
import { DEFAULT_LOOK, HOME_PLACE, type Model, type Part } from '@engine/model/model';
import { modelHit, modelOrigin, modelPreview, rasterizeModel, screenModel } from '@engine/model/modelDraw';
import type { Frame } from '@engine/anim/frames';
import type { Space } from '@engine/anim/space';

const RED = { r: 200, g: 60, b: 60, a: 255 };
const BLUE = { r: 40, g: 60, b: 220, a: 255 };
const INK = { r: 0, g: 0, b: 0, a: 255 };
const LIGHT = { angle: -30, height: 45 };
// A camera on the middle of an 800 × 600 picture, 1000 px back.
const SPACE: Space = { cx: 400, cy: 300, f: 1000, px: 0, py: 0, pz: 0 };
const AREA = { x: 0, y: 0, w: 800, h: 600 };

/** A box 100 × 60 × 40 with its middle on the camera's axis, straight on. */
function boxPiece(model: Model = modelFromShape('box', { width: 100, height: 60, depth: 40 }, RED, 'Box'), shade = 0) {
  // Its origin (the box's middle) is 50, 30 into its sheet.
  const p = { model, shade };
  const frame: Frame = [1, 0, 0, 350, 0, 1, 0, 270, 0, 0, 1, 0];
  return { p, frame };
}

function pixelOf(img: { x: number; y: number; w: number; data: Uint8ClampedArray }, x: number, y: number): number[] {
  const i = ((y - img.y) * img.w + (x - img.x)) * 4;
  return Array.from(img.data.subarray(i, i + 4));
}

const part = (id: string, color: typeof RED, z: number, size: number): Part => ({ id, name: id, mesh: buildShape('box', { width: size, height: size, depth: 20 }), color, place: { ...HOME_PLACE, position: [0, 0, z] }, parent: null });

describe('a model on the canvas', () => {
  it('is its faces as triangles in perspective, coloured by the light', () => {
    const { p, frame } = boxPiece(undefined, 0.6);
    const sm = screenModel(p, frame, SPACE, LIGHT);
    // Six faces of two triangles.
    expect(sm.tris.length).toBe(12 * 9);
    expect(sm.colors.length).toBe(12 * 4);
    expect(sm.ink).toBeNull();
    // Its front (20 px nearer the camera) is a little bigger than 100 × 60.
    expect(sm.bounds!.x).toBeLessThanOrEqual(400 - 51);
    expect(sm.bounds!.x + sm.bounds!.w).toBeGreaterThanOrEqual(400 + 51);
    expect(sm.bounds!.w).toBeLessThan(110);
    expect(sm.near).toBeCloseTo(980, 6);
    expect(sm.far).toBeCloseTo(1020, 6);
    // Shaded: no face brighter than its colour, and not all the same tone.
    const reds = new Set<number>();
    for (let k = 0; k < 12; k++) {
      expect(sm.colors[k * 4]).toBeLessThanOrEqual(200);
      reds.add(sm.colors[k * 4]);
    }
    expect(reds.size).toBeGreaterThan(1);
    // Without shading, its own colour.
    const flat = screenModel(boxPiece().p, frame, SPACE, LIGHT);
    expect(Array.from(flat.colors.subarray(0, 4))).toEqual([200, 60, 60, 255]);
  });

  it('is drawn on the CPU where its faces are, and is under the pointer there', () => {
    const { p, frame } = boxPiece();
    const sm = screenModel(p, frame, SPACE, LIGHT);
    const img = rasterizeModel(sm, AREA);
    expect(pixelOf(img, 400, 300)).toEqual([200, 60, 60, 255]);
    expect(pixelOf(img, 445, 325)).toEqual([200, 60, 60, 255]);
    // Only what it covers comes back.
    expect(img.w).toBe(sm.bounds!.w);
    // Clipped to the area asked for.
    const part = rasterizeModel(sm, { x: 400, y: 300, w: 10, h: 5 });
    expect([part.x, part.y, part.w, part.h]).toEqual([400, 300, 10, 5]);
    expect(modelHit(screenModel(p, frame, SPACE, null), { x: 400, y: 300 })).toBe(true);
    expect(modelHit(screenModel(p, frame, SPACE, null), { x: 300, y: 300 })).toBe(false);
    expect(modelHit(screenModel(p, frame, SPACE, null), { x: 400, y: 340 })).toBe(false);
  });

  it('shows its nearest part in front, whichever order its parts are in', () => {
    // A small red box in front of a bigger blue one (100 px further back).
    const front = part('front', RED, 0, 40);
    const back = part('back', BLUE, 100, 200);
    for (const parts of [
      [front, back],
      [back, front],
    ]) {
      const model: Model = { parts, look: DEFAULT_LOOK };
      const o = modelOrigin(model);
      const img = rasterizeModel(screenModel({ model, shade: 0 }, [1, 0, 0, 400 - o.x, 0, 1, 0, 300 - o.y, 0, 0, 1, 0], SPACE, LIGHT), AREA);
      expect(pixelOf(img, 400, 300)).toEqual([200, 60, 60, 255]);
      expect(pixelOf(img, 460, 300)).toEqual([40, 60, 220, 255]);
    }
  });

  it('has an ink outline round its edge when it’s on, as wide as asked', () => {
    const model: Model = { ...modelFromShape('box', { width: 100, height: 60, depth: 40 }, RED, 'Box'), look: { outline: true, outlineColor: INK, outlineWidth: 4 } };
    const { p, frame } = boxPiece(model);
    const sm = screenModel(p, frame, SPACE, LIGHT);
    expect(sm.ink).not.toBeNull();
    expect(Array.from(sm.inkColors.subarray(0, 4))).toEqual([0, 0, 0, 255]);
    const img = rasterizeModel(sm, AREA);
    // The front's right edge is at 400 + 50 · 1000 / 980 ≈ 451: ink a couple of pixels either side.
    expect(pixelOf(img, 451, 300)).toEqual([0, 0, 0, 255]);
    expect(pixelOf(img, 449, 300)).toEqual([0, 0, 0, 255]);
    expect(pixelOf(img, 446, 300)).toEqual([200, 60, 60, 255]);
    expect(pixelOf(img, 400, 300)).toEqual([200, 60, 60, 255]);
    // Hit tests don't count the ink.
    expect(screenModel(p, frame, SPACE, null).ink).toBeNull();
  });

  it('draws nothing of what’s behind the camera', () => {
    const { p } = boxPiece();
    // Pushed 2000 px towards the viewer: behind the camera.
    const sm = screenModel(p, [1, 0, 0, 350, 0, 1, 0, 270, 0, 0, 1, -2000], SPACE, LIGHT);
    expect(sm.tris.length).toBe(0);
    expect(sm.bounds).toBeNull();
    expect(rasterizeModel(sm, AREA).w).toBe(0);
  });

  it('has a preview: the model in the middle, fitted, on clear', () => {
    const model = modelFromShape('cone', { sides: 8 }, RED, 'Cone');
    const data = modelPreview(model, 120, 80, -0.3, 0.5, LIGHT, 0.6);
    expect(data.length).toBe(120 * 80 * 4);
    const at = (x: number, y: number) => data[(y * 120 + x) * 4 + 3];
    expect(at(60, 40)).toBe(255);
    expect(at(0, 0)).toBe(0);
    expect(at(119, 79)).toBe(0);
    // Fitted: nothing on the edges at any turn.
    for (const turn of [0, 0.8, 1.6, 2.4]) {
      const d = modelPreview(model, 120, 80, -0.3, turn, LIGHT, 0.6);
      for (let x = 0; x < 120; x++) expect(d[x * 4 + 3] + d[(79 * 120 + x) * 4 + 3]).toBe(0);
    }
  });
});
