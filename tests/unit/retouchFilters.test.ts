import { describe, expect, it } from 'vitest';
import { blurFilter, blurSigma, gaussBoxes, gaussianBlur, sharpenFilter } from '@engine/brush/retouchFilters';
import type { RetouchFilter } from '@engine/brush/retouchStroke';

type RGBA = [number, number, number, number];

/** Run a filter over a w×h picture given by a function, the whole picture as the area (borders cut at the edges). */
function run(filter: RetouchFilter, w: number, h: number, at: (x: number, y: number) => RGBA): { get: (x: number, y: number) => RGBA } {
  const src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) src.set(at(x, y), (y * w + x) * 4);
  const out = new Uint8ClampedArray(w * h * 4);
  filter.apply(src, w, h, 0, 0, w, h, out);
  return { get: (x, y) => Array.from(out.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)) as RGBA };
}

/** Pixels from 10 % to 90 % of the way across an edge, along a row. */
function edgeWidth(row: number[]): number {
  const lo = Math.min(...row);
  const hi = Math.max(...row);
  const a = row.findIndex((v) => v > lo + (hi - lo) * 0.1);
  const b = row.findIndex((v) => v >= lo + (hi - lo) * 0.9);
  return b - a;
}

describe('Gaussian blur from box blurs', () => {
  it('picks three boxes whose spread adds up to the Gaussian’s', () => {
    // Whole-pixel boxes are coarse for the smallest blurs (the tiniest brushes), close after that.
    for (const [sigma, within] of [
      [1, 0.25],
      [3, 0.1],
      [12, 0.05],
      [40, 0.05],
    ]) {
      const variance = gaussBoxes(sigma).reduce((s, w) => s + (w * w - 1) / 12, 0);
      expect(Math.abs(Math.sqrt(variance) / sigma - 1)).toBeLessThan(within);
    }
  });

  it('keeps the total and spreads a point by about σ', () => {
    const w = 81;
    const buf = new Float32Array(w * w);
    buf[40 * w + 40] = 1000;
    gaussianBlur(buf, w, w, 1, 5);
    let sum = 0;
    let spread = 0;
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      sum += buf[y * w + x];
      spread += buf[y * w + x] * (x - 40) ** 2;
    }
    expect(sum).toBeCloseTo(1000, 0);
    expect(Math.sqrt(spread / sum)).toBeGreaterThan(4.3);
    expect(Math.sqrt(spread / sum)).toBeLessThan(5.7);
  });
});

describe('Blur filter', () => {
  const edge = (x: number): RGBA => (x < 100 ? [0, 0, 0, 255] : [255, 255, 255, 255]);

  it('softens an edge, wider with a bigger brush', () => {
    const narrow = run(blurFilter(20), 200, 8, edge);
    const wide = run(blurFilter(100), 200, 8, edge);
    const row = (r: { get: (x: number, y: number) => RGBA }) => Array.from({ length: 200 }, (_, x) => r.get(x, 4)[0]);
    const n = edgeWidth(row(narrow));
    const k = edgeWidth(row(wide));
    // 10–90 % of a Gaussian edge is about 2.56 σ (σ is a tenth of the size).
    expect(n).toBeGreaterThan(2.56 * blurSigma(20) * 0.7);
    expect(n).toBeLessThan(2.56 * blurSigma(20) * 1.4);
    expect(k).toBeGreaterThan(n * 3.5);
    // Far from the edge nothing changes.
    expect(narrow.get(10, 4)).toEqual([0, 0, 0, 255]);
  });

  it('does not darken colour next to transparency', () => {
    const r = run(blurFilter(40), 120, 8, (x) => (x < 60 ? [220, 30, 30, 255] : [0, 0, 0, 0]));
    for (let x = 50; x < 70; x++) {
      const [cr, cg, cb, ca] = r.get(x, 4);
      expect(ca).toBeGreaterThan(0);
      expect(ca).toBeLessThan(255);
      expect(Math.abs(cr - 220)).toBeLessThanOrEqual(1);
      expect(Math.abs(cg - 30)).toBeLessThanOrEqual(1);
      expect(Math.abs(cb - 30)).toBeLessThanOrEqual(1);
    }
  });
});

describe('Sharpen filter', () => {
  it('makes a soft edge steeper without halos past its two sides', () => {
    // A step from 80 to 170, softened as a blur leaves it.
    const soft = run(blurFilter(30), 80, 6, (x) => (x < 40 ? [80, 80, 80, 255] : [170, 170, 170, 255]));
    const r = run(sharpenFilter(120, 0), 80, 6, (x, y) => soft.get(x, y));
    const before = Array.from({ length: 80 }, (_, x) => soft.get(x, 3)[0]);
    const after = Array.from({ length: 80 }, (_, x) => r.get(x, 3)[0]);
    // Measured between the two flat sides.
    const across = (row: number[]) => row.findIndex((v) => v >= 80 + 90 * 0.9) - row.findIndex((v) => v > 80 + 90 * 0.1);
    expect(across(after)).toBeLessThan(across(before) * 0.85);
    // At most a touch past the flat sides (no bright or dark rims).
    expect(Math.min(...after)).toBeGreaterThanOrEqual(80 - 6);
    expect(Math.max(...after)).toBeLessThanOrEqual(170 + 6);
  });

  it('leaves differences under the threshold alone (smooth areas, noise)', () => {
    const noisy = (x: number, y: number): RGBA => {
      const v = 128 + (((x * 7 + y * 13) % 5) - 2);
      return [v, v, v, 255];
    };
    const r = run(sharpenFilter(40, 6), 40, 40, noisy);
    for (let y = 5; y < 35; y += 3) for (let x = 5; x < 35; x += 3) expect(r.get(x, y)).toEqual(noisy(x, y));
  });

  it('sharpens lightness only: a red and green edge gets no coloured fringe', () => {
    const r = run(sharpenFilter(60, 0), 60, 6, (x) => (x < 30 ? [200, 40, 40, 255] : [40, 160, 40, 255]));
    for (let x = 24; x < 30; x++) {
      const [cr, cg, cb] = r.get(x, 3);
      // Still red: no yellow (green rising) or magenta (blue rising) next to the edge.
      expect(cr).toBeGreaterThan(cg * 2.5);
      expect(Math.abs(cg - cb)).toBeLessThanOrEqual(8);
    }
    for (let x = 30; x < 36; x++) {
      const [cr, cg, cb] = r.get(x, 3);
      expect(cg).toBeGreaterThan(cr * 2.5);
      expect(Math.abs(cr - cb)).toBeLessThanOrEqual(8);
    }
  });
});
