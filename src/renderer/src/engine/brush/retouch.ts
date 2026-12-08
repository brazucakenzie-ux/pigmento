import type { Point, Rect } from '../core/geometry';
import { rectIntersect, rectUnion } from '../core/geometry';
import { maskAt, type MaskView } from '../raster/pixels';
import type { Surface } from '../raster/Surface';
import type { RGBA } from '../core/color';
import { DabCoverage, dabBounds, forEachDabPixel, type Dab, type DabShape } from './dab';

/**
 * Retouching dabs: each reads the layer's pixels under the dab and writes changed ones back
 * (smudge, clone). Coverage comes from the brush tip, times the selection. Pixels are blended
 * premultiplied so transparent edges don't darken. Blur, Sharpen, Dodge and burn, and Sponge
 * paint a changed copy instead (retouchStroke.ts, retouchFilters.ts).
 */
export type DabOp = {
  (d: Dab): Rect | null;
  /**
   * Writes what the dabs so far put off (a stroke that blends once per pointer move rather than
   * once per dab). Called before the dabs' area is shown and before the stroke ends.
   */
  flush?: () => void;
};

interface Region {
  box: Rect;
  /** The pixels before this dab (one pixel of border for neighbourhood reads). */
  src: Uint8ClampedArray;
  sx: number;
  sy: number;
  sw: number;
  /** What gets written back. */
  out: Uint8ClampedArray;
}

function region(surface: Surface, d: Dab, border: number): Region | null {
  const box = rectIntersect(dabBounds(d), surface.bounds);
  if (!box) return null;
  const sBox = { x: box.x - border, y: box.y - border, w: box.w + border * 2, h: box.h + border * 2 };
  const src = surface.readRect(sBox);
  const out = surface.readRect(box);
  return { box, src, sx: sBox.x, sy: sBox.y, sw: sBox.w, out };
}

function write(surface: Surface, r: Region): Rect {
  surface.writeRect(r.box, { data: r.out, stride: r.box.w, ox: r.box.x, oy: r.box.y });
  return r.box;
}

/** Every covered pixel of the dab, its coverage already including the selection. */
function covered(d: Dab, shape: DabShape, box: Rect, clip: MaskView | null, fn: (x: number, y: number, cov: number) => void): void {
  forEachDabPixel(d, shape, box, (x, y, cov) => {
    const c = clip ? cov * (maskAt(clip, x, y) / 255) : cov;
    if (c > 0) fn(x, y, c);
  });
}

const INV255 = 1 / 255;

/** Smudge's own step, a fraction of its size whatever the brush's spacing. */
export const SMUDGE_STEP = 0.1;
/** From this size up, Smudge's steps (and the cells it carries colours on) grow with the square root of its size: big smudges on a coarser grid, as fast. */
const SMUDGE_COARSE_FROM = 150;

/** Smudge's step (px) at a size. */
export const smudgeStep = (size: number) => Math.max(1, SMUDGE_STEP * size * Math.sqrt(Math.max(1, size / SMUDGE_COARSE_FROM)));
/** The step Smudge's laying rate is set for; at its own step, each lays as much as that would over the same way. */
const LAY_STEP = 0.08;
/** Steps in Smudge's table of how far a step lays (by coverage × rate). */
const LAY_STEPS = 1024;

export interface SmudgeOptions {
  /** Finger painting: the brush starts loaded with this colour rather than what's under it. */
  finger?: RGBA | null;
  /**
   * Sample all layers: the picture as seen in a rect (straight RGBA), picked up instead of the
   * layer's own pixels and laid over the layer.
   */
  seen?: ((r: Rect) => Uint8ClampedArray) | null;
}

/**
 * Smudge: the brush drags the colours under it along, like a finger in wet paint. It carries a
 * patch of colour anchored to its centre, between pixels, and at each step lays the patch down,
 * then mixes into it what was under it before it laid down: after one brush width it keeps
 * `strength` of its colour (so it cleans itself; at 1 it never does, dragging the first colours
 * all the way). It steps SMUDGE_STEP of its size at a time (more for big brushes, smudgeStep) whatever the brush's spacing, and its
 * patch holds no detail finer than its steps can lay down smoothly (a cell half a step wide), so
 * the smear has no bands. Colours are premultiplied, so transparency doesn't darken them.
 */
