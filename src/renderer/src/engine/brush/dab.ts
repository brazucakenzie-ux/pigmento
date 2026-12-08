import type { RGBA } from '../core/color';
import type { Rect } from '../core/geometry';
import type { PixelView } from '../raster/pixels';
import type { Surface } from '../raster/Surface';
import { sampleMask, textureStore, tipLevel, tipStore, type Mask, type TipMask } from './tips';
import type { BrushSettings, TextureMode } from './types';

/** One stamp of the tip, fully worked out (dynamics, jitter and scatter already applied). */
export interface Dab {
  x: number;
  y: number;
  /** Diameter in px. */
  size: number;
  /** Radians. */
  angle: number;
  roundness: number;
  hardness: number;
  /** Paint this dab adds, 0–1. */
  alpha: number;
  color: RGBA;
}

/** How a dab's tip covers a pixel: the shape, aliasing and grain shared by every dab of a stroke. */
export interface DabShape {
  tip: 'round' | 'square' | TipMask;
  pixel: boolean;
  texture: { mask: Mask; scale: number; depth: number; mode: TextureMode } | null;
}

/** The pixels a dab can touch. */
export function dabBounds(d: Dab): Rect {
  const r = d.size / 2 + 1;
  return { x: Math.floor(d.x - r), y: Math.floor(d.y - r), w: Math.ceil(r * 2) + 1, h: Math.ceil(r * 2) + 1 };
}

function smooth(t: number): number {
  return t >= 1 ? 0 : 1 - t * t * (3 - 2 * t);
}

/**
 * A plain (round or square) tip's coverage at `dist` from its centre (1 at the rim), for its
 * hardness (0–1) and anti-aliasing width (in the same units): 0 outside.
 */
export function tipCoverage(dist: number, hard: number, aa: number): number {
  if (dist >= 1 + aa) return 0;
  const cov = Math.min(1, (1 - dist) / aa + 0.5);
  if (hard < 1 && dist > hard) {
    const fall = smooth((dist - hard) / (1 - hard));
    if (fall < cov) return fall;
  }
  return cov;
}

/**
 * Calls `fn(x, y, coverage)` for every pixel of `sub` the dab covers (coverage 0–1). The tip is
 * rotated by the dab's angle and squashed by its roundness.
 */
