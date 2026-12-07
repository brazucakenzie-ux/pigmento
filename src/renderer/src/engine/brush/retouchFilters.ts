import { fromOklab, toOklab } from '../core/oklab';
import { toneWeight, type ToneRange } from './retouch';
import type { RetouchFilter } from './retouchStroke';

/** A filter of one pixel at a time: `fn` turns OKLab into OKLab, alpha untouched. */
function perPixel(fn: (lab: number[]) => void, keepHue: boolean): RetouchFilter {
  return {
    border: 0,
    apply(src, sw, _sh, ax, ay, w, h, out) {
      const lab = [0, 0, 0];
      const rgb = [0, 0, 0];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const s = ((y + ay) * sw + x + ax) * 4;
          const o = (y * w + x) * 4;
          out[o + 3] = src[s + 3];
          toOklab(src[s], src[s + 1], src[s + 2], lab);
          fn(lab);
          fromOklab(lab[0], lab[1], lab[2], rgb, keepHue);
          out[o] = rgb[0];
          out[o + 1] = rgb[1];
          out[o + 2] = rgb[2];
        }
      }
    },
  };
}

/**
 * Dodge (lighten) or burn (darken) a tonal range, in OKLab lightness so hue and saturation stay.
 * With Protect tones, colours never quite reach white or black, and a colour too saturated to
 * show at its new lightness loses saturation rather than shifting hue. Without it, the range can
 * go all the way, each channel clipped.
 */
export function toneFilter(mode: 'dodge' | 'burn', range: ToneRange, protect: boolean): RetouchFilter {
  const amount = protect ? 0.75 : 1;
  return perPixel((lab) => {
    const l = lab[0];
    const w = toneWeight(range, l) * amount;
    lab[0] = mode === 'dodge' ? l + (1 - l) * w : l * (1 - w);
  }, protect);
}

/** Sponge: saturate (twice the saturation, as much as fits) or desaturate (grey), keeping hue and lightness. */
export function spongeFilter(mode: 'saturate' | 'desaturate'): RetouchFilter {
  const k = mode === 'saturate' ? 2 : 0;
  return perPixel((lab) => {
    lab[1] *= k;
    lab[2] *= k;
  }, true);
}

/** Widths (odd) of three box blurs that together make a Gaussian of this σ. */
export function gaussBoxes(sigma: number, n = 3): number[] {
  const ideal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let lo = Math.floor(ideal);
  if (lo % 2 === 0) lo--;
  const hi = lo + 2;
  const m = Math.round((12 * sigma * sigma - n * lo * lo - 4 * n * lo - 3 * n) / (-4 * lo - 4));
  return Array.from({ length: n }, (_, i) => Math.max(1, i < m ? lo : hi));
}

/** How far (px) a Gaussian of this σ reads around each pixel. */
export function gaussBorder(sigma: number): number {
  return gaussBoxes(sigma).reduce((s, b) => s + (b - 1) / 2, 0);
}

/** One box blur along rows, `ch` channels interleaved, edges extended. */
function boxRows(src: Float32Array, dst: Float32Array, w: number, h: number, ch: number, r: number): void {
  const inv = 1 / (2 * r + 1);
  const last = w - 1;
  for (let y = 0; y < h; y++) {
    const row = y * w * ch;
    for (let c = 0; c < ch; c++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += src[row + Math.min(last, Math.max(0, i)) * ch + c];
      for (let x = 0; x < w; x++) {
        dst[row + x * ch + c] = sum * inv;
        sum += src[row + Math.min(last, x + r + 1) * ch + c] - src[row + Math.max(0, x - r) * ch + c];
      }
    }
  }
}

/** One box blur down columns, `ch` channels interleaved, edges extended. */
function boxCols(src: Float32Array, dst: Float32Array, w: number, h: number, ch: number, r: number): void {
  const inv = 1 / (2 * r + 1);
  const last = h - 1;
  const stride = w * ch;
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < ch; c++) {
      const col = x * ch + c;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += src[Math.min(last, Math.max(0, i)) * stride + col];
      for (let y = 0; y < h; y++) {
        dst[y * stride + col] = sum * inv;
        sum += src[Math.min(last, y + r + 1) * stride + col] - src[Math.max(0, y - r) * stride + col];
      }
    }
  }
}

/** A Gaussian blur of σ, in place, as three box blurs each way (fast at any size). */
export function gaussianBlur(buf: Float32Array, w: number, h: number, ch: number, sigma: number): void {
  if (sigma < 0.3) return;
  const tmp = new Float32Array(buf.length);
  for (const size of gaussBoxes(sigma)) {
    const r = (size - 1) / 2;
    if (r <= 0) continue;
    boxRows(buf, tmp, w, h, ch, r);
    boxCols(tmp, buf, w, h, ch, r);
  }
}

