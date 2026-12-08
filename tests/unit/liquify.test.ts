import { describe, expect, it } from 'vitest';
import { LiquifyObject, type LiquifyMode } from '@engine/live/LiquifyObject';
import type { MaskView } from '@engine/raster/pixels';
import { Surface } from '@engine/raster/Surface';

const RED = { r: 220, g: 30, b: 30, a: 255 };
const WHITE = { r: 255, g: 255, b: 255, a: 255 };

/** White, with a red square from (80, 80) to (120, 120), 200 × 200. */
function picture(): Surface {
  const s = new Surface(200, 200);
  s.fillRect(s.bounds, WHITE);
  s.fillRect({ x: 80, y: 80, w: 40, h: 40 }, RED);
  return s;
}

/** The layer with what Liquify has done so far applied. */
function result(layer: Surface, obj: LiquifyObject): Surface {
  const s = layer.clone();
  s.beginEdit();
  obj.rasterize(s, null);
  s.endEdit();
  return s;
}

/** A stroke of steps from a to b, `gap` px apart. */
function stroke(obj: LiquifyObject, mode: LiquifyMode, a: [number, number], b: [number, number], size = 60, strength = 1, gap = 4, reverse = false): void {
  obj.beginStroke();
  let last = { x: a[0], y: a[1] };
  const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.round(dist / gap));
  for (let k = 0; k <= n; k++) {
    const at = { x: a[0] + ((b[0] - a[0]) * k) / n, y: a[1] + ((b[1] - a[1]) * k) / n };
    obj.step({ mode, at, size, strength, moved: { x: at.x - last.x, y: at.y - last.y }, reverse });
    last = at;
  }
  obj.endStroke();
  obj.flush();
}

const red = (s: Surface, x: number, y: number) => s.getPixel(x, y).g < 100;

