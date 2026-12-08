import { describe, expect, it } from 'vitest';
import type { Dab, DabShape } from '@engine/brush/dab';
import { smudgeOp } from '@engine/brush/retouch';
import { Surface } from '@engine/raster/Surface';

const ROUND: DabShape = { tip: 'round', pixel: false, texture: null };
const RED = { r: 220, g: 30, b: 30, a: 255 };
const WHITE = { r: 255, g: 255, b: 255, a: 255 };
const dab = (x: number, y: number, size: number, alpha = 0.6, hardness = 0.5): Dab => ({ x, y, size, angle: 0, roundness: 1, hardness, alpha, color: { r: 0, g: 0, b: 0, a: 255 } });

/** Red on the left of x = 60, white to the right, 700 × 60. */
function redThenWhite(): Surface {
  const s = new Surface(700, 60);
  s.fillRect(s.bounds, WHITE);
  s.fillRect({ x: 0, y: 0, w: 60, h: 60 }, RED);
  return s;
}

/** Drags from x = 30 to 680 along the middle, dabs `every` px apart. */
function drag(s: Surface, strength: number, every = 2, size = 20, opts = {}): void {
  const op = smudgeOp(s, ROUND, null, strength, opts);
  for (let x = 30; x <= 680; x += every) op(dab(x, 30, size));
}

/** How red a pixel is, 0 (white) to 225 (the red's green channel gone). */
const redness = (s: Surface, x: number) => 255 - s.getPixel(x, 30).g;

describe('Smudge', () => {
  it('cleans itself: dragged from red into white, the colour fades out, further with more strength', () => {
    const far = (strength: number) => {
      const s = redThenWhite();
      drag(s, strength);
      return [120, 200, 300, 500].map((x) => redness(s, x));
    };
    const weak = far(0.3);
    const medium = far(0.6);
    const strong = far(0.9);
    // Fading along the way.
    for (const r of [weak, medium, strong]) for (let i = 1; i < r.length; i++) expect(r[i]).toBeLessThanOrEqual(r[i - 1]);
    // Gone, well before the end, unless strong.
    expect(weak[2]).toBeLessThan(5);
    expect(medium[3]).toBeLessThan(10);
    expect(strong[3]).toBeGreaterThan(medium[3] + 60);
  });

  it('at full strength drags the first colours all the way (finger painting through to the end)', () => {
    const s = redThenWhite();
    drag(s, 1);
    expect(redness(s, 660)).toBeGreaterThan(200);
  });

  it('smears alike whatever the brush’s spacing (it takes its own steps)', () => {
    const a = redThenWhite();
    const b = redThenWhite();
    drag(a, 0.6, 1);
    drag(b, 0.6, 7);
    for (const x of [100, 150, 200, 260]) expect(Math.abs(redness(a, x) - redness(b, x))).toBeLessThanOrEqual(3);
  });

  it('leaves no bands: a big smear changes smoothly along the stroke', () => {
    // Stripes over a grey ramp, smeared with a 120 px brush along a wave.
    const s = new Surface(800, 300);
    for (let x = 0; x < 800; x += 50) s.fillRect({ x, y: 0, w: 50, h: 150 }, x % 100 ? { r: 240, g: 200, b: 40, a: 255 } : { r: 40, g: 70, b: 210, a: 255 });
    for (let x = 0; x < 800; x++) s.fillRect({ x, y: 150, w: 1, h: 150 }, { r: x * 0.3, g: x * 0.3, b: x * 0.3, a: 255 });
    const op = smudgeOp(s, ROUND, null, 0.6);
    for (let x = 40; x <= 760; x += 9.6) op(dab(x, 150 + Math.sin((x / 720) * Math.PI * 2) * 30, 120, 0.6, 0));
    // Below the stripes no pixel stands out from its neighbours along the stroke (stamped bands
    // would, a step apart).
    let worst = 0;
    for (const y of [170, 190, 205, 220]) {
      for (let x = 100; x < 700; x++) {
        const g = (px: number) => s.getPixel(px, y).g;
        worst = Math.max(worst, Math.abs(g(x) - (g(x - 1) + g(x + 1)) / 2));
      }
    }
    expect(worst).toBeLessThanOrEqual(2);
  });

  it('with Finger painting starts the stroke with colour 1, then smears it out', () => {
    const s = new Surface(400, 60);
    s.fillRect(s.bounds, WHITE);
    const op = smudgeOp(s, ROUND, null, 0.7, { finger: { r: 30, g: 60, b: 210, a: 255 } });
    for (let x = 20; x <= 380; x += 2) op(dab(x, 30, 20));
    const near = s.getPixel(40, 30);
    expect(near.b).toBeGreaterThan(near.r + 60);
    // Further on it has mostly worn off (the brush keeps picking up the trail it lays, as a finger does).
    const far = s.getPixel(360, 30);
    expect(far.r).toBeGreaterThan(200);
    expect(far.b - far.r).toBeLessThan((near.b - near.r) / 4);
  });

  it('with Sample all layers picks up the picture as seen and lays it over the layer', () => {
    // An empty layer over a picture that is red, then white.
    const s = new Surface(700, 60);
    const picture = redThenWhite();
    // The picture as seen: the empty layer's own paint over the picture below.
    const seen = (r: { x: number; y: number; w: number; h: number }) => {
      const below = picture.readRect(r);
      const own = s.readRect(r);
      for (let i = 0; i < below.length; i += 4) {
        const a = own[i + 3] / 255;
        for (let c = 0; c < 3; c++) below[i + c] = own[i + c] * a + below[i + c] * (1 - a);
      }
      return below;
    };
    drag(s, 0.8, 2, 20, { seen });
    // The empty layer now holds red where the smear went past the edge, and nothing far from it.
    const p = s.getPixel(100, 30);
    expect(p.a).toBeGreaterThan(100);
    expect(p.r).toBeGreaterThan(p.g + 60);
    expect(s.getPixel(100, 2).a).toBe(0);
  });
});
