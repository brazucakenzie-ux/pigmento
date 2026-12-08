import type { I18nKey } from '../../i18n';
import type { Point, Rect } from '../core/geometry';
import { rectIntersect, rectUnion } from '../core/geometry';
import type { Selection } from '../doc/Selection';
import { copyRect, maskAt, type MaskView, type PixelView } from '../raster/pixels';
import { TILE_SIZE, type Surface } from '../raster/Surface';
import type { LiveObject } from './LiveObject';

export const LIQUIFY_MODES = ['push', 'twirl', 'pinch', 'bloat', 'restore'] as const;
export type LiquifyMode = (typeof LIQUIFY_MODES)[number];

/** Field nodes are kept for undo in blocks this many a side, the first time a stroke changes them. */
const BLOCK = 32;

/** How much one step does at full strength, by mode (Push moves as far as the pointer). */
const TWIRL_RATE = 0.12;
const PINCH_RATE = 0.06;
const RESTORE_RATE = 0.3;

/** One step of a Liquify stroke: where, how wide, how strong, and (Push) how far it moved. */
export interface LiquifyStep {
  mode: LiquifyMode;
  at: Point;
  /** Diameter in px. */
  size: number;
  /** 0–1, already including pen pressure. */
  strength: number;
  /** Push: the pointer's movement since the last step. */
  moved?: Point;
  /** Twirl the other way (Alt). */
  reverse?: boolean;
}

interface Stroke {
  /** Each touched block's field as it was before the stroke (or, once undone, as it was after). */
  blocks: Map<number, { dx: Float32Array; dy: Float32Array }>;
  /** The pixels its changes reach. */
  area: Rect | null;
}

/**
 * Liquify: pushes the pixels of the active layer around like wet paint. Strokes change a field of
 * moves (on a grid a few pixels apart); every pixel is drawn from the layer as it was when
 * Liquify started, from where the field says, so pixels are resampled once and stay sharp however
 * much they're pushed about. With a selection only the selected pixels change (faded by its soft
 * edge), though they can be pulled in from outside it. Shown in place on the layer, and applied
 * as one undo step; Ctrl+Z inside takes back the last stroke.
 */
export class LiquifyObject implements LiveObject {
  readonly kind = 'liquify' as const;
  readonly historyLabel: I18nKey = 'history.liquify';
  /** Grid spacing of the field (px). */
  readonly grid: number;
  private readonly gw: number;
  private readonly gh: number;
  private readonly dx: Float32Array;
  private readonly dy: Float32Array;
  /** The layer as it was when Liquify started. */
  private readonly src: Surface;
  /** The liquified layer, kept up to date where strokes changed it (inside an edit, so it never writes into shared tiles). */
  private readonly out: Surface;
  private readonly width: number;
  private readonly height: number;
  /** Where the pixels may differ from the layer. */
  private area: Rect | null = null;
  /** Pixels waiting to be worked out again (flush). */
  private pending: Rect | null = null;
  private stroke: Stroke | null = null;
  private readonly undone: Stroke[] = [];
  private readonly done: Stroke[] = [];
  /** Told when strokes can be taken back or put back again. */
  onHistory: (() => void) | null = null;