export function smudgeOp(surface: Surface, shape: DabShape, clip: MaskView | null, strength: number, opts: SmudgeOptions = {}): DabOp {
  const s = Math.min(1, Math.max(0, strength));
  const lay = 0.4 + 0.6 * s;
  /** How far a step lays, by coverage × rate (0–1 in LAY_STEPS steps), evened out for its step (set by the first dab). */
  const layTable = new Float32Array(LAY_STEPS + 1);
  const finger = opts.finger ?? null;
  const seen = opts.seen ?? null;
  const coverage = new DabCoverage();
  /** The colours on the brush, n × n cells `cell` px wide, premultiplied (channels × alpha / 255, alpha 0–255). */
  let patch = new Float32Array(0);
  /** The patch swept along one step (what a step lays down). */
  let swept = new Float32Array(0);
  let n = 0;
  let cell = 1;
  /** Smudge's own step (px). */
  let gap = 1;
  /** Where the brush last stepped. */
  let last: Dab | null = null;
  let mask = new Float32Array(0);
  let outBuf = new Uint8ClampedArray(0);

  /** Straight RGBA of r (transparent outside the surface): the picture as seen, or the layer. */
  let readBuf = new Uint8ClampedArray(0);
  const read = (r: Rect): Uint8ClampedArray => {
    if (readBuf.length !== r.w * r.h * 4) readBuf = new Uint8ClampedArray(r.w * r.h * 4);
    if (!seen) return surface.readRect(r, readBuf);
    const out = readBuf;
    out.fill(0);
    const inside = rectIntersect(r, surface.bounds);
    if (!inside) return out;
    const part = seen(inside);
    for (let y = 0; y < inside.h; y++) out.set(part.subarray(y * inside.w * 4, (y + 1) * inside.w * 4), ((inside.y - r.y + y) * r.w + (inside.x - r.x)) * 4);
    return out;
  };

  /** The area a dab reads: its box and a margin for reading between pixels. */
  const areaOf = (d: Dab): Rect => {
    const m = Math.ceil(gap + cell * 3) + 4;
    return { x: Math.floor(d.x - d.size / 2) - m, y: Math.floor(d.y - d.size / 2) - m, w: Math.ceil(d.size) + m * 2 + 1, h: Math.ceil(d.size) + m * 2 + 1 };
  };

  /** Running column totals and the totals at the cells' edges (see edgeSums), kept between steps. */
  let colSums = new Float64Array(0);
  let edgeRow = new Float64Array(0);
  let edges = new Float64Array(0);
  /**
   * The total of what's under the brush (premultiplied) above and left of every cell corner:
   * entry ((e - e0) × (n + 1) + k) × 4 is the total of the area's pixels above the cells' edge
   * row e and left of their edge column k, wherever those fall between pixels (pixels are flat
   * squares, so partly covered ones count in part). Any cell's total comes from its four corners.
   * Rows are added up once, down to the last edge needed, and kept only at the edges.
   */
  const edgeSums = (d: Dab, under: Uint8ClampedArray, r: Rect, e0: number, e1: number): void => {
    const half = n / 2;
    const w = r.w;
    if (colSums.length < w * 4) colSums = new Float64Array(w * 4);
    colSums.fill(0, 0, w * 4);
    if (edgeRow.length < (w + 1) * 4) edgeRow = new Float64Array((w + 1) * 4);
    const need = (e1 - e0 + 1) * (n + 1) * 4;
    if (edges.length < need) edges = new Float64Array(need);
    // The cells' edge columns: the pixel before each and how far into it.
    const ex = new Int32Array(n + 1);
    const fx = new Float64Array(n + 1);
    for (let k = 0; k <= n; k++) {
      const p = Math.min(w, Math.max(0, d.x + (k - half) * cell - r.x));
      const at = Math.min(w - 1, Math.floor(p));
      ex[k] = at;
      fx[k] = p - at;
    }
    let y = 0;
    for (let e = e0; e <= e1; e++) {
      const p = Math.min(r.h, Math.max(0, d.y + (e - half) * cell - r.y));
      const row = Math.min(r.h - 1, Math.floor(p));
      const part = p - row;
      // Whole rows above this edge, into the column totals.
      for (; y < row; y++) {
        let o = y * w * 4;
        for (let x = 0; x < w; x++, o += 4) {
          const al = under[o + 3] * INV255;
          const c = x * 4;
          colSums[c] += under[o] * al;
          colSums[c + 1] += under[o + 1] * al;
          colSums[c + 2] += under[o + 2] * al;
          colSums[c + 3] += under[o + 3];
        }
      }
      // Along the edge: the column totals with the part of the row it cuts through, added up from the left.
      let o = row * w * 4;
      let ar = 0;
      let ag = 0;
      let ab = 0;
      let aa = 0;
      for (let x = 0; x < w; x++, o += 4) {
        const al = under[o + 3] * INV255 * part;
        const c = x * 4;
        edgeRow[c] = ar;
        edgeRow[c + 1] = ag;
        edgeRow[c + 2] = ab;
        edgeRow[c + 3] = aa;
        ar += colSums[c] + under[o] * al;
        ag += colSums[c + 1] + under[o + 1] * al;
        ab += colSums[c + 2] + under[o + 2] * al;
        aa += colSums[c + 3] + under[o + 3] * part;
      }
      edgeRow[w * 4] = ar;
      edgeRow[w * 4 + 1] = ag;
      edgeRow[w * 4 + 2] = ab;
      edgeRow[w * 4 + 3] = aa;
      // At each cell's edge column, between pixels.
      const base = (e - e0) * (n + 1) * 4;
      for (let k = 0; k <= n; k++) {
        const c = ex[k] * 4;
        const t = fx[k];
        for (let ch = 0; ch < 4; ch++) edges[base + k * 4 + ch] = edgeRow[c + ch] + (edgeRow[c + 4 + ch] - edgeRow[c + ch]) * t;
      }
    }
  };

  /**
   * The patch's cells within the dab mix in the average of what's under each (the square it
   * covers, wherever it falls between pixels), keeping `keep` of their own colour; cells marked in
   * `fresh` take all of it.
   */
  const pickUp = (d: Dab, under: Uint8ClampedArray, r: Rect, keep: number, fresh: Uint8Array | null = null): void => {
    const need = Math.ceil((d.size + gap * 2 + 8) / cell) + 4;
    if (!fresh && need > n) {
      // The brush grew (pen pressure): new cells round the old ones take what's under them.
      const m = Math.ceil((d.size * 1.25 + gap * 2 + 8) / cell) + 4;
      const grown = new Float32Array(m * m * 4);
      const added = new Uint8Array(m * m).fill(1);
      const off = Math.floor((m - n) / 2);
      for (let j = 0; j < n; j++) {
        grown.set(patch.subarray(j * n * 4, (j + 1) * n * 4), ((j + off) * m + off) * 4);
        added.fill(0, (j + off) * m + off, (j + off) * m + off + n);
      }
      patch = grown;
      n = m;
      pickUp(d, under, r, keep, added);
      return;
    }
    const half = n / 2;
    const reach = d.size / 2 + gap + 2 * cell + 2;
    if (cell <= 1) {
      // One-pixel cells: the square under each is read between pixels.
      for (let j = 0; j < n; j++) {
        const v = j + 0.5 - half;
        if (Math.abs(v) > reach) continue;
        const fy = d.y + v - r.y - 0.5;
        const y0 = Math.floor(fy);
        const ty = fy - y0;
        for (let i = 0; i < n; i++) {
          const u = i + 0.5 - half;
          if (u * u + v * v > reach * reach) continue;
          const fx = d.x + u - r.x - 0.5;
          const x0 = Math.floor(fx);
          const tx = fx - x0;
          const k = fresh && fresh[j * n + i] ? 0 : keep;
          let pr = 0;
          let pg = 0;
          let pb = 0;
          let pa = 0;
          for (let q = 0; q < 4; q++) {
            const xx = x0 + (q & 1);
            const yy = y0 + (q >> 1);
            if (xx < 0 || yy < 0 || xx >= r.w || yy >= r.h) continue;
            const o = (yy * r.w + xx) * 4;
            const a = under[o + 3] * (q & 1 ? tx : 1 - tx) * (q >> 1 ? ty : 1 - ty);
            pr += (under[o] * a) / 255;
            pg += (under[o + 1] * a) / 255;
            pb += (under[o + 2] * a) / 255;
            pa += a;
          }
          const c = (j * n + i) * 4;
          patch[c] = pr + (patch[c] - pr) * k;
          patch[c + 1] = pg + (patch[c + 1] - pg) * k;
          patch[c + 2] = pb + (patch[c + 2] - pb) * k;
          patch[c + 3] = pa + (patch[c + 3] - pa) * k;
        }
      }
      return;
    }
    // Wider cells: each takes the average of the square under it, from the totals at its corners.
    const jlo = Math.max(0, Math.floor(half - reach / cell - 0.5));
    const jhi = Math.min(n - 1, Math.ceil(half + reach / cell - 0.5));
    edgeSums(d, under, r, jlo, jhi + 1);
    const inv = 1 / (cell * cell);
    const stride = (n + 1) * 4;
    for (let j = jlo; j <= jhi; j++) {
      const v = (j + 0.5 - half) * cell;
      if (Math.abs(v) > reach) continue;
      const top = (j - jlo) * stride;
      const bottom = top + stride;
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5 - half) * cell;
        if (u * u + v * v > reach * reach) continue;
        const k = fresh && fresh[j * n + i] ? 0 : keep;
        const c = (j * n + i) * 4;
        const e0 = i * 4;
        const e1 = e0 + 4;
        for (let ch = 0; ch < 4; ch++) {
          const avg = (edges[bottom + e1 + ch] - edges[bottom + e0 + ch] - edges[top + e1 + ch] + edges[top + e0 + ch]) * inv;
          patch[c + ch] = avg + (patch[c + ch] - avg) * k;
        }
      }
    }
  };

  /**
   * The patch swept along the step just taken (`moved` px in direction (dx, dy)): what a brush
   * gliding from the last step to this one lays down. Laid at separate steps without it, sharp
   * colours in the patch would repeat a step apart.
   */
  const sweep = (d: Dab, moved: number, dx: number, dy: number): void => {
    if (swept.length !== patch.length) swept = new Float32Array(patch.length);
    const half = n / 2;
    const reach = d.size / 2 + cell + 2;
    const k = Math.min(8, Math.max(1, Math.ceil(moved / cell)));
    // Each sample's offset back along the way, in cells: whole part and fraction.
    const oi = new Int32Array(k);
    const oj = new Int32Array(k);
    const tx = new Float64Array(k);
    const ty = new Float64Array(k);
    for (let q = 0; q < k; q++) {
      const back = (((q + 0.5) / k) * moved) / cell;
      const bx = dx * back;
      const by = dy * back;
      oi[q] = Math.floor(bx);
      oj[q] = Math.floor(by);
      tx[q] = bx - oi[q];
      ty[q] = by - oj[q];
    }
    const wk = 1 / k;
    for (let j = 0; j < n; j++) {
      const v = (j + 0.5 - half) * cell;
      const row = j * n * 4;
      if (Math.abs(v) > reach) {
        swept.fill(0, row, row + n * 4);
        continue;
      }
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5 - half) * cell;
        const c = row + i * 4;
        if (u * u + v * v > reach * reach) {
          swept[c] = swept[c + 1] = swept[c + 2] = swept[c + 3] = 0;
          continue;
        }
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sa = 0;
        for (let q = 0; q < k; q++) {
          const i0 = i + oi[q];
          const j0 = j + oj[q];
          if (i0 < 0 || j0 < 0 || i0 + 1 >= n || j0 + 1 >= n) continue;
          const fx = tx[q];
          const fy = ty[q];
          const p00 = (j0 * n + i0) * 4;
          const p10 = p00 + 4;
          const p01 = p00 + n * 4;
          const p11 = p01 + 4;
          const w00 = (1 - fx) * (1 - fy);
          const w10 = fx * (1 - fy);
          const w01 = (1 - fx) * fy;
          const w11 = fx * fy;
          sr += patch[p00] * w00 + patch[p10] * w10 + patch[p01] * w01 + patch[p11] * w11;
          sg += patch[p00 + 1] * w00 + patch[p10 + 1] * w10 + patch[p01 + 1] * w01 + patch[p11 + 1] * w11;
          sb += patch[p00 + 2] * w00 + patch[p10 + 2] * w10 + patch[p01 + 2] * w01 + patch[p11 + 2] * w11;
          sa += patch[p00 + 3] * w00 + patch[p10 + 3] * w10 + patch[p01 + 3] * w01 + patch[p11 + 3] * w11;
        }
        swept[c] = sr * wk;
        swept[c + 1] = sg * wk;
        swept[c + 2] = sb * wk;
        swept[c + 3] = sa * wk;
      }
    }
  };

  /** One step of the brush, `moved` px on from the last in direction (dx, dy): lay the patch down, then pick up what was under it. */
  const step = (d: Dab, moved: number, dx: number, dy: number): Rect | null => {
    const box = rectIntersect(dabBounds(d), surface.bounds);
    const area = areaOf(d);
    const under = read(area);
    const keep = s >= 1 ? 1 : s ** (moved / Math.max(1, d.size));
    if (!box) {
      pickUp(d, under, area, keep);
      return null;
    }
    const round = coverage.round(d, shape);
    if (!round && mask.length < box.w * box.h) mask = new Float32Array(box.w * box.h);
    if (!round) coverage.fill(d, shape, box, mask);
    sweep(d, moved, dx, dy);
    if (outBuf.length !== box.w * box.h * 4) outBuf = new Uint8ClampedArray(box.w * box.h * 4);
    const out = surface.readRect(box, outBuf);
    layDown(out, box, round, mask, clip, swept, n, cell, d, Math.min(1, Math.max(0, d.alpha)) * lay, layTable, seen !== null);
    surface.writeRect(box, { data: out, stride: box.w, ox: box.x, oy: box.y });
    pickUp(d, under, area, keep);
    return box;
  };

  return (d) => {
    if (!last) {
      // The first dab loads the brush: with colour 1 (finger painting) or with what's under it.
      gap = smudgeStep(d.size);
      const per = gap / Math.max(1, LAY_STEP * d.size);
      for (let i = 0; i <= LAY_STEPS; i++) layTable[i] = 1 - (1 - i / LAY_STEPS) ** per;
      // A quarter of a step: the sweep smooths along the way, and finer detail is held.
      cell = Math.max(1, gap / 4);
      n = Math.ceil((d.size * 1.25 + gap * 2 + 8) / cell) + 4;
      patch = new Float32Array(n * n * 4);
      if (finger) {
        const a = finger.a;
        for (let c = 0; c < n * n * 4; c += 4) {
          patch[c] = (finger.r * a) / 255;
          patch[c + 1] = (finger.g * a) / 255;
          patch[c + 2] = (finger.b * a) / 255;
          patch[c + 3] = a;
        }
      } else {
        const area = areaOf(d);
        pickUp(d, read(area), area, 0);
      }
      last = d;
      return null;
    }
    // Its own steps from where it last stepped towards this dab.
    let dirty: Rect | null = null;
    const from: Dab = last;
    const dist = Math.hypot(d.x - from.x, d.y - from.y);
    const steps = Math.floor(dist / gap);
    const dx = steps > 0 ? (d.x - from.x) / dist : 0;
    const dy = steps > 0 ? (d.y - from.y) / dist : 0;
    for (let k = 1; k <= steps; k++) {
      const f = (k * gap) / dist;
      const at: Dab = { ...d, x: from.x + (d.x - from.x) * f, y: from.y + (d.y - from.y) * f, size: from.size + (d.size - from.size) * f, alpha: from.alpha + (d.alpha - from.alpha) * f };
      dirty = rectUnion(dirty, step(at, gap, dx, dy));
      last = at;
    }
    return dirty;
  };
}

