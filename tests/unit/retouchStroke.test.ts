import { describe, expect, it } from 'vitest';
import type { Dab, DabShape } from '@engine/brush/dab';
import { FilterStroke, type RetouchFilter } from '@engine/brush/retouchStroke';
import type { Rect } from '@engine/core/geometry';
import { Surface } from '@engine/raster/Surface';
import type { MaskView } from '@engine/raster/pixels';

const ROUND: DabShape = { tip: 'round', pixel: false, texture: null };
const RED = { r: 255, g: 0, b: 0, a: 255 };
const dab = (x: number, y: number, size = 16, alpha = 1): Dab => ({ x, y, size, angle: 0, roundness: 1, hardness: 1, alpha, color: RED });

/** A changed copy that is all one colour. */
const solid = (r: number, g: number, b: number, a = 255): RetouchFilter => ({
  border: 0,
  apply(_src, _sw, _sh, _ax, _ay, w, h, out) {
    for (let i = 0; i < w * h * 4; i += 4) out.set([r, g, b, a], i);
  },
});

/** The changed copy is the source as it is (to see what's read). */
const same: RetouchFilter = {
  border: 0,
  apply(src, sw, _sh, ax, ay, w, h, out) {
    for (let y = 0; y < h; y++) out.set(src.subarray(((y + ay) * sw + ax) * 4, ((y + ay) * sw + ax + w) * 4), y * w * 4);
  },
};

/** The changed copy is the negative (it would flip back if the stroke read its own output). */
const negative: RetouchFilter = {
  border: 0,
  apply(src, sw, _sh, ax, ay, w, h, out) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const s = ((y + ay) * sw + x + ax) * 4;
        const o = (y * w + x) * 4;
        out.set([255 - src[s], 255 - src[s + 1], 255 - src[s + 2], src[s + 3]], o);
      }
  },
};

function filled(c: { r: number; g: number; b: number; a: number }, w = 64, h = 64): Surface {
  const s = new Surface(w, h);
  s.fillRect(s.bounds, c);
  return s;
}

const px = (s: Surface, x: number, y: number) => s.getPixel(x, y);

function begin(surface: Surface, filter: RetouchFilter, strength: number, spacing = 0.1, seen: ((r: Rect) => Uint8ClampedArray) | null = null, clip: MaskView | null = null): FilterStroke {
  // As the brush tools do: the stroke writes inside an edit, so its "before" snapshot stays put.
  if (surface.isEditing) surface.endEdit();
  surface.beginEdit();
  return new FilterStroke({ surface, filter, shape: ROUND, clip, strength, spacing, seen });
}

/** A stroke whose every dab is shown at once (a pointer move of one dab). */
function stroke(...args: Parameters<typeof begin>): { op: (d: Dab) => void } {
  const k = begin(...args);
  return {
    op: (d) => {
      k.op(d);
      k.flush();
    },
  };
}

