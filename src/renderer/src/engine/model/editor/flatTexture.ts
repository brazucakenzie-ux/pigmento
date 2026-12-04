import type { RGBA } from '../../core/color';
import type { Rect } from '../../core/geometry';
import { TILE_SIZE, type Surface, type Tile } from '../../raster/Surface';
import type { Mesh } from '../mesh';

/**
 * A part's texture laid flat (the model editor's left half while it's split): the faces' places
 * on it in their colours, the paint over them, and the faces' outlines, all as the texture has
 * them, so painting it there shows on the model and the other way round.
 */

/** Where the texture lies on the view: its top-left corner and view px per texel. */
export interface FlatView {
  x: number;
  y: number;
  k: number;
}

/** A texture's pixels on a canvas, kept up to date tile by tile. */
export class TextureImage {
  private canvas: OffscreenCanvas | null = null;
  private ctx: OffscreenCanvasRenderingContext2D | null = null;
  private surface: Surface | null = null;
  private tiles: (Tile | null | undefined)[] = [];
  private dirty = new Set<number>();

  /** Texture `s` changed inside r without new tiles (a stroke under way): draw those tiles again. */
  touch(s: Surface, r: Rect): void {
    if (s !== this.surface) return;
    const tx0 = Math.max(0, Math.floor(r.x / TILE_SIZE));
    const ty0 = Math.max(0, Math.floor(r.y / TILE_SIZE));
    const tx1 = Math.min(s.cols - 1, Math.floor((r.x + r.w - 1) / TILE_SIZE));
    const ty1 = Math.min(s.rows - 1, Math.floor((r.y + r.h - 1) / TILE_SIZE));
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) this.dirty.add(ty * s.cols + tx);
  }

  /** The texture as a picture. */
  image(s: Surface): OffscreenCanvas | null {
    if (typeof OffscreenCanvas === 'undefined') return null;
    if (!this.canvas || this.canvas.width !== s.width || this.canvas.height !== s.height) {
      this.canvas = new OffscreenCanvas(s.width, s.height);
      this.ctx = this.canvas.getContext('2d');
      this.tiles = [];
      this.dirty.clear();
    }
    const ctx = this.ctx;
    if (!ctx) return null;
    this.surface = s;
    for (let i = 0; i < s.tiles.length; i++) {
      const tile = s.tiles[i];
      if (this.tiles[i] === tile && !this.dirty.has(i)) continue;
      const r = s.tileRect(i);
      if (tile) ctx.putImageData(new ImageData(tile as Uint8ClampedArray<ArrayBuffer>, TILE_SIZE, TILE_SIZE), r.x, r.y, 0, 0, r.w, r.h);
      else ctx.clearRect(r.x, r.y, r.w, r.h);
      this.tiles[i] = tile;
    }
    this.dirty.clear();
    return this.canvas;
  }
}

const css = (c: RGBA) => `rgb(${c.r} ${c.g} ${c.b})`;

/** The texture flat over a w × h pane: faces' places in their colours, the paint, and their outlines (the selected faces' in the accent). */
export function drawFlatTexture(
  c: CanvasRenderingContext2D,
  o: { w: number; h: number; mesh: Mesh; partColor: RGBA; image: OffscreenCanvas | null; size: number; view: FlatView; accent: string; selected: ReadonlySet<number> | null },
): void {
  const { mesh, view: v, size } = o;
  c.save();
  c.beginPath();
  c.rect(0, 0, o.w, o.h);
  c.clip();
  c.fillStyle = 'rgba(0, 0, 0, 0.3)';
  c.fillRect(0, 0, o.w, o.h);
  const at = (u: number, t: number): [number, number] => [v.x + u * size * v.k, v.y + t * size * v.k];
  const path = (uv: readonly (readonly [number, number])[]) => {
    c.beginPath();
    uv.forEach(([u, t], i) => (i ? c.lineTo(...at(u, t)) : c.moveTo(...at(u, t))));
    c.closePath();
  };
  // The texture's square, then each face's place in its colour.
  c.fillStyle = 'rgba(255, 255, 255, 0.06)';
  c.fillRect(v.x, v.y, size * v.k, size * v.k);
  for (const f of mesh.faces) {
    if (!f.uv) continue;
    path(f.uv);
    c.fillStyle = css(f.color ?? o.partColor);
    c.fill();
  }
  // The paint over them: texels as squares when they're big, smoothed when small.
  if (o.image) {
    c.imageSmoothingEnabled = v.k < 1;
    c.drawImage(o.image, v.x, v.y, size * v.k, size * v.k);
  }
  // Faces' outlines, and the selected ones'.
  c.lineWidth = 1;
  c.strokeStyle = 'rgba(255, 255, 255, 0.4)';
  for (const f of mesh.faces) {
    if (!f.uv) continue;
    path(f.uv);
    c.stroke();
  }
  if (o.selected?.size) {
    c.lineWidth = 2;
    c.strokeStyle = o.accent;
    mesh.faces.forEach((f, i) => {
      if (!f.uv || !o.selected!.has(i)) return;
      path(f.uv);
      c.stroke();
    });
  }
  c.lineWidth = 1;
  c.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  c.strokeRect(v.x - 0.5, v.y - 0.5, size * v.k + 1, size * v.k + 1);
  c.restore();
  // The line between the halves.
  c.fillStyle = 'rgba(255, 255, 255, 0.18)';
  c.fillRect(o.w - 1, 0, 1, o.h);
}
