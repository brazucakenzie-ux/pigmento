import { fromOklab, toOklab } from '../core/oklab';
import { toneWeight, type ToneRange } from './retouch';
import type { RetouchFilter } from './retouchStroke';

/** Colours remembered by a per-pixel filter (pictures repeat colours, flat areas most of all). */
const CACHE_SIZE = 1 << 16;

/**
 * toOklab, remembering colours by a hash of the colour (pictures repeat colours). Made per
 * stroke, so a filter's tiles share it.
 */
function oklabCache(): (r: number, g: number, b: number, out: Float32Array | number[]) => void {
  let keys: Int32Array | null = null;
  let labs: Float32Array | null = null;
  return (r, g, b, out) => {
    if (!keys || !labs) {
      keys = new Int32Array(CACHE_SIZE).fill(-1);
      labs = new Float32Array(CACHE_SIZE * 3);
    }
    const key = (r << 16) | (g << 8) | b;
    const slot = Math.imul(key, 0x9e3779b1) >>> 16;
    const j = slot * 3;
    if (keys[slot] !== key) {
      toOklab(r, g, b, out);
      keys[slot] = key;
      labs[j] = out[0];
      labs[j + 1] = out[1];
      labs[j + 2] = out[2];
      return;
    }
    out[0] = labs[j];
    out[1] = labs[j + 1];
    out[2] = labs[j + 2];
  };
}