describe('FilterStroke (retouch strokes that build up like paint)', () => {
  it('takes an area no further than the strength in one stroke, however often it passes', () => {
    const s = filled(RED);
    const k = stroke(s, solid(0, 0, 255), 0.5);
    for (let i = 0; i < 50; i++) k.op(dab(32, 32));
    const p = px(s, 32, 32);
    expect(p.r).toBeCloseTo(128, -1);
    expect(p.b).toBeCloseTo(128, -1);
    expect(p.a).toBe(255);
    // Outside the dab, nothing changed.
    expect(px(s, 2, 2)).toEqual(RED);
  });

  it('adds more with a new stroke', () => {
    const s = filled(RED);
    const first = stroke(s, solid(0, 0, 255), 0.5);
    first.op(dab(32, 32));
    const second = stroke(s, solid(0, 0, 255), 0.5);
    second.op(dab(32, 32));
    // Half of the rest: three quarters of the way.
    expect(px(s, 32, 32).b).toBeCloseTo(191, -1);
    expect(px(s, 32, 32).r).toBeCloseTo(64, -1);
  });

  it('never reads what it has written (the negative of a pass, passed again, stays put)', () => {
    const s = filled({ r: 200, g: 100, b: 40, a: 255 });
    const k = stroke(s, negative, 1);
    for (let i = 0; i < 10; i++) k.op(dab(32, 32));
    expect(px(s, 32, 32)).toEqual({ r: 55, g: 155, b: 215, a: 255 });
  });

  it('builds up alike at any dab spacing', () => {
    const along = (spacing: number): number => {
      const s = filled(RED);
      const k = stroke(s, solid(0, 0, 255), 1, spacing);
      const size = 16;
      for (let x = 8; x <= 56; x += spacing * size) k.op(dab(x, 32, size, 0.1));
      return px(s, 32, 32).b;
    };
    const fine = along(0.05);
    const coarse = along(0.2);
    expect(fine).toBeGreaterThan(100);
    expect(fine).toBeLessThan(220);
    expect(Math.abs(fine - coarse)).toBeLessThanOrEqual(8);
  });

  it('blends premultiplied, so transparent pixels take the colour without darkening it', () => {
    const s = new Surface(64, 64);
    const k = stroke(s, solid(0, 0, 255), 0.5);
    k.op(dab(32, 32));
    const p = px(s, 32, 32);
    expect(p.b).toBe(255);
    expect(p.r).toBe(0);
    expect(p.a).toBeGreaterThanOrEqual(127);
    expect(p.a).toBeLessThanOrEqual(128);
  });

  it('stays inside the selection', () => {
    const s = filled(RED);
    // Only the left half is selected.
    const data = new Uint8Array(64 * 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 32; x++) data[y * 64 + x] = 255;
    const clip: MaskView = { data, stride: 64, ox: 0, oy: 0, w: 64, h: 64 };
    const k = stroke(s, solid(0, 0, 255), 1, 0.1, null, clip);
    k.op(dab(32, 32, 20));
    expect(px(s, 28, 32).b).toBe(255);
    expect(px(s, 36, 32)).toEqual(RED);
  });

  it('with Sample all layers, paints the picture as seen over the layer, reading each tile once before writing there', () => {
    // An empty layer over a picture that is green.
    const s = new Surface(600, 64);
    let reads = 0;
    const seen = (r: Rect) => {
      reads++;
      const out = new Uint8ClampedArray(r.w * r.h * 4);
      for (let i = 0; i < out.length; i += 4) out.set([0, 200, 0, 255], i);
      return out;
    };
    const k = stroke(s, same, 0.5, 0.1, seen);
    for (let x = 10; x < 590; x += 4) k.op(dab(x, 32));
    const p = px(s, 300, 32);
    expect([p.r, p.g, p.b]).toEqual([0, 200, 0]);
    expect(p.a).toBeGreaterThanOrEqual(127);
    expect(p.a).toBeLessThanOrEqual(128);
    // Three tiles across, each read once.
    expect(reads).toBe(3);
  });

  it('works the changed copy out only where dabs reach, for filters that read few pixels around each', () => {
    const s = filled(RED, 1024, 1024);
    let worked = 0;
    const counting: RetouchFilter = {
      border: 2,
      apply(src, sw, sh, ax, ay, w, h, out) {
        worked += w * h;
        same.apply(src, sw, sh, ax, ay, w, h, out);
      },
    };
    const k = begin(s, counting, 1);
    // A short stroke across the corner where four tiles meet.
    for (let x = 240; x <= 272; x += 2) k.op(dab(x, 256, 20));
    k.flush();
    // A few 64 px blocks, not four whole tiles.
    expect(worked).toBeGreaterThan(0);
    expect(worked).toBeLessThanOrEqual(4 * 64 * 64 * 2);
    expect(px(s, 256, 256)).toEqual(RED);
  });

  it('gives the same pixels blending once per pointer move as once per dab, and changes nothing until then', () => {
    const paint = (batch: number) => {
      const s = new Surface(600, 300);
      s.fillRect({ x: 0, y: 0, w: 300, h: 300 }, { r: 200, g: 100, b: 40, a: 255 });
      s.fillRect({ x: 300, y: 0, w: 300, h: 150 }, { r: 20, g: 90, b: 160, a: 120 });
      const k = begin(s, negative, 0.7, 0.08);
      let n = 0;
      for (let x = 20; x < 580; x += 3) {
        k.op(dab(x, 150 + Math.sin(x / 40) * 100, 40, 0.6));
        if (++n % batch === 0) k.flush();
      }
      if (batch > 1000) expect(px(s, 126, 150)).toEqual({ r: 200, g: 100, b: 40, a: 255 });
      k.flush();
      return s.readRect(s.bounds);
    };
    expect(paint(5000)).toEqual(paint(1));
    expect(paint(7)).toEqual(paint(1));
  });
});
