import { rectIntersect, type Rect } from '../core/geometry';
import { maskAt, type MaskView } from '../raster/pixels';
import { TILE_SIZE, type Surface } from '../raster/Surface';
import { dabBounds, forEachDabPixel, type Dab, type DabShape } from './dab';
import type { DabOp } from './retouch';

/**
 * A changed copy of the picture that a retouch tool paints towards: blurred, sharpened,
 * lightened, darkened, more or less saturated.
 */
export interface RetouchFilter {
  /** How far (px) the filter reads around each pixel (0 for one pixel at a time). */
  readonly border: number;
  /**
   * Work out the changed copy of an area. `src` (straight RGBA, sw × sh) covers the area grown
   * by up to `border` on each side (less at the picture's edges); the area starts at (ax, ay)
   * in it and is w × h. Write straight RGBA, w × h, into `out`.
   */
  apply(src: Uint8ClampedArray, sw: number, sh: number, ax: number, ay: number, w: number, h: number, out: Uint8ClampedArray): void;
}

export interface FilterStrokeOptions {
  /** The pixels painted (a layer's, or a piece's own). */
  surface: Surface;
  filter: RetouchFilter;
  shape: DabShape;
  clip: MaskView | null;
  /** How far one stroke goes towards the changed copy, 0–1 (as opacity for paint). */
  strength: number;
  /** The brush's dab spacing (a fraction of its size), so how fast coverage builds doesn't depend on it. */
  spacing: number;
  /**
   * Sample all layers: the picture as seen in an area (straight RGBA). The changed copy is made
   * from it and painted over the layer. Null: from the layer itself, blended into it.
   */
  seen: ((r: Rect) => Uint8ClampedArray) | null;
}

/** Spacing at which a dab's alpha is taken as it is; at other spacings it's evened out. */
const REF_SPACING = 0.1;

const tileKey = (tx: number, ty: number) => ty * 65536 + tx;

/**
 * One stroke of Blur, Sharpen, Dodge and burn or Sponge. The stroke's coverage builds up in a
 * mask as a brush stroke's does (each dab adds its alpha over what's there), and every pixel is
 * the layer as it was before the stroke, blended towards the changed copy by coverage ×
 * strength. So one stroke never goes past the strength however often it passes, nothing it does
 * feeds back into what it reads, and each tile of the changed copy is worked out once.
 *
 * The surface must be inside an edit (`beginEdit`) while the stroke writes, as it is for every
 * brush stroke: the snapshot of how it was shares tiles, and only an edit copies a tile before
 * changing it.
 */
export class FilterStroke {
  private readonly before: Surface;
  /** The changed copy, by tile (straight RGBA). */
  private readonly changed = new Map<number, Uint8ClampedArray>();
  /** Coverage so far (0–1), by tile. */
  private readonly coverage = new Map<number, Float32Array>();
  /** Sample all layers: the picture as seen, by tile, read before the stroke writes there. */
  private readonly seenTiles = new Map<number, Uint8ClampedArray>();
  /** A dab's alpha is raised to this power, so coverage builds alike at any spacing. */
  private readonly evenOut: number;

  constructor(private readonly o: FilterStrokeOptions) {
    this.before = o.surface.snapshot();
    this.evenOut = Math.min(4, Math.max(0.05, o.spacing / REF_SPACING));
  }

  /** The source pixels of r (inside the surface): the picture as seen, or the layer before the stroke. */
  private source(r: Rect): Uint8ClampedArray {
    const seen = this.o.seen;
    if (!seen) return this.before.readRect(r);
    const out = new Uint8ClampedArray(r.w * r.h * 4);
    this.forTiles(r, (tx, ty, tr) => {
      const key = tileKey(tx, ty);
      let t = this.seenTiles.get(key);
      if (!t) {
        t = seen(tr);
        this.seenTiles.set(key, t);
      }
      const part = rectIntersect(tr, r)!;
      for (let y = part.y; y < part.y + part.h; y++) {
        const s = ((y - tr.y) * tr.w + (part.x - tr.x)) * 4;
        out.set(t.subarray(s, s + part.w * 4), ((y - r.y) * r.w + (part.x - r.x)) * 4);
      }
    });
    return out;
  }

  /** Calls fn for every tile overlapping r, with its rect clipped to the surface. */
  private forTiles(r: Rect, fn: (tx: number, ty: number, tr: Rect) => void): void {
    const s = this.o.surface;
    for (let ty = Math.floor(r.y / TILE_SIZE); ty <= Math.floor((r.y + r.h - 1) / TILE_SIZE); ty++) {
      for (let tx = Math.floor(r.x / TILE_SIZE); tx <= Math.floor((r.x + r.w - 1) / TILE_SIZE); tx++) {
        const tr = rectIntersect({ x: tx * TILE_SIZE, y: ty * TILE_SIZE, w: TILE_SIZE, h: TILE_SIZE }, s.bounds);
        if (tr) fn(tx, ty, tr);
      }
    }
  }