/** A filter of one pixel at a time: `fn` turns OKLab into OKLab, alpha untouched. */
function perPixel(fn: (lab: number[]) => void, keepHue: boolean): RetouchFilter {
  // Colour in (24-bit, −1 for none) → colour out, by a hash of the colour in.
  let keys: Int32Array | null = null;
  let values: Int32Array | null = null;
  return {
    border: 0,
    apply(src, sw, _sh, ax, ay, w, h, out) {
      if (!keys || !values) {
        keys = new Int32Array(CACHE_SIZE).fill(-1);
        values = new Int32Array(CACHE_SIZE);
      }
      const lab = [0, 0, 0];
      const rgb = [0, 0, 0];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const s = ((y + ay) * sw + x + ax) * 4;
          const o = (y * w + x) * 4;
          out[o + 3] = src[s + 3];
          const key = (src[s] << 16) | (src[s + 1] << 8) | src[s + 2];
          const slot = Math.imul(key, 0x9e3779b1) >>> 16;
          if (keys[slot] === key) {
            const v = values[slot];
            out[o] = v >> 16;
            out[o + 1] = (v >> 8) & 255;
            out[o + 2] = v & 255;
            continue;
          }
          toOklab(src[s], src[s + 1], src[s + 2], lab);
          fn(lab);
          fromOklab(lab[0], lab[1], lab[2], rgb, keepHue);
          out[o] = rgb[0];
          out[o + 1] = rgb[1];
          out[o + 2] = rgb[2];
          keys[slot] = key;
          values[slot] = (out[o] << 16) | (out[o + 1] << 8) | out[o + 2];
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
function boxRows(src: Float32Array, dst: Float32Array, w: number, h: number, ch: number, r: number, sum: Float64Array): void {
  const inv = 1 / (2 * r + 1);
  const last = w - 1;
  for (let y = 0; y < h; y++) {
    const row = y * w * ch;
    for (let c = 0; c < ch; c++) sum[c] = 0;
    for (let i = -r; i <= r; i++) {
      const k = row + (i < 0 ? 0 : i > last ? last : i) * ch;
      for (let c = 0; c < ch; c++) sum[c] += src[k + c];
    }
    for (let x = 0; x < w; x++) {
      const o = row + x * ch;
      const add = row + (x + r + 1 > last ? last : x + r + 1) * ch;
      const sub = row + (x - r < 0 ? 0 : x - r) * ch;
      for (let c = 0; c < ch; c++) {
        dst[o + c] = sum[c] * inv;
        sum[c] += src[add + c] - src[sub + c];
      }
    }
  }
}

/** One box blur down columns, `ch` channels interleaved, edges extended (a row at a time, a running sum per column). */
function boxCols(src: Float32Array, dst: Float32Array, w: number, h: number, ch: number, r: number, sum: Float64Array): void {
  const inv = 1 / (2 * r + 1);
  const last = h - 1;
  const stride = w * ch;
  sum.fill(0, 0, stride);
  for (let i = -r; i <= r; i++) {
    const row = (i < 0 ? 0 : i > last ? last : i) * stride;
    for (let k = 0; k < stride; k++) sum[k] += src[row + k];
  }
  for (let y = 0; y < h; y++) {
    const o = y * stride;
    const add = (y + r + 1 > last ? last : y + r + 1) * stride;
    const sub = (y - r < 0 ? 0 : y - r) * stride;
    for (let k = 0; k < stride; k++) {
      dst[o + k] = sum[k] * inv;
      sum[k] += src[add + k] - src[sub + k];
    }
  }
}

/** A Gaussian blur of σ, in place, as three box blurs each way (fast at any size). */
export function gaussianBlur(buf: Float32Array, w: number, h: number, ch: number, sigma: number): void {
  if (sigma < 0.3) return;
  const tmp = new Float32Array(buf.length);
  const sum = new Float64Array(Math.max(ch, w * ch));
  for (const size of gaussBoxes(sigma)) {
    const r = (size - 1) / 2;
    if (r <= 0) continue;
    boxRows(buf, tmp, w, h, ch, r, sum);
    boxCols(tmp, buf, w, h, ch, r, sum);
  }
}

/** Blur: about a tenth of the brush's size wide (its Gaussian's σ). */
export const blurSigma = (size: number) => Math.max(0.6, size / 10);

/**
 * A wide blur is worked out on a grid this many pixels apart (a quarter of σ), then filled in
 * between: the same picture, as nothing that fine survives a blur that wide, at a fraction of the work.
 */
export const blurStep = (sigma: number) => Math.max(1, Math.floor(sigma / 4));

/** Straight RGBA back from premultiplied (a 0–255), into out at o. */
function unpremultiply(p: Float32Array, s: number, out: Uint8ClampedArray, o: number): void {
  const a = p[s + 3];
  if (a <= 0.01) {
    out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
    return;
  }
  out[o] = p[s] / a;
  out[o + 1] = p[s + 1] / a;
  out[o + 2] = p[s + 2] / a;
  out[o + 3] = a;
}

/**
 * A soft (Gaussian) blur, premultiplied so edges into transparency don't darken. Wide ones are
 * worked out on a coarser grid (blurStep) lined up with the picture, so tiles meet seamlessly.
 */
export function blurFilter(size: number): RetouchFilter {
  const sigma = blurSigma(size);
  const step = blurStep(sigma);
  if (step === 1) {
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
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) unpremultiply(p, ((y + ay) * sw + x + ax) * 4, out, (y * w + x) * 4);
      },
    };
  }
  // Averaging blocks of step × step and filling in between (bilinear) spread the picture too, so
  // the coarse blur makes up the rest of σ.
  const coarse = Math.sqrt(Math.max(0.25, sigma * sigma - (step * step - 1) / 12 - (step * step) / 6)) / step;
  return {
    // The coarse blur's reach, plus a block each side to line the grid up and fill in from.
    border: Math.ceil(gaussBorder(coarse) * step) + step * 2,
    apply(src, sw, sh, ax, ay, w, h, out, ox = 0, oy = 0) {
      // Blocks in picture coordinates: block (bx, by) holds pixels bx·step … bx·step + step − 1.
      const bx0 = Math.floor(ox / step);
      const by0 = Math.floor(oy / step);
      const cw = Math.floor((ox + sw - 1) / step) - bx0 + 1;
      const ch = Math.floor((oy + sh - 1) / step) - by0 + 1;
      const p = new Float32Array(cw * ch * 4);
      const n = new Float32Array(cw * ch);
      const colCell = new Int32Array(sw);
      for (let x = 0; x < sw; x++) colCell[x] = Math.floor((ox + x) / step) - bx0;
      for (let y = 0; y < sh; y++) {
        const row = (Math.floor((oy + y) / step) - by0) * cw;
        let i = y * sw * 4;
        for (let x = 0; x < sw; x++, i += 4) {
          const c = row + colCell[x];
          const a = src[i + 3];
          const k = c * 4;
          p[k] += src[i] * a;
          p[k + 1] += src[i + 1] * a;
          p[k + 2] += src[i + 2] * a;
          p[k + 3] += a;
          n[c]++;
        }
      }
      for (let c = 0; c < n.length; c++) {
        const k = 1 / n[c];
        p[c * 4] *= k;
        p[c * 4 + 1] *= k;
        p[c * 4 + 2] *= k;
        p[c * 4 + 3] *= k;
      }
      gaussianBlur(p, cw, ch, 4, coarse);
      // Filled in between block centres (each at its block's middle), bilinear.
      const at = (pos: number, cells: number) => {
        const u = Math.min(cells - 1, Math.max(0, pos));
        const u0 = Math.max(0, Math.min(cells - 2, Math.floor(u)));
        return { u0, f: cells > 1 ? u - u0 : 0, next: cells > 1 ? 1 : 0 };
      };
      const cols = Array.from({ length: w }, (_, x) => at((ox + ax + x + 0.5) / step - 0.5 - bx0, cw));
      const c0 = new Int32Array(w);
      const fx = new Float32Array(w);
      const dx = cols[0].next * 4;
      for (let x = 0; x < w; x++) {
        c0[x] = cols[x].u0 * 4;
        fx[x] = cols[x].f;
      }
      for (let y = 0; y < h; y++) {
        const v = at((oy + ay + y + 0.5) / step - 0.5 - by0, ch);
        const top = v.u0 * cw * 4;
        const bottom = top + v.next * cw * 4;
        const fy = v.f;
        let o = y * w * 4;
        for (let x = 0; x < w; x++, o += 4) {
          const t0 = top + c0[x];
          const b0 = bottom + c0[x];
          const f = fx[x];
          const a0 = p[t0 + 3] + (p[t0 + dx + 3] - p[t0 + 3]) * f;
          const a1 = p[b0 + 3] + (p[b0 + dx + 3] - p[b0 + 3]) * f;
          const a = a0 + (a1 - a0) * fy;
          if (a <= 0.01) {
            out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
            continue;
          }
          const inv = 1 / a;
          for (let j = 0; j < 3; j++) {
            const q0 = p[t0 + j] + (p[t0 + dx + j] - p[t0 + j]) * f;
            const q1 = p[b0 + j] + (p[b0 + dx + j] - p[b0 + j]) * f;
            out[o + j] = (q0 + (q1 - q0) * fy) * inv;
          }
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
  const lab = oklabCache();
  // Scratch space, kept from tile to tile of a stroke.
  let L = new Float32Array(0);
  let A = L;
  let B = L;
  let blur = L;
  return {
    border: Math.ceil(gaussBorder(sigma)) + 1,
    apply(src, sw, sh, ax, ay, w, h, out) {
      const n = sw * sh;
      if (L.length < n) {
        L = new Float32Array(n);
        A = new Float32Array(n);
        B = new Float32Array(n);
        blur = new Float32Array(n * 2);
      }
      // Lightness weighted by alpha, and alpha, blurred together; where every pixel is opaque
      // (most pictures), lightness alone.
      let opaque = true;
      for (let i = 3; i < n * 4; i += 4) {
        if (src[i] !== 255) {
          opaque = false;
          break;
        }
      }
      const ch = opaque ? 1 : 2;
      const c = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        const s = i * 4;
        lab(src[s], src[s + 1], src[s + 2], c);
        L[i] = c[0];
        A[i] = c[1];
        B[i] = c[2];
        if (opaque) blur[i] = c[0];
        else {
          const a = src[s + 3] / 255;
          blur[i * 2] = c[0] * a;
          blur[i * 2 + 1] = a;
        }
      }
      gaussianBlur(blur.subarray(0, n * ch), sw, sh, ch, sigma);
      const rgb = [0, 0, 0];
      for (let y = 0; y < h; y++) {
        const sy = y + ay;
        for (let x = 0; x < w; x++) {
          const sx = x + ax;
          const i = sy * sw + sx;
          const o = (y * w + x) * 4;
          const s = i * 4;
          out[o + 3] = src[s + 3];
          const l = L[i];
          const ba = opaque ? 1 : blur[i * 2 + 1];
          const detail = ba > 1e-4 ? l - blur[i * ch] / ba : 0;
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
