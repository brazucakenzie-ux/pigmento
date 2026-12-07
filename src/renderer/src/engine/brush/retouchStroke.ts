import { rectIntersect, rectUnion, type Rect } from '../core/geometry';
import { maskAt, type MaskView } from '../raster/pixels';
import { TILE_SIZE, type Surface } from '../raster/Surface';
import { dabBounds, forEachDabPixel, tipCoverage, type Dab, type DabShape } from './dab';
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
   * in it and is w × h. Write straight RGBA, w × h, into `out`. (ox, oy) is where `src` is
   * in the picture, so filters that work on a coarser grid can line it up from tile to tile.
   */
  apply(src: Uint8ClampedArray, sw: number, sh: number, ax: number, ay: number, w: number, h: number, out: Uint8ClampedArray, ox?: number, oy?: number): void;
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

/** Steps in the table of how much coverage a dab adds. */
const LUT_STEPS = 1024;

/** Most steps in a plain round dab's table of coverage by squared distance. */
const RING_MAX = 4096;

/** A plain round dab's coverage by squared distance, for one size and hardness. */
interface Ring {
  r: number;
  hard: number;
  /** Squared reach, in radii. */
  lim2: number;
  /** 1 / r². */
  inv2: number;
  /** Table entries per unit of squared distance. */
  scale: number;
}

const tileKey = (tx: number, ty: number) => ty * 65536 + tx;

/** What the stroke keeps for a tile it reached. */
interface TileState {
  /** The tile's rect, clipped to the surface. */
  tr: Rect;
  /** The changed copy (straight RGBA, tr.w × tr.h), worked out a block at a time. */
  changed: Uint8ClampedArray;
  /** Which blocks of the changed copy are worked out, by block index (row by row). */
  done: Uint8Array;
  /** Coverage so far (0–1), TILE_SIZE × TILE_SIZE. */
  cov: Float32Array;
  /** Where dabs changed coverage since the last flush. */
  dirty: Rect | null;
}

/**
 * One stroke of Blur, Sharpen, Dodge and burn or Sponge. The stroke's coverage builds up in a
 * mask as a brush stroke's does (each dab adds its alpha over what's there), and every pixel is
 * the layer as it was before the stroke, blended towards the changed copy by coverage ×
 * strength. So one stroke never goes past the strength however often it passes, nothing it does
 * feeds back into what it reads, and each tile of the changed copy is worked out once.
 *
 * Dabs only add coverage; `flush` (run before the brush tool shows what was painted) blends
 * the pixels they reached, once per pointer move rather than once per dab.
 *
 * The surface must be inside an edit (`beginEdit`) while the stroke writes, as it is for every
 * brush stroke: the snapshot of how it was shares tiles, and only an edit copies a tile before
 * changing it.
 */
export class FilterStroke {
  private readonly before: Surface;
  private readonly tiles = new Map<number, TileState>();
  /** Sample all layers: the picture as seen, by tile, read before the stroke writes there. */
  private readonly seenTiles = new Map<number, Uint8ClampedArray>();
  /** Tiles with coverage changed since the last flush. */
  private readonly pending = new Set<TileState>();
  /** How much coverage a dab of alpha i / LUT_STEPS adds (evened out for the spacing). */
  private readonly add = new Float32Array(LUT_STEPS + 1);
  /**
   * The changed copy is worked out in blocks this size, as dabs reach them: small for filters
   * that read few pixels around each (so a stroke works out little it doesn't paint), whole tiles
   * for wide ones (whose border would cost more than the block).
   */
  private readonly block: number;
  /** A plain round dab's coverage by squared distance (kept while size and hardness stay put). */
  private readonly ringTable = new Float32Array(RING_MAX + 1);
  private ring: Ring | null = null;