/**
 * Lays Smudge's swept patch (n × n cells `cell` px wide, premultiplied, centred on the dab) into
 * `out` (straight RGBA of `box`), each pixel as far as its coverage × `rate`: mixed in, or
 * over the layer (`over`, Sample all layers). A plain function of numbers and arrays, as it runs
 * for every pixel; each column's place in the patch is worked out once.
 */
function layDown(
  out: Uint8ClampedArray,
  box: Rect,
  round: { table: Float32Array; lim2: number; scale: number; r: number } | null,
  mask: Float32Array,
  clip: MaskView | null,
  patch: Float32Array,
  n: number,
  cell: number,
  d: Dab,
  rate: number,
  layTable: Float32Array,
  over: boolean,
): void {
  const half = n / 2;
  // A plain round dab's coverage straight from its table (by squared distance); others from the mask.
  const table = round ? round.table : null;
  const lim2 = round ? round.lim2 : 0;
  const scale = round ? round.scale : 0;
  const inv2 = round ? 1 / (round.r * round.r) : 0;
  const col = new Int32Array(box.w);
  const colT = new Float32Array(box.w);
  for (let x = 0; x < box.w; x++) {
    const fx = (box.x + x + 0.5 - d.x) / cell + half - 0.5;
    const i0 = Math.min(n - 2, Math.max(0, Math.floor(fx)));
    col[x] = i0 * 4;
    colT[x] = Math.min(1, Math.max(0, fx - i0));
  }
  const rowStep = n * 4;
  // The patch blended between two cell rows, for the pixel row being laid (cells are often
  // several pixels wide, so this is done once a row rather than for every pixel).
  const line = new Float32Array(rowStep);
  for (let y = 0; y < box.h; y++) {
    const ddy = box.y + y + 0.5 - d.y;
    const dy2 = ddy * ddy * inv2;
    if (table && dy2 >= lim2) continue;
    const fy = (box.y + y + 0.5 - d.y) / cell + half - 0.5;
    const j0 = Math.min(n - 2, Math.max(0, Math.floor(fy)));
    const ty = Math.min(1, Math.max(0, fy - j0));
    const top = j0 * rowStep;
    for (let k = 0; k < rowStep; k++) line[k] = patch[top + k] + (patch[top + rowStep + k] - patch[top + k]) * ty;
    const mrow = y * box.w;
    for (let x = 0; x < box.w; x++) {
      let c: number;
      if (table) {
        const ddx = box.x + x + 0.5 - d.x;
        const q = ddx * ddx * inv2 + dy2;
        if (q >= lim2) continue;
        c = table[(q * scale) | 0];
      } else c = mask[mrow + x];
      if (c <= 0) continue;
      if (clip) c *= maskAt(clip, box.x + x, box.y + y) / 255;
      const cr = c * rate;
      const t = layTable[((cr >= 1 ? 1 : cr) * LAY_STEPS + 0.5) | 0];
      if (t <= 0) continue;
      const tx = colT[x];
      const p = col[x];
      const pr = line[p] + (line[p + 4] - line[p]) * tx;
      const pg = line[p + 1] + (line[p + 5] - line[p + 1]) * tx;
      const pb = line[p + 2] + (line[p + 6] - line[p + 2]) * tx;
      const pa = line[p + 3] + (line[p + 7] - line[p + 3]) * tx;
      const i = (mrow + x) * 4;
      const ba = out[i + 3];
      if (ba === 255 && pa >= 254.999) {
        // Opaque under an opaque patch (most of a picture): a plain mix.
        out[i] += (pr - out[i]) * t;
        out[i + 1] += (pg - out[i + 1]) * t;
        out[i + 2] += (pb - out[i + 2]) * t;
        continue;
      }
      const kb = over ? 1 - pa * INV255 * t : 1 - t;
      const na = pa * t + ba * kb;
      if (na <= 0.5) {
        out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
        continue;
      }
      // The layer's colour premultiplied (× alpha / 255), mixed with the patch's, then straight again.
      const kbase = ba * INV255 * kb;
      const un = 255 / na;
      out[i] = (pr * t + out[i] * kbase) * un;
      out[i + 1] = (pg * t + out[i + 1] * kbase) * un;
      out[i + 2] = (pb * t + out[i + 2] * kbase) * un;
      out[i + 3] = na;
    }
  }
}

