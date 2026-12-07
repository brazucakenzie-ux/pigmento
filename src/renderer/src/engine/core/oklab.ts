/**
 * OKLab, a perceptual colour space (Björn Ottosson, 2020): L is lightness (0–1), and a and b
 * are colour, so changing L keeps hue and saturation as people see them. Retouch tools that
 * lighten, darken, saturate or sharpen work in it.
 */

/** sRGB byte → linear light, for every byte. */
const DECODE = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  DECODE[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Linear light (0–1) → sRGB (0–255, not rounded). */
export function encodeSrgb(v: number): number {
  const c = v <= 0 ? 0 : v >= 1 ? 1 : v;
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
}

/** sRGB bytes → OKLab, written into out[0..2] as L, a, b. */
export function toOklab(r: number, g: number, b: number, out: Float32Array | number[]): void {
  const lr = DECODE[r];
  const lg = DECODE[g];
  const lb = DECODE[b];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}

/** OKLab → linear sRGB (may be out of gamut: below 0 or above 1), written into out[0..2]. */
export function oklabToLinear(L: number, a: number, b: number, out: Float32Array | number[]): void {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  out[0] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  out[1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  out[2] = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
}

const tmp = new Float32Array(3);
const inGamut = (L: number, a: number, b: number): boolean => {
  oklabToLinear(L, a, b, tmp);
  const e = 1e-4;
  return tmp[0] >= -e && tmp[0] <= 1 + e && tmp[1] >= -e && tmp[1] <= 1 + e && tmp[2] >= -e && tmp[2] <= 1 + e;
};

/**
 * OKLab → sRGB (0–255, not rounded) into out[0..2]. A colour outside what the screen can show
 * either keeps its hue by losing saturation until it fits (`keepHue`), or has each channel
 * clipped (which shifts its hue).
 */
export function fromOklab(L: number, a: number, b: number, out: Float32Array | number[], keepHue = true): void {
  const l = L < 0 ? 0 : L > 1 ? 1 : L;
  let k = 1;
  if (keepHue && !inGamut(l, a, b)) {
    // The most saturation that fits, found by halving.
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(l, a * mid, b * mid)) lo = mid;
      else hi = mid;
    }
    k = lo;
  }
  oklabToLinear(l, a * k, b * k, tmp);
  out[0] = encodeSrgb(tmp[0]);
  out[1] = encodeSrgb(tmp[1]);
  out[2] = encodeSrgb(tmp[2]);
}
