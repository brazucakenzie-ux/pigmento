import { describe, expect, it } from 'vitest';
import { blurFilter, blurSigma, blurStep, gaussBoxes, gaussianBlur, sharpenFilter, spongeFilter, toneFilter } from '@engine/brush/retouchFilters';
import type { RetouchFilter } from '@engine/brush/retouchStroke';
import { toOklab } from '@engine/core/oklab';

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

  it('works a wide blur out on a coarser grid, close to the exact Gaussian', () => {
    const size = 300;
    const sigma = blurSigma(size);
    expect(blurStep(sigma)).toBeGreaterThan(1);
    // An edge, a bright square and fine stripes (gone in a blur this wide).
    const w = 520;
    const h = 40;
    const value = (x: number, y: number) => (x > 300 && x < 330 ? 250 : x < 260 ? 30 : 200) + (x < 120 ? (Math.floor(x / 11) % 2) * 60 : 0) + (y % 2) * 3;
    const r = run(blurFilter(size), w, h, (x, y) => [value(x, y), 80, 80, 255]);
    const exact = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) exact[y * w + x] = value(x, y);
    gaussianBlur(exact, w, h, 1, sigma);
    // Away from the picture's ends (which both extend, each its own way).
    let worst = 0;
    for (let x = 100; x < w - 100; x++) worst = Math.max(worst, Math.abs(r.get(x, 20)[0] - exact[20 * w + x]));
    expect(worst).toBeLessThanOrEqual(2);
  });

  it('gives the same pixels for a tile whichever area around it it is worked out from', () => {
    const f = blurFilter(240);
    const pic = (x: number, y: number): RGBA => [(x * 7 + y * 3) % 256, (x * x + y) % 256, x > 300 ? 250 : 20, x % 97 < 50 ? 255 : 90];
    // The same 64 × 64 tile at (320, 320), from areas starting at different places.
    const tile = (left: number, top: number) => {
      const sw = 320 - left + 64 + f.border;
      const sh = 320 - top + 64 + f.border;
      const src = new Uint8ClampedArray(sw * sh * 4);
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) src.set(pic(x + left, y + top), (y * sw + x) * 4);
      const out = new Uint8ClampedArray(64 * 64 * 4);
      f.apply(src, sw, sh, 320 - left, 320 - top, 64, 64, out, left, top);
      return out;
    };
    const a = tile(320 - f.border, 320 - f.border);
    const b = tile(320 - f.border - 37, 320 - f.border - 13);
    let worst = 0;
    for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('does not darken colour next to transparency', () => {
    for (const [size, w] of [
      [40, 120],
      [200, 300],
    ]) {
      const r = run(blurFilter(size), w, 8, (x) => (x < w / 2 ? [220, 30, 30, 255] : [0, 0, 0, 0]));
      for (let x = w / 2 - 10; x < w / 2 + 10; x++) {
        const [cr, cg, cb, ca] = r.get(x, 4);
        expect(ca).toBeGreaterThan(0);
        expect(ca).toBeLessThan(255);
        expect(Math.abs(cr - 220)).toBeLessThanOrEqual(1);
        expect(Math.abs(cg - 30)).toBeLessThanOrEqual(1);
        expect(Math.abs(cb - 30)).toBeLessThanOrEqual(1);
      }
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

/** OKLab lightness, chroma and hue (degrees) of a colour. */
function lch(c: RGBA | number[]): { l: number; c: number; h: number } {
  const lab = [0, 0, 0];
  toOklab(Math.round(c[0]), Math.round(c[1]), Math.round(c[2]), lab);
  return { l: lab[0], c: Math.hypot(lab[1], lab[2]), h: (Math.atan2(lab[2], lab[1]) * 180) / Math.PI };
}
const hueGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const one = (f: RetouchFilter, c: RGBA): RGBA => run(f, 1, 1, () => c).get(0, 0);

describe('Dodge, burn and sponge filters', () => {
  it('dodge lightens and burn darkens their range, leaving alpha alone', () => {
    const grey: RGBA = [128, 128, 128, 200];
    const lighter = one(toneFilter('dodge', 'midtones', true), grey);
    const darker = one(toneFilter('burn', 'midtones', true), grey);
    expect(lighter[0]).toBeGreaterThan(170);
    expect(darker[0]).toBeLessThan(90);
    expect(lighter[3]).toBe(200);
    // Shadows leave highlights alone.
    expect(one(toneFilter('dodge', 'shadows', true), [235, 235, 235, 255])).toEqual([235, 235, 235, 255]);
  });

  it('keep hue, and more colour than mixing with white or black to the same lightness (no washed-out or muddy colours)', () => {
    for (const colour of [
      [180, 60, 60, 255],
      [60, 150, 80, 255],
      [70, 90, 200, 255],
    ] as RGBA[]) {
      const was = lch(colour);
      for (const mode of ['dodge', 'burn'] as const) {
        const out = lch(one(toneFilter(mode, 'midtones', true), colour));
        expect(hueGap(out.h, was.h)).toBeLessThan(3);
        // The old way: mix towards white (dodge) or black (burn) until as light or dark.
        const to = mode === 'dodge' ? 255 : 0;
        let lo = 0;
        let hi = 1;
        for (let i = 0; i < 30; i++) {
          const k = (lo + hi) / 2;
          const l = lch(colour.slice(0, 3).map((v) => v + (to - v) * k)).l;
          if (mode === 'dodge' ? l < out.l : l > out.l) lo = k;
          else hi = k;
        }
        const mixed = lch(colour.slice(0, 3).map((v) => v + (to - v) * lo));
        expect(out.c).toBeGreaterThanOrEqual(mixed.c - 0.005);
      }
    }
  });

  it('with Protect tones never reach white, and keep hue where a colour is too saturated to fit', () => {
    const nearWhite: RGBA = [240, 240, 240, 255];
    expect(one(toneFilter('dodge', 'highlights', true), nearWhite)[0]).toBeLessThan(255);
    expect(one(toneFilter('dodge', 'highlights', false), nearWhite)[0]).toBe(255);
    const blue: RGBA = [40, 70, 210, 255];
    const kept = hueGap(lch(one(toneFilter('dodge', 'midtones', true), blue)).h, lch(blue).h);
    const clipped = hueGap(lch(one(toneFilter('dodge', 'midtones', false), blue)).h, lch(blue).h);
    expect(kept).toBeLessThan(2.5);
    expect(clipped).toBeGreaterThan(kept);
  });

  it('sponge desaturates to grey and saturates, keeping hue and lightness', () => {
    const muted: RGBA = [150, 110, 90, 255];
    const grey = one(spongeFilter('desaturate'), muted);
    expect(Math.max(grey[0], grey[1], grey[2]) - Math.min(grey[0], grey[1], grey[2])).toBeLessThanOrEqual(1);
    expect(Math.abs(lch(grey).l - lch(muted).l)).toBeLessThan(0.01);
    const rich = lch(one(spongeFilter('saturate'), muted));
    expect(rich.c).toBeGreaterThan(lch(muted).c * 1.6);
    expect(hueGap(rich.h, lch(muted).h)).toBeLessThan(2);
    expect(Math.abs(rich.l - lch(muted).l)).toBeLessThan(0.01);
  });
});