/**
 * Clone stamp: paints the pixels from `source` (as they were when the stroke began) found at
 * the dab's position plus `offset`.
 */
export function cloneOp(surface: Surface, source: Surface, shape: DabShape, clip: MaskView | null, offset: Point, opacity: number): DabOp {
  return (d) => {
    const rg = region(surface, d, 0);
    if (!rg) return null;
    covered(d, shape, rg.box, clip, (x, y, cov) => {
      const s = source.getPixel(Math.round(x + offset.x), Math.round(y + offset.y));
      if (s.a === 0) return;
      const i = ((y - rg.box.y) * rg.box.w + (x - rg.box.x)) * 4;
      // Laid over what's there, like paint (so cloning onto transparency builds the copy).
      const sa = (s.a / 255) * cov * d.alpha * opacity;
      const da = rg.out[i + 3] / 255;
      const oa = sa + da * (1 - sa);
      if (oa <= 0) return;
      const kd = (da * (1 - sa)) / oa;
      const ks = sa / oa;
      rg.out[i] = s.r * ks + rg.out[i] * kd;
      rg.out[i + 1] = s.g * ks + rg.out[i + 1] * kd;
      rg.out[i + 2] = s.b * ks + rg.out[i + 2] * kd;
      rg.out[i + 3] = Math.ceil(oa * 255 - 1e-6);
    });
    return write(surface, rg);
  };
}

export const TONE_RANGES = ['shadows', 'midtones', 'highlights'] as const;
export type ToneRange = (typeof TONE_RANGES)[number];

/** How much a pixel of lightness l (0–1) is in a tonal range. */
export function toneWeight(range: ToneRange, l: number): number {
  const s = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  if (range === 'shadows') return 1 - s(0.05, 0.6, l);
  if (range === 'highlights') return s(0.4, 0.95, l);
  return 1 - Math.min(1, Math.abs(l - 0.5) * 2) ** 2;
}