/** Blur: about a tenth of the brush's size wide (its Gaussian's σ). */
export const blurSigma = (size: number) => Math.max(0.6, size / 10);

/** A soft (Gaussian) blur, premultiplied so edges into transparency don't darken. */
export function blurFilter(size: number): RetouchFilter {
  const sigma = blurSigma(size);
  return {
    border: Math.ceil(gaussBorder(sigma)),
    apply(src, sw, sh, ax, ay, w, h, out) {
      const p = new Float32Array(sw * sh * 4);
      for (let i = 0; i < p.length; i += 4) {
        const a = src[i + 3];
        p[i] = src[i] * a;
        p[i + 1] = src[i + 1] * a;
        p[i + 2] = src[i + 2] * a;
        p[i + 3] = a;
      }
      gaussianBlur(p, sw, sh, 4, sigma);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const s = ((y + ay) * sw + x + ax) * 4;
          const o = (y * w + x) * 4;
          const a = p[s + 3];
          if (a <= 0.01) {
            out[o + 3] = 0;
            continue;
          }
          out[o] = p[s] / a;
          out[o + 1] = p[s + 1] / a;
          out[o + 2] = p[s + 2] / a;
          out[o + 3] = a;
        }
      }
    },
  };
}

/** How much a fully sharpened pixel moves from its surroundings' lightness. */
const SHARPEN_AMOUNT = 1.5;
/** How far (in OKLab lightness) a sharpened pixel may go past its neighbours' lightest or darkest. */
const OVERSHOOT = 0.02;

/** Sharpen reads a small area: σ grows a little with the brush, from 0.7 to 3 px. */
export const sharpenSigma = (size: number) => Math.min(3, 0.5 + size / 60);

/**
 * Sharpen: an unsharp mask on lightness only (OKLab L), so edges get crisper without coloured
 * fringes. Differences from the surroundings smaller than the threshold (0–255 levels) are left
 * alone (smooth areas, noise), and no pixel goes more than a touch past the lightest or darkest
 * of its neighbours (no halos).
 */
export function sharpenFilter(size: number, threshold: number): RetouchFilter {
  const sigma = sharpenSigma(size);
  const thr = Math.max(0, threshold) / 255;
  return {
    border: Math.ceil(gaussBorder(sigma)) + 1,
    apply(src, sw, sh, ax, ay, w, h, out) {
      const n = sw * sh;
      const L = new Float32Array(n);
      const A = new Float32Array(n);
      const B = new Float32Array(n);
      // Lightness weighted by alpha, and alpha, blurred together.
      const blur = new Float32Array(n * 2);
      const lab = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        const s = i * 4;
        toOklab(src[s], src[s + 1], src[s + 2], lab);
        L[i] = lab[0];
        A[i] = lab[1];
        B[i] = lab[2];
        const a = src[s + 3] / 255;
        blur[i * 2] = lab[0] * a;
        blur[i * 2 + 1] = a;
      }
      gaussianBlur(blur, sw, sh, 2, sigma);
      const rgb = [0, 0, 0];
      for (let y = 0; y < h; y++) {
        const sy = y + ay;
        for (let x = 0; x < w; x++) {
          const sx = x + ax;
          const i = sy * sw + sx;
          const o = (y * w + x) * 4;
          const s = i * 4;
          out[o + 3] = src[s + 3];
          const ba = blur[i * 2 + 1];
          const l = L[i];
          const detail = ba > 1e-4 ? l - blur[i * 2] / ba : 0;
          const m = Math.abs(detail);
          if (m <= thr || src[s + 3] === 0) {
            out[o] = src[s];
            out[o + 1] = src[s + 1];
            out[o + 2] = src[s + 2];
            continue;
          }
          let lo = l;
          let hi = l;
          for (let yy = Math.max(0, sy - 1); yy <= Math.min(sh - 1, sy + 1); yy++) {
            for (let xx = Math.max(0, sx - 1); xx <= Math.min(sw - 1, sx + 1); xx++) {
              const v = L[yy * sw + xx];
              if (v < lo) lo = v;
              if (v > hi) hi = v;
            }
          }
          const sharp = l + SHARPEN_AMOUNT * detail * ((m - thr) / m);
          fromOklab(Math.min(hi + OVERSHOOT, Math.max(lo - OVERSHOOT, sharp)), A[i], B[i], rgb);
          out[o] = rgb[0];
          out[o + 1] = rgb[1];
          out[o + 2] = rgb[2];
        }
      }
    },
  };
}