  constructor(private readonly o: FilterStrokeOptions) {
    this.before = o.surface.snapshot();
    const border = o.filter.border;
    this.block = border <= 16 ? 64 : border <= 40 ? 128 : TILE_SIZE;
    const k = Math.min(4, Math.max(0.05, o.spacing / REF_SPACING));
    for (let i = 0; i <= LUT_STEPS; i++) this.add[i] = 1 - (1 - i / LUT_STEPS) ** k;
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

  /** A tile's state, with its changed copy worked out wherever r (inside the tile) reaches. */
  private tile(tx: number, ty: number, tr: Rect, r: Rect): TileState {
    const key = tileKey(tx, ty);
    let t = this.tiles.get(key);
    if (!t) {
      const per = TILE_SIZE / this.block;
      t = { tr, changed: new Uint8ClampedArray(tr.w * tr.h * 4), done: new Uint8Array(per * per), cov: new Float32Array(TILE_SIZE * TILE_SIZE), dirty: null };
      this.tiles.set(key, t);
    }
    const bs = this.block;
    const per = TILE_SIZE / bs;
    for (let by = Math.floor((r.y - tr.y) / bs); by <= Math.floor((r.y + r.h - 1 - tr.y) / bs); by++) {
      for (let bx = Math.floor((r.x - tr.x) / bs); bx <= Math.floor((r.x + r.w - 1 - tr.x) / bs); bx++) {
        if (t.done[by * per + bx]) continue;
        t.done[by * per + bx] = 1;
        this.work(t, rectIntersect({ x: tr.x + bx * bs, y: tr.y + by * bs, w: bs, h: bs }, tr)!);
      }
    }
    return t;
  }

  /** Works out the changed copy of block (inside tile t). */
  private work(t: TileState, block: Rect): void {
    const b = this.o.filter.border;
    const area = b > 0 ? rectIntersect({ x: block.x - b, y: block.y - b, w: block.w + b * 2, h: block.h + b * 2 }, this.o.surface.bounds)! : block;
    const { tr, changed } = t;
    const whole = block.w === tr.w && block.h === tr.h;
    const out = whole ? changed : new Uint8ClampedArray(block.w * block.h * 4);
    this.o.filter.apply(this.source(area), area.w, area.h, block.x - area.x, block.y - area.y, block.w, block.h, out, area.x, area.y);
    if (whole) return;
    for (let y = 0; y < block.h; y++) changed.set(out.subarray(y * block.w * 4, (y + 1) * block.w * 4), ((block.y - tr.y + y) * tr.w + (block.x - tr.x)) * 4);
  }

  /** Adds a dab's coverage; the pixels change at the next flush. */
  readonly op: DabOp = Object.assign(
    (d: Dab): Rect | null => {
      const o = this.o;
      const box = rectIntersect(dabBounds(d), o.surface.bounds);
      if (!box) return null;
      const add = this.add;
      const alpha = Math.min(1, Math.max(0, d.alpha));
      const clip = o.clip;
      const round = this.ringFor(d);
      // Every tile the dab touches gets its changed copy (and, sampling all layers, the picture
      // as seen there) before anything is written into it.
      this.forTiles(box, (tx, ty, tr) => {
        const sub = rectIntersect(box, tr)!;
        const t = this.tile(tx, ty, tr, sub);
        const cov = t.cov;
        const x0 = tx * TILE_SIZE;
        const y0 = ty * TILE_SIZE;
        if (round) {
          this.coverRound(d, alpha, sub, cov, x0, y0, round);
          t.dirty = rectUnion(t.dirty, sub);
          this.pending.add(t);
          return;
        }
        forEachDabPixel(d, o.shape, sub, (x, y, c) => {
          const a = clip ? c * alpha * (maskAt(clip, x, y) / 255) : c * alpha;
          if (a <= 0) return;
          const ci = (y - y0) * TILE_SIZE + (x - x0);
          const was = cov[ci];
          cov[ci] = was + add[(Math.min(1, a) * LUT_STEPS + 0.5) | 0] * (1 - was);
        });
        t.dirty = rectUnion(t.dirty, sub);
        this.pending.add(t);
      });
      return box;
    },
    { flush: () => this.flush() },
  );

  /**
   * A plain round dab (no image tip, grain, pixel mode or squash, the usual retouch brush) is
   * covered faster: its coverage comes from a table by squared distance, and each row visits
   * only the pixels inside the circle. Null for other dabs.
   */
  private ringFor(d: Dab): Ring | null {
    const shape = this.o.shape;
    if (shape.tip !== 'round' || shape.pixel || shape.texture || d.roundness < 1) return null;
    const r = Math.max(0.5, d.size / 2);
    const hard = Math.min(1, Math.max(0, d.hardness));
    const was = this.ring;
    if (was && was.r === r && was.hard === hard) return was;
    const aa = 1 / r;
    const lim2 = (1 + aa) * (1 + aa);
    // About a 128th of a pixel apart at the rim.
    const steps = Math.min(RING_MAX, Math.max(256, Math.ceil(r * 64)));
    for (let i = 0; i <= steps; i++) this.ringTable[i] = tipCoverage(Math.sqrt((i / steps) * lim2), hard, aa);
    this.ring = { r, hard, lim2, inv2: 1 / (r * r), scale: steps / lim2 };
    return this.ring;
  }

  private coverRound(d: Dab, alpha: number, sub: Rect, cov: Float32Array, x0: number, y0: number, k: Ring): void {
    const { r, lim2, inv2, scale } = k;
    const table = this.ringTable;
    const add = this.add;
    const clip = this.o.clip;
    for (let y = sub.y; y < sub.y + sub.h; y++) {
      const dy = y + 0.5 - d.y;
      const dy2 = dy * dy * inv2;
      if (dy2 >= lim2) continue;
      // The pixels of this row inside the circle.
      const half = Math.sqrt(lim2 - dy2) * r;
      const xa = Math.max(sub.x, Math.floor(d.x - 0.5 - half));
      const xb = Math.min(sub.x + sub.w - 1, Math.ceil(d.x - 0.5 + half));
      const row = (y - y0) * TILE_SIZE - x0;
      for (let x = xa; x <= xb; x++) {
        const dx = x + 0.5 - d.x;
        const q = dx * dx * inv2 + dy2;
        if (q >= lim2) continue;
        let a = table[(q * scale) | 0] * alpha;
        if (clip) a *= maskAt(clip, x, y) / 255;
        if (a <= 0) continue;
        const ci = row + x;
        const was = cov[ci];
        cov[ci] = was + add[(Math.min(1, a) * LUT_STEPS + 0.5) | 0] * (1 - was);
      }
    }
  }

  /** Blends the pixels the dabs since the last flush reached, straight into the surface's tiles. */
  flush(): void {
    if (this.pending.size === 0) return;
    const o = this.o;
    const over = o.seen !== null;
    const beforeTiles = this.before.tiles;
    for (const t of this.pending) {
      const r = t.dirty;
      t.dirty = null;
      if (!r) continue;
      const { cov, changed, tr } = t;
      o.surface.forEachTile(r, (view, sub, index) => blend(view.data, beforeTiles[index], changed, tr.w, cov, sub.x - tr.x, sub.y - tr.y, sub.w, sub.h, o.strength, over), true);
    }
    this.pending.clear();
  }
}

/**
 * Blends a rect of a tile (x, y, w, h inside it): each pixel is the tile as it was (`base`,
 * null for transparent) mixed towards the changed copy (`changed`, rows `cw` wide) by its
 * coverage × strength, into `out`. A plain function of numbers and arrays, as it runs for every pixel.
 */
function blend(out: Uint8ClampedArray, base: Uint8ClampedArray | null, changed: Uint8ClampedArray, cw: number, cov: Float32Array, x0: number, y0: number, w: number, h: number, strength: number, over: boolean): void {
  for (let y = y0; y < y0 + h; y++) {
    const row = y * TILE_SIZE;
    const frow = y * cw;
    for (let x = x0; x < x0 + w; x++) {
      const c = cov[row + x];
      if (c <= 0) continue;
      const t = c * strength;
      const i = (row + x) * 4;
      const fi = (frow + x) * 4;
      const fa = changed[fi + 3];
      if (base !== null && fa === 255 && base[i + 3] === 255) {
        // Opaque (most pixels): a plain mix.
        const br = base[i];
        const bg = base[i + 1];
        const bb = base[i + 2];
        out[i] = br + (changed[fi] - br) * t;
        out[i + 1] = bg + (changed[fi + 1] - bg) * t;
        out[i + 2] = bb + (changed[fi + 2] - bb) * t;
        out[i + 3] = 255;
        continue;
      }
      const ba = base !== null ? base[i + 3] : 0;
      const br = base !== null ? base[i] : 0;
      const bg = base !== null ? base[i + 1] : 0;
      const bb = base !== null ? base[i + 2] : 0;
      if (over) {
        // Sample all layers: the changed picture painted over the layer, t of the way.
        const sa = (fa / 255) * t;
        const oa = sa + (ba / 255) * (1 - sa);
        if (oa <= 0) {
          out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
          continue;
        }
        const kb = ((ba / 255) * (1 - sa)) / oa;
        const kf = sa / oa;
        out[i] = changed[fi] * kf + br * kb;
        out[i + 1] = changed[fi + 1] * kf + bg * kb;
        out[i + 2] = changed[fi + 2] * kf + bb * kb;
        out[i + 3] = Math.ceil(oa * 255 - 1e-6);
        continue;
      }
      // Blended premultiplied, so transparent pixels don't darken what they mix with.
      const na = ba + (fa - ba) * t;
      if (na <= 0) {
        out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
        continue;
      }
      out[i] = (br * ba + (changed[fi] * fa - br * ba) * t) / na;
      out[i + 1] = (bg * ba + (changed[fi + 1] * fa - bg * ba) * t) / na;
      out[i + 2] = (bb * ba + (changed[fi + 2] * fa - bb * ba) * t) / na;
      out[i + 3] = na;
    }
  }
}