  constructor(
    layer: Surface,
    private readonly mask: MaskView | null,
  ) {
    this.src = layer.snapshot();
    // Shares the layer's tiles until it writes; kept inside an edit so each is copied first
    // (the layer and src stay as they were).
    this.out = layer.snapshot();
    this.out.beginEdit();
    this.width = layer.width;
    this.height = layer.height;
    // Finer for pictures up to 16 MP; coarser above, to keep the field's memory down.
    this.grid = layer.width * layer.height <= 16_000_000 ? 2 : 4;
    this.gw = Math.ceil(layer.width / this.grid) + 2;
    this.gh = Math.ceil(layer.height / this.grid) + 2;
    this.dx = new Float32Array(this.gw * this.gh);
    this.dy = new Float32Array(this.gw * this.gh);
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** The field's move at (x, y) (between nodes). */
  moveAt(x: number, y: number, out: Point = { x: 0, y: 0 }): Point {
    const g = this.grid;
    const fx = Math.min(this.gw - 1.0001, Math.max(0, x / g));
    const fy = Math.min(this.gh - 1.0001, Math.max(0, y / g));
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const tx = fx - i;
    const ty = fy - j;
    const k = j * this.gw + i;
    const w = this.gw;
    const { dx, dy } = this;
    const top = dx[k] + (dx[k + 1] - dx[k]) * tx;
    const bottom = dx[k + w] + (dx[k + w + 1] - dx[k + w]) * tx;
    out.x = top + (bottom - top) * ty;
    const top2 = dy[k] + (dy[k + 1] - dy[k]) * tx;
    const bottom2 = dy[k + w] + (dy[k + w + 1] - dy[k + w]) * tx;
    out.y = top2 + (bottom2 - top2) * ty;
    return out;
  }

  beginStroke(): void {
    this.stroke = { blocks: new Map(), area: null };
  }

  /** Ends the stroke: it can be taken back with undo, and what was undone before can't come back. */
  endStroke(): void {
    const s = this.stroke;
    this.stroke = null;
    if (!s || s.blocks.size === 0) return;
    this.done.push(s);
    this.undone.length = 0;
    this.onHistory?.();
  }

  /** Saves the field's blocks over nodes i0…i1, j0…j1 the first time this stroke changes them. */
  private save(i0: number, j0: number, i1: number, j1: number): void {
    const s = this.stroke;
    if (!s) return;
    const bw = Math.ceil(this.gw / BLOCK);
    for (let bj = Math.floor(j0 / BLOCK); bj <= Math.floor(j1 / BLOCK); bj++) {
      for (let bi = Math.floor(i0 / BLOCK); bi <= Math.floor(i1 / BLOCK); bi++) {
        const key = bj * bw + bi;
        if (s.blocks.has(key)) continue;
        s.blocks.set(key, this.copyBlock(bi, bj));
      }
    }
  }

  private blockNodes(bi: number, bj: number): { i0: number; j0: number; i1: number; j1: number } {
    return { i0: bi * BLOCK, j0: bj * BLOCK, i1: Math.min(this.gw, (bi + 1) * BLOCK), j1: Math.min(this.gh, (bj + 1) * BLOCK) };
  }

  private copyBlock(bi: number, bj: number): { dx: Float32Array; dy: Float32Array } {
    const { i0, j0, i1, j1 } = this.blockNodes(bi, bj);
    const w = i1 - i0;
    const dx = new Float32Array(w * (j1 - j0));
    const dy = new Float32Array(w * (j1 - j0));
    for (let j = j0; j < j1; j++) {
      dx.set(this.dx.subarray(j * this.gw + i0, j * this.gw + i1), (j - j0) * w);
      dy.set(this.dy.subarray(j * this.gw + i0, j * this.gw + i1), (j - j0) * w);
    }
    return { dx, dy };
  }

  /** The pixels a range of nodes reaches. */
  private nodesToPixels(i0: number, j0: number, i1: number, j1: number): Rect | null {
    const g = this.grid;
    return rectIntersect({ x: (i0 - 1) * g - 1, y: (j0 - 1) * g - 1, w: (i1 - i0 + 2) * g + 3, h: (j1 - j0 + 2) * g + 3 }, { x: 0, y: 0, w: this.width, h: this.height });
  }

  private touched(r: Rect | null): void {
    if (!r) return;
    this.pending = rectUnion(this.pending, r);
    this.area = rectUnion(this.area, r);
    if (this.stroke) this.stroke.area = rectUnion(this.stroke.area, r);
  }

  /** Applies one step of a stroke to the field. */
  step(s: LiquifyStep): void {
    const g = this.grid;
    const r = s.size / 2;
    if (r <= 0 || s.strength <= 0) return;
    const i0 = Math.max(0, Math.ceil((s.at.x - r) / g));
    const j0 = Math.max(0, Math.ceil((s.at.y - r) / g));
    const i1 = Math.min(this.gw - 1, Math.floor((s.at.x + r) / g));
    const j1 = Math.min(this.gh - 1, Math.floor((s.at.y + r) / g));
    if (i1 < i0 || j1 < j0) return;
    this.save(i0, j0, i1, j1);
    // Worked out from the field as it was before this step, then written.
    const w = i1 - i0 + 1;
    const nx = new Float32Array(w * (j1 - j0 + 1));
    const ny = new Float32Array(w * (j1 - j0 + 1));
    const old: Point = { x: 0, y: 0 };
    const k = s.strength;
    const angle = (s.reverse ? -1 : 1) * TWIRL_RATE * k;
    const r2 = r * r;
    for (let j = j0; j <= j1; j++) {
      const qy = j * g;
      for (let i = i0; i <= i1; i++) {
        const qx = i * g;
        const o = (j - j0) * w + (i - i0);
        const n = j * this.gw + i;
        const ox = qx - s.at.x;
        const oy = qy - s.at.y;
        const d2 = ox * ox + oy * oy;
        if (d2 >= r2) {
          nx[o] = this.dx[n];
          ny[o] = this.dy[n];
          continue;
        }
        // Falls off smoothly to nothing at the rim.
        const f = 1 - d2 / r2;
        const wt = f * f;
        // Where this node now takes its pixels from, before the field there is added.
        let px: number;
        let py: number;
        if (s.mode === 'restore') {
          const keep = 1 - Math.min(1, RESTORE_RATE * k * wt);
          nx[o] = this.dx[n] * keep;
          ny[o] = this.dy[n] * keep;
          continue;
        }
        if (s.mode === 'push') {
          px = qx - (s.moved?.x ?? 0) * k * wt;
          py = qy - (s.moved?.y ?? 0) * k * wt;
        } else if (s.mode === 'twirl') {
          const a = -angle * wt;
          const c = Math.cos(a);
          const sn = Math.sin(a);
          px = s.at.x + ox * c - oy * sn;
          py = s.at.y + ox * sn + oy * c;
        } else {
          // Pinch takes pixels from further out (they draw in); Bloat from nearer the centre.
          const scale = 1 + (s.mode === 'pinch' ? 1 : -1) * PINCH_RATE * k * wt;
          px = s.at.x + ox * scale;
          py = s.at.y + oy * scale;
        }
        this.moveAt(px, py, old);
        nx[o] = px - qx + old.x;
        ny[o] = py - qy + old.y;
      }
    }
    for (let j = j0; j <= j1; j++) {
      this.dx.set(nx.subarray((j - j0) * w, (j - j0 + 1) * w), j * this.gw + i0);
      this.dy.set(ny.subarray((j - j0) * w, (j - j0 + 1) * w), j * this.gw + i0);
    }
    this.touched(this.nodesToPixels(i0, j0, i1, j1));
  }

  /** Takes back the last stroke; returns the pixels it changes (after flush). */
  undo(): Rect | null {
    const s = this.done.pop();
    if (!s) return null;
    this.swap(s);
    this.undone.push(s);
    this.onHistory?.();
    return s.area;
  }

  /** Puts back the stroke undone last. */
  redo(): Rect | null {
    const s = this.undone.pop();
    if (!s) return null;
    this.swap(s);
    this.done.push(s);
    this.onHistory?.();
    return s.area;
  }

  /** Swaps a stroke's saved blocks with the field's (so the same record undoes and redoes). */
  private swap(s: Stroke): void {
    const bw = Math.ceil(this.gw / BLOCK);
    for (const [key, saved] of s.blocks) {
      const bi = key % bw;
      const bj = Math.floor(key / bw);
      const now = this.copyBlock(bi, bj);
      const { i0, j0, i1, j1 } = this.blockNodes(bi, bj);
      const w = i1 - i0;
      for (let j = j0; j < j1; j++) {
        this.dx.set(saved.dx.subarray((j - j0) * w, (j - j0 + 1) * w), j * this.gw + i0);
        this.dy.set(saved.dy.subarray((j - j0) * w, (j - j0 + 1) * w), j * this.gw + i0);
      }
      s.blocks.set(key, now);
    }
    this.touched(s.area);
  }

  /** Works out the liquified pixels where steps changed the field; returns where. */
  flush(): Rect | null {
    const r = this.pending;
    this.pending = null;
    if (!r) return null;
    const { src, mask, grid: g, gw, gh, dx, dy } = this;
    const W = this.width;
    const H = this.height;
    const tiles = src.tiles;
    const cols = src.cols;
    // Tiles are TILE_SIZE (256) a side: a pixel's tile and place in it by shifts and masks.
    const SHIFT = 8;
    const LOW = TILE_SIZE - 1;
    this.out.forEachTile(
      r,
      (view, sub) => {
        const data = view.data;
        for (let y = sub.y; y < sub.y + sub.h; y++) {
          // The field's row for this pixel row (between nodes).
          const fy = Math.min(gh - 1.0001, Math.max(0, (y + 0.5) / g));
          const j = Math.floor(fy);
          const ty = fy - j;
          for (let x = sub.x; x < sub.x + sub.w; x++) {
            const o = ((y - view.oy) * view.stride + (x - view.ox)) * 4;
            const m = mask ? maskAt(mask, x, y) / 255 : 1;
            if (m <= 0) {
              const t0 = tiles[(y >> SHIFT) * cols + (x >> SHIFT)];
              const a0 = (((y & LOW) << SHIFT) + (x & LOW)) << 2;
              data[o] = t0 ? t0[a0] : 0;
              data[o + 1] = t0 ? t0[a0 + 1] : 0;
              data[o + 2] = t0 ? t0[a0 + 2] : 0;
              data[o + 3] = t0 ? t0[a0 + 3] : 0;
              continue;
            }
            // The field's move here.
            const fx = Math.min(gw - 1.0001, Math.max(0, (x + 0.5) / g));
            const i = Math.floor(fx);
            const tx = fx - i;
            const k = j * gw + i;
            const top = dx[k] + (dx[k + 1] - dx[k]) * tx;
            const mx = top + (dx[k + gw] + (dx[k + gw + 1] - dx[k + gw]) * tx - top) * ty;
            const top2 = dy[k] + (dy[k + 1] - dy[k]) * tx;
            const my = top2 + (dy[k + gw] + (dy[k + gw + 1] - dy[k + gw]) * tx - top2) * ty;
            // Read between pixels, premultiplied, from where the field says.
            const sx = x + mx;
            const sy = y + my;
            const ix = Math.floor(sx);
            const iy = Math.floor(sy);
            const wx = sx - ix;
            const wy = sy - iy;
            let pr = 0;
            let pg = 0;
            let pb = 0;
            let pa = 0;
            for (let q = 0; q < 4; q++) {
              // Clamped to the edges: pushing at the edge doesn't pull in nothing.
              let cx = ix + (q & 1);
              let cy = iy + (q >> 1);
              cx = cx < 0 ? 0 : cx >= W ? W - 1 : cx;
              cy = cy < 0 ? 0 : cy >= H ? H - 1 : cy;
              const t = tiles[(cy >> SHIFT) * cols + (cx >> SHIFT)];
              if (!t) continue;
              const at = (((cy & LOW) << SHIFT) + (cx & LOW)) << 2;
              const a = t[at + 3] * (q & 1 ? wx : 1 - wx) * (q >> 1 ? wy : 1 - wy);
              if (a === 0) continue;
              pr += (t[at] * a) / 255;
              pg += (t[at + 1] * a) / 255;
              pb += (t[at + 2] * a) / 255;
              pa += a;
            }
            if (m < 1) {
              // Faded into the layer's own pixel by the selection's soft edge.
              const t0 = tiles[(y >> SHIFT) * cols + (x >> SHIFT)];
              const i0 = (((y & LOW) << SHIFT) + (x & LOW)) << 2;
              const a0 = t0 ? t0[i0 + 3] : 0;
              const k0 = a0 / 255;
              const r0 = t0 ? t0[i0] * k0 : 0;
              const g0 = t0 ? t0[i0 + 1] * k0 : 0;
              const b0 = t0 ? t0[i0 + 2] * k0 : 0;
              pr = r0 + (pr - r0) * m;
              pg = g0 + (pg - g0) * m;
              pb = b0 + (pb - b0) * m;
              pa = a0 + (pa - a0) * m;
            }
            if (pa <= 0.5) {
              data[o] = data[o + 1] = data[o + 2] = data[o + 3] = 0;
              continue;
            }
            const un = 255 / pa;
            data[o] = pr * un;
            data[o + 1] = pg * un;
            data[o + 2] = pb * un;
            data[o + 3] = pa;
          }
        }
      },
      true,
    );
    return r;
  }

  bounds(): Rect | null {
    return null;
  }

  draw(): void {}

  drawOverlay(): void {}

  /** The layer is shown liquified where strokes reached. */
  readonly layerFilter = (view: PixelView, r: Rect): void => {
    const area = this.area ? rectIntersect(this.area, r) : null;
    if (!area) return;
    this.out.forEachTile(area, (tv, sub) => copyRect(view, tv, sub), true);
  };

  filterBounds(): Rect | null {
    return this.area;
  }

  rasterize(surface: Surface, clip: Selection | null): void {
    void clip;
    const area = this.area;
    if (!area) return;
    this.flush();
    this.out.forEachTile(area, (tv, sub) => surface.writeRect(sub, tv), true);
  }

  dispose(): void {
    this.onHistory = null;
    this.out.abortEdit();
  }
}