  /** The changed copy of a tile, worked out the first time the stroke reaches it. */
  private changedTile(tx: number, ty: number, tr: Rect): Uint8ClampedArray {
    const key = tileKey(tx, ty);
    let t = this.changed.get(key);
    if (t) return t;
    const b = this.o.filter.border;
    const area = b > 0 ? rectIntersect({ x: tr.x - b, y: tr.y - b, w: tr.w + b * 2, h: tr.h + b * 2 }, this.o.surface.bounds)! : tr;
    t = new Uint8ClampedArray(tr.w * tr.h * 4);
    this.o.filter.apply(this.source(area), area.w, area.h, tr.x - area.x, tr.y - area.y, tr.w, tr.h, t);
    this.changed.set(key, t);
    return t;
  }

  readonly op: DabOp = (d: Dab) => {
    const o = this.o;
    const box = rectIntersect(dabBounds(d), o.surface.bounds);
    if (!box) return null;
    // Every tile the dab touches gets its changed copy (and, sampling all layers, the picture as
    // seen there) before anything is written into it.
    const tiles = new Map<number, { tr: Rect; changed: Uint8ClampedArray; cov: Float32Array }>();
    this.forTiles(box, (tx, ty, tr) => {
      const key = tileKey(tx, ty);
      let cov = this.coverage.get(key);
      if (!cov) {
        cov = new Float32Array(TILE_SIZE * TILE_SIZE);
        this.coverage.set(key, cov);
      }
      tiles.set(key, { tr, changed: this.changedTile(tx, ty, tr), cov });
    });
    const out = o.surface.readRect(box);
    const base = this.before.readRect(box);
    const over = o.seen !== null;
    const k = this.evenOut;
    let last = -1;
    let tile: { tr: Rect; changed: Uint8ClampedArray; cov: Float32Array } | undefined;
    forEachDabPixel(d, o.shape, box, (x, y, c) => {
      const cov = o.clip ? c * (maskAt(o.clip, x, y) / 255) : c;
      if (cov <= 0) return;
      const tx = (x / TILE_SIZE) | 0;
      const ty = (y / TILE_SIZE) | 0;
      const key = tileKey(tx, ty);
      if (key !== last) {
        tile = tiles.get(key);
        last = key;
      }
      if (!tile) return;
      const a = 1 - (1 - Math.min(1, cov * d.alpha)) ** k;
      const ci = (y - ty * TILE_SIZE) * TILE_SIZE + (x - tx * TILE_SIZE);
      const now = tile.cov[ci] + a * (1 - tile.cov[ci]);
      tile.cov[ci] = now;
      const t = now * o.strength;
      const fi = ((y - tile.tr.y) * tile.tr.w + (x - tile.tr.x)) * 4;
      const i = ((y - box.y) * box.w + (x - box.x)) * 4;
      const f = tile.changed;
      const fa = f[fi + 3];
      const ba = base[i + 3];
      if (over) {
        // Sample all layers: the changed picture painted over the layer, t of the way.
        const sa = (fa / 255) * t;
        const oa = sa + (ba / 255) * (1 - sa);
        if (oa <= 0) {
          out[i + 3] = 0;
          return;
        }
        const kb = ((ba / 255) * (1 - sa)) / oa;
        const kf = sa / oa;
        out[i] = f[fi] * kf + base[i] * kb;
        out[i + 1] = f[fi + 1] * kf + base[i + 1] * kb;
        out[i + 2] = f[fi + 2] * kf + base[i + 2] * kb;
        out[i + 3] = Math.ceil(oa * 255 - 1e-6);
        return;
      }
      // Blended premultiplied, so transparent pixels don't darken what they mix with.
      const na = ba + (fa - ba) * t;
      if (na <= 0) {
        out[i + 3] = 0;
        return;
      }
      out[i] = (base[i] * ba + (f[fi] * fa - base[i] * ba) * t) / na;
      out[i + 1] = (base[i + 1] * ba + (f[fi + 1] * fa - base[i + 1] * ba) * t) / na;
      out[i + 2] = (base[i + 2] * ba + (f[fi + 2] * fa - base[i + 2] * ba) * t) / na;
      out[i + 3] = na;
    });
    o.surface.writeRect(box, { data: out, stride: box.w, ox: box.x, oy: box.y });
    return box;
  };
}