describe('Liquify', () => {
  it('pushes pixels along the drag, as far as Strength says', () => {
    const layer = picture();
    const obj = new LiquifyObject(layer, null);
    // From inside the square's right side, 20 px to the right, full strength.
    stroke(obj, 'push', [110, 100], [130, 100]);
    const s = result(layer, obj);
    expect(red(s, 125, 100)).toBe(true);
    // Above and below the brush, nothing moved.
    expect(s.getPixel(125, 20)).toEqual(WHITE);
    // How far right the red reaches along the middle: the square ended at 120.
    const reach = (k: number) => {
      const obj2 = new LiquifyObject(layer, null);
      stroke(obj2, 'push', [110, 100], [130, 100], 60, k);
      const r = result(layer, obj2);
      let x = 100;
      while (red(r, x + 1, 100)) x++;
      return x;
    };
    const full = reach(1);
    const half = reach(0.5);
    expect(full).toBeGreaterThan(132);
    // At half strength, about half as far.
    expect(half).toBeGreaterThan(122);
    expect(half - 119).toBeLessThan((full - 119) * 0.7);
    expect(half - 119).toBeGreaterThan((full - 119) * 0.3);
  });

  it('leaves the layer itself as it was until applied (so Cancel loses nothing)', () => {
    const layer = picture();
    const before = layer.readRect(layer.bounds);
    const obj = new LiquifyObject(layer, null);
    stroke(obj, 'push', [110, 100], [130, 100]);
    stroke(obj, 'twirl', [100, 100], [100, 100]);
    result(layer, obj);
    expect(layer.readRect(layer.bounds)).toEqual(before);
    obj.dispose();
  });

  it('keeps pixels sharp, however much they are pushed about (each drawn once from the start)', () => {
    const layer = picture();
    const obj = new LiquifyObject(layer, null);
    for (let i = 0; i < 6; i++) {
      stroke(obj, 'push', [110, 100], [125, 100], 80);
      stroke(obj, 'push', [125, 100], [110, 100], 80);
    }
    const s = result(layer, obj);
    // Along the middle row, the square's right edge is still a step a pixel or two wide.
    const row = Array.from({ length: 200 }, (_, x) => s.getPixel(x, 100).g);
    const a = row.findIndex((v, x) => x > 100 && v > 30 + (255 - 30) * 0.1);
    const b = row.findIndex((v, x) => x > 100 && v >= 30 + (255 - 30) * 0.9);
    expect(b - a).toBeLessThanOrEqual(2);
  });

  it('twirls round the brush, either way', () => {
    const layer = new Surface(200, 200);
    layer.fillRect(layer.bounds, WHITE);
    // A horizontal red bar through the middle.
    layer.fillRect({ x: 40, y: 98, w: 120, h: 4 }, RED);
    const turned = (reverse: boolean) => {
      const obj = new LiquifyObject(layer, null);
      obj.beginStroke();
      for (let i = 0; i < 10; i++) obj.step({ mode: 'twirl', at: { x: 100, y: 100 }, size: 120, strength: 1, reverse });
      obj.endStroke();
      obj.flush();
      return result(layer, obj);
    };
    const one = turned(false);
    const other = turned(true);
    // Off the bar's old row, 25 px out, the bar has come round: below on one side, above on the other.
    const at = (s: Surface, x: number) => [...Array(40).keys()].map((d) => d - 20).find((d) => red(s, x, 100 + d)) ?? 0;
    expect(Math.abs(at(one, 125))).toBeGreaterThan(2);
    expect(Math.sign(at(one, 125))).toBe(-Math.sign(at(other, 125)));
  });

  it('pinches pixels in and bloats them out', () => {
    const width = (mode: LiquifyMode) => {
      const layer = picture();
      const obj = new LiquifyObject(layer, null);
      obj.beginStroke();
      for (let i = 0; i < 8; i++) obj.step({ mode, at: { x: 100, y: 100 }, size: 120, strength: 1 });
      obj.endStroke();
      obj.flush();
      const s = result(layer, obj);
      return [...Array(200).keys()].filter((x) => red(s, x, 100)).length;
    };
    expect(width('pinch')).toBeLessThan(34);
    expect(width('bloat')).toBeGreaterThan(46);
  });

  it('restores: painting the moves away brings the pixels back', () => {
    const layer = picture();
    const obj = new LiquifyObject(layer, null);
    stroke(obj, 'push', [110, 100], [130, 100]);
    obj.beginStroke();
    for (let i = 0; i < 30; i++) obj.step({ mode: 'restore', at: { x: 120, y: 100 }, size: 140, strength: 1 });
    obj.endStroke();
    obj.flush();
    expect(Math.hypot(obj.moveAt(125, 100).x, obj.moveAt(125, 100).y)).toBeLessThan(0.05);
    const s = result(layer, obj);
    expect(s.getPixel(125, 100)).toEqual(WHITE);
    expect(s.getPixel(115, 100)).toEqual(RED);
  });

  it('takes back the last stroke and puts it back again', () => {
    const layer = picture();
    const obj = new LiquifyObject(layer, null);
    stroke(obj, 'push', [110, 100], [130, 100]);
    const first = result(layer, obj).readRect(layer.bounds);
    stroke(obj, 'push', [100, 110], [100, 140]);
    const both = result(layer, obj).readRect(layer.bounds);
    expect(obj.canUndo).toBe(true);
    obj.undo();
    obj.flush();
    expect(result(layer, obj).readRect(layer.bounds)).toEqual(first);
    expect(obj.canRedo).toBe(true);
    obj.redo();
    obj.flush();
    expect(result(layer, obj).readRect(layer.bounds)).toEqual(both);
    // A new stroke after undoing can't be redone past.
    obj.undo();
    stroke(obj, 'push', [90, 100], [70, 100]);
    expect(obj.canRedo).toBe(false);
  });

  it('with a selection changes only inside it, pulling pixels in from outside', () => {
    const layer = picture();
    // The right half of the picture is selected.
    const data = new Uint8Array(200 * 200);
    for (let y = 0; y < 200; y++) for (let x = 100; x < 200; x++) data[y * 200 + x] = 255;
    const mask: MaskView = { data, stride: 200, ox: 0, oy: 0, w: 200, h: 200 };
    const obj = new LiquifyObject(layer, mask);
    // Pushing the square's left part leftwards: outside the selection, so it stays.
    stroke(obj, 'push', [90, 100], [60, 100]);
    // Pushing from the square towards the right pulls red into the selection.
    stroke(obj, 'push', [115, 100], [135, 100]);
    const s = result(layer, obj);
    expect(s.getPixel(70, 100)).toEqual(WHITE);
    expect(s.getPixel(85, 100)).toEqual(RED);
    expect(red(s, 130, 100)).toBe(true);
  });

  it('pulls in the picture’s own edge, not emptiness, at the edges', () => {
    const layer = new Surface(100, 100);
    layer.fillRect(layer.bounds, RED);
    const obj = new LiquifyObject(layer, null);
    // Pushing from the left edge inwards.
    stroke(obj, 'push', [2, 50], [40, 50]);
    expect(result(layer, obj).getPixel(5, 50)).toEqual(RED);
  });
});
