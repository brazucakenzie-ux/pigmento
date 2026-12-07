import { describe, expect, it } from 'vitest';
import { encodeSrgb, encodeSrgbExact, fromOklab, oklabToLinear, toOklab } from '@engine/core/oklab';

describe('OKLab', () => {
  it('encodes linear light to sRGB from a table within a hundredth of a level', () => {
    let worst = 0;
    for (let i = 0; i <= 100_000; i++) {
      const v = (i / 100_000) ** 2.2;
      worst = Math.max(worst, Math.abs(encodeSrgb(v) - encodeSrgbExact(v)));
    }
    expect(worst).toBeLessThan(0.01);
    expect(encodeSrgb(-0.5)).toBe(0);
    expect(encodeSrgb(2)).toBe(255);
  });

  it('turns colours into OKLab and back to within half a level, greys with no colour', () => {
    const lab = [0, 0, 0];
    const rgb = [0, 0, 0];
    for (let r = 0; r < 256; r += 15) {
      for (let g = 0; g < 256; g += 15) {
        for (let b = 0; b < 256; b += 15) {
          toOklab(r, g, b, lab);
          fromOklab(lab[0], lab[1], lab[2], rgb);
          expect(Math.abs(rgb[0] - r)).toBeLessThan(0.5);
          expect(Math.abs(rgb[1] - g)).toBeLessThan(0.5);
          expect(Math.abs(rgb[2] - b)).toBeLessThan(0.5);
        }
      }
    }
    toOklab(128, 128, 128, lab);
    expect(Math.hypot(lab[1], lab[2])).toBeLessThan(1e-4);
  });

  it('fits a colour too saturated to show by losing saturation, not hue', () => {
    // A blue lightened past what the screen can show at that saturation.
    const lab = [0, 0, 0];
    toOklab(40, 70, 210, lab);
    const rgb = [0, 0, 0];
    fromOklab(0.8, lab[1], lab[2], rgb);
    const lin = [0, 0, 0];
    oklabToLinear(0.8, lab[1], lab[2], lin);
    expect(Math.max(...lin)).toBeGreaterThan(1);
    for (const c of rgb) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(255);
    }
    const back = [0, 0, 0];
    toOklab(Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2]), back);
    const hue = (a: number, b: number) => (Math.atan2(b, a) * 180) / Math.PI;
    expect(Math.abs(hue(back[1], back[2]) - hue(lab[1], lab[2]))).toBeLessThan(2);
    expect(Math.abs(back[0] - 0.8)).toBeLessThan(0.01);
  });
});