export function forEachDabPixel(d: Dab, shape: DabShape, sub: Rect, fn: (x: number, y: number, cov: number) => void): void {
  const rx = Math.max(0.5, d.size / 2);
  const ry = Math.max(0.5, rx * Math.min(1, Math.max(0.05, d.roundness)));
  const c = Math.cos(d.angle);
  const s = Math.sin(d.angle);
  const hard = Math.min(1, Math.max(0, d.hardness));
  const tip = shape.tip;
  const level = typeof tip === 'object' ? tipLevel(tip, d.size) : null;
  const tex = shape.texture;
  const grain = (x: number, y: number) => {
    if (!tex) return 1;
    const tx = Math.floor(x / tex.scale) % tex.mask.w;
    const ty = Math.floor(y / tex.scale) % tex.mask.h;
    return tex.mask.data[(ty < 0 ? ty + tex.mask.h : ty) * tex.mask.w + (tx < 0 ? tx + tex.mask.w : tx)] / 255;
  };
  if (shape.pixel && !level) {
    // Pixel art: an exact footprint of whole pixels (as Paint's pencil), grain then a threshold.
    const sz = Math.max(1, Math.round(d.size));
    const x0 = Math.floor(d.x - sz / 2 + 0.5);
    const y0 = Math.floor(d.y - sz / 2 + 0.5);
    const cx = x0 + sz / 2;
    const cy = y0 + sz / 2;
    const r2 = (sz / 2) * (sz / 2);
    for (let y = Math.max(sub.y, y0); y < Math.min(sub.y + sub.h, y0 + sz); y++) {
      for (let x = Math.max(sub.x, x0); x < Math.min(sub.x + sub.w, x0 + sz); x++) {
        if (tip === 'round' && sz > 2 && (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > r2) continue;
        const g = grain(x, y);
        const cov = tex ? (tex.mode === 'subtract' ? 1 - tex.depth * (1 - g) : 1 - tex.depth * (1 - g)) : 1;
        if (cov >= 0.5) fn(x, y, 1);
      }
    }
    return;
  }
  // Anti-aliasing width in the tip's own units.
  const aa = 1 / Math.min(rx, ry);
  for (let y = sub.y; y < sub.y + sub.h; y++) {
    const dy = y + 0.5 - d.y;
    for (let x = sub.x; x < sub.x + sub.w; x++) {
      const dx = x + 0.5 - d.x;
      const u = (dx * c + dy * s) / rx;
      const v = (-dx * s + dy * c) / ry;
      let cov: number;
      if (level) {
        if (u < -1 || u > 1 || v < -1 || v > 1) continue;
        cov = sampleMask(level, (u + 1) / 2, (v + 1) / 2);
      } else {
        const dist = tip === 'square' ? Math.max(Math.abs(u), Math.abs(v)) : Math.sqrt(u * u + v * v);
        if (dist >= 1 + aa) continue;
        cov = tipCoverage(dist, hard, aa);
      }
      if (cov <= 0) continue;
      if (tex) {
        const g = grain(x, y);
        cov = tex.mode === 'subtract' ? Math.max(0, cov - tex.depth * (1 - g)) : cov * (1 - tex.depth * (1 - g));
      }
      if (shape.pixel) cov = cov >= 0.5 ? 1 : 0;
      if (cov <= 0) continue;
      fn(x, y, cov);
    }
  }
}

/** Most steps in a plain round dab's table of coverage by squared distance. */
const RING_MAX = 4096;

/**
 * Fills in a dab's coverage, as forEachDabPixel gives it, for every pixel of a box (row by row,
 * box.w × box.h, 0 where it doesn't reach). Plain round dabs (no image tip, grain, pixel mode or
 * squash) take it from a table by squared distance, kept while the size and hardness stay the
 * same, and visit only the pixels inside the circle: much faster for big brushes.
 */
export class DabCoverage {
  private readonly table = new Float32Array(RING_MAX + 1);
  private r = -1;
  private hard = -1;
  private lim2 = 0;
  private scale = 0;

  /**
   * For a plain round dab, its coverage table by squared distance in radii (`table[(q * scale) | 0]`
   * for q = squared distance / r², nothing at q ≥ lim2); null for other dabs.
   */
  round(d: Dab, shape: DabShape): { table: Float32Array; lim2: number; scale: number; r: number } | null {
    if (shape.tip !== 'round' || shape.pixel || shape.texture || d.roundness < 1) return null;
    this.prepare(d);
    return { table: this.table, lim2: this.lim2, scale: this.scale, r: this.r };
  }

  private prepare(d: Dab): void {
    const r = Math.max(0.5, d.size / 2);
    const hard = Math.min(1, Math.max(0, d.hardness));
    if (r !== this.r || hard !== this.hard) {
      const aa = 1 / r;
      this.lim2 = (1 + aa) * (1 + aa);
      // About a 128th of a pixel apart at the rim.
      const steps = Math.min(RING_MAX, Math.max(256, Math.ceil(r * 64)));
      for (let i = 0; i <= steps; i++) this.table[i] = tipCoverage(Math.sqrt((i / steps) * this.lim2), hard, aa);
      this.scale = steps / this.lim2;
      this.r = r;
      this.hard = hard;
    }
  }

  fill(d: Dab, shape: DabShape, box: Rect, out: Float32Array): void {
    out.fill(0, 0, box.w * box.h);
    if (shape.tip !== 'round' || shape.pixel || shape.texture || d.roundness < 1) {
      forEachDabPixel(d, shape, box, (x, y, c) => (out[(y - box.y) * box.w + (x - box.x)] = c));
      return;
    }
    this.prepare(d);
    const r = this.r;
    const { table, lim2, scale } = this;
    const inv2 = 1 / (r * r);
    for (let y = box.y; y < box.y + box.h; y++) {
      const dy = y + 0.5 - d.y;
      const dy2 = dy * dy * inv2;
      if (dy2 >= lim2) continue;
      const half = Math.sqrt(lim2 - dy2) * r;
      const xa = Math.max(box.x, Math.floor(d.x - 0.5 - half));
      const xb = Math.min(box.x + box.w - 1, Math.ceil(d.x - 0.5 + half));
      const row = (y - box.y) * box.w - box.x;
      for (let x = xa; x <= xb; x++) {
        const dx = x + 0.5 - d.x;
        const q = dx * dx * inv2 + dy2;
        if (q < lim2) out[row + x] = table[(q * scale) | 0];
      }
    }
  }
}

/** Paint a dab onto a pixel view: its colour laid over what's there with alpha × coverage. */
export function paintDab(view: PixelView, sub: Rect, d: Dab, shape: DabShape): void {
  const data = view.data;
  const { r, g, b, a } = d.color;
  const ca = (a / 255) * d.alpha;
  forEachDabPixel(d, shape, sub, (x, y, cov) => {
    const sa = ca * cov;
    if (sa <= 0) return;
    const i = ((y - view.oy) * view.stride + (x - view.ox)) * 4;
    const da = data[i + 3] / 255;
    const oa = sa + da * (1 - sa);
    if (oa <= 0) return;
    const k = (da * (1 - sa)) / oa;
    const t = sa / oa;
    data[i] = r * t + data[i] * k;
    data[i + 1] = g * t + data[i + 1] * k;
    data[i + 2] = b * t + data[i + 2] * k;
    // Rounded up: with half-to-even rounding, low-flow dabs would stall at 254 and never cover.
    data[i + 3] = Math.ceil(oa * 255 - 1e-6);
  });
}

/** Paint a dab into a surface (only the tiles it touches are created). */
export function paintDabInto(surface: Surface, d: Dab, shape: DabShape): Rect | null {
  const box = dabBounds(d);
  let touched: Rect | null = null;
  surface.forEachTile(
    box,
    (view, sub) => {
      paintDab(view, sub, d, shape);
      touched = touched ? union(touched, sub) : sub;
    },
    true,
  );
  return touched;
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** The tip and grain a brush's dabs use (image tips and textures come from their stores). */
export function dabShapeOf(s: BrushSettings): DabShape {
  const tip = s.tip.kind === 'image' ? (tipStore.get(s.tip.id) ?? 'round') : s.tip.kind;
  const tex = s.texture ? textureStore.get(s.texture.id) : undefined;
  return {
    tip,
    pixel: s.pixel,
    texture: tex && s.texture ? { mask: tex, scale: Math.max(0.25, s.texture.scale), depth: Math.min(1, Math.max(0, s.texture.depth)), mode: s.texture.mode } : null,
  };
}

