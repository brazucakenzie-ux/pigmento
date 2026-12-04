import type { RGBA } from '../core/color';
import type { I18nKey, I18nParams } from '../../i18n';
import { frameApply, frameChain, type Frame } from '../anim/frames';
import type { Vec3 } from '../anim/space';
import { Surface } from '../raster/Surface';
import type { Face, Mesh } from '../model/mesh';
import { MAX_MODEL_TRIANGLES, MAX_PARTS, newPartId, type ModelLook, type Model, type Part } from '../model/model';
import { placeFromFrame } from '../model/editor/partOps';
import { mergeFlatTriangles, weldPoints } from '../model/mergeFaces';
import { TEXTURE_SIZES } from '../model/unwrap';

/**
 * 3D models from other apps (glTF and OBJ), read into a form both share (RawModel, in the file's
 * own units and axes), then made into a Pigmento model: 100 px a metre (scaled to fit only when
 * that would make it tiny or bigger than the picture), turned from y up to Pigmento's y down and z
 * away, each mesh a part (keeping which part it sits on), its materials as colours, a texture as
 * its paint, and flat triangles merged back into polygons.
 */

/** Pixels a metre (a file's unit). */
export const PX_PER_METRE = 100;
/** A model smaller than this (px, its biggest side) would be lost in the picture: it's scaled up to fit. */
const TINY = 16;
/** The colour faces without a material get (a new model's clay). */
export const IMPORT_CLAY: RGBA = { r: 188, g: 196, b: 214, a: 255 };

export class ModelImportError extends Error {
  constructor(
    readonly key: I18nKey,
    readonly params: I18nParams = {},
  ) {
    super(key);
  }
}

export interface RawImage {
  name: string;
  bytes: Uint8Array | null;
}

export interface RawMaterial {
  name: string;
  /** Straight sRGB, 0–255. */
  color: RGBA;
  /** The picture over its faces (an index into images), or null. */
  image: number | null;
  /** Pigmento's own paint (a file it wrote): the paint alone, laid over the colour (an index into images). */
  paint?: number | null;
}

export interface RawFace {
  v: number[];
  uv: [number, number][] | null;
  /** An index into materials, or −1 for none. */
  material: number;
}

export interface RawPart {
  name: string;
  /** The part it sits on (an index into parts, listed before it), or null. */
  parent: number | null;
  /** Its place in the part it sits on (or the model), in the file's units and axes (y up, z towards the viewer). */
  frame: Frame;
  points: Vec3[];
  faces: RawFace[];
  /** Pigmento's own (a file it wrote): the point it turns about (file units, its mesh's space), and mirrored. */
  pivot?: Vec3;
  mirror?: boolean;
}

export interface RawModel {
  parts: RawPart[];
  materials: RawMaterial[];
  images: RawImage[];
  /** Pigmento's own look, from a file it wrote. */
  look?: ModelLook;
}

/** A decoded picture (straight RGBA). */
export interface DecodedImage {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}

/** sRGB (0–1) from a linear colour channel, as glTF's colour factors are. */
export function linearToSrgb(c: number): number {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

export function srgbToLinear(c: number): number {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

/** A colour from linear factors (0–1). */
export function colorFromLinear(r: number, g: number, b: number, a = 1): RGBA {
  return { r: Math.round(linearToSrgb(r) * 255), g: Math.round(linearToSrgb(g) * 255), b: Math.round(linearToSrgb(b) * 255), a: Math.round(Math.max(0, Math.min(1, a)) * 255) };
}

/** Turning a file's axes (y up, z towards the viewer) into Pigmento's (y down, z away): half a turn round x. */
const flip = (p: Readonly<Vec3>, k: number): Vec3 => [p[0] * k, -p[1] * k, -p[2] * k];

/** The same frame in Pigmento's axes, its moves scaled by k (C · F · C, C = diag(1, −1, −1)). */
function flipFrame(F: Readonly<Frame>, k: number): Frame {
  const s = [1, -1, -1];
  const out = [...F] as Frame;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out[r * 4 + c] = s[r] * F[r * 4 + c] * s[c];
    out[r * 4 + 3] = s[r] * F[r * 4 + 3] * k;
  }
  return out;
}

/** Whether a frame only turns and scales along its own axes (no shear), so a part's place can hold it. */
function placeable(F: Readonly<Frame>): boolean {
  const col = (i: number) => [F[i], F[4 + i], F[8 + i]];
  const c = [col(0), col(1), col(2)];
  const len = c.map((v) => Math.hypot(v[0], v[1], v[2]));
  if (len.some((l) => l < 1e-9)) return false;
  for (let i = 0; i < 3; i++)
    for (let j = i + 1; j < 3; j++) if (Math.abs(c[i][0] * c[j][0] + c[i][1] * c[j][1] + c[i][2] * c[j][2]) > 1e-5 * len[i] * len[j]) return false;
  return true;
}

/** A picture made square at a texture size (the smallest that holds it, 256 to 4096), smoothly. */
export function squareTexture(img: DecodedImage): Surface {
  const want = Math.max(img.w, img.h);
  const size = TEXTURE_SIZES.find((s) => s >= want) ?? TEXTURE_SIZES[TEXTURE_SIZES.length - 1];
  if (img.w === size && img.h === size) return Surface.fromRGBA(size, size, img.data);
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const fy = Math.max(0, Math.min(img.h - 1, ((y + 0.5) * img.h) / size - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(img.h - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < size; x++) {
      const fx = Math.max(0, Math.min(img.w - 1, ((x + 0.5) * img.w) / size - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(img.w - 1, x0 + 1);
      const tx = fx - x0;
      // Mixed by coverage (premultiplied), so clear pixels don't darken their neighbours.
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const [sx, sy, w] of [[x0, y0, (1 - tx) * (1 - ty)], [x1, y0, tx * (1 - ty)], [x0, y1, (1 - tx) * ty], [x1, y1, tx * ty]] as const) {
        const i = (sy * img.w + sx) * 4;
        const al = img.data[i + 3] * w;
        r += img.data[i] * al;
        g += img.data[i + 1] * al;
        b += img.data[i + 2] * al;
        a += al;
      }
      const o = (y * size + x) * 4;
      if (a > 0) out.set([r / a, g / a, b / a, a], o);
    }
  }
  return Surface.fromRGBA(size, size, out);
}

const sameRgba = (a: RGBA, b: RGBA) => a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;

/**
 * A model from a file's parts: sized (100 px a metre, or to fit `picture` if that would be tiny or
 * too big), in Pigmento's axes, with colours, paint (pictures decoded by `decode`) and polygons.
 * Refused (ModelImportError) when it has nothing to show, or too many parts or triangles.
 */
export async function buildModel(raw: RawModel, picture: { w: number; h: number }, decode: (img: RawImage) => Promise<DecodedImage | null>): Promise<{ model: Model; scaled: boolean }> {
  if (!raw.parts.some((p) => p.faces.length)) throw new ModelImportError('error.modelEmpty');
  if (raw.parts.length > MAX_PARTS) throw new ModelImportError('error.modelTooManyParts', { count: raw.parts.length, max: MAX_PARTS });
  let triangles = 0;
  for (const p of raw.parts) for (const f of p.faces) triangles += Math.max(0, f.v.length - 2) * (p.mirror ? 2 : 1);
  if (triangles > MAX_MODEL_TRIANGLES) throw new ModelImportError('error.modelTooManyTriangles', { count: triangles, max: MAX_MODEL_TRIANGLES });

  // Its size in the file: every part where its frames put it.
  const world: Frame[] = [];
  raw.parts.forEach((p, i) => (world[i] = p.parent !== null && p.parent < i ? frameChain(world[p.parent], p.frame) : p.frame));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  raw.parts.forEach((p, i) => {
    for (const q of p.points) {
      const w = frameApply(world[i], q[0], q[1], q[2]);
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], w[k]);
        max[k] = Math.max(max[k], w[k]);
      }
    }
  });
  const biggest = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * PX_PER_METRE;
  if (!(biggest > 0) || !Number.isFinite(biggest)) throw new ModelImportError('error.modelEmpty');
  const fit = biggest < TINY || biggest > Math.max(picture.w, picture.h);
  const k = PX_PER_METRE * (fit ? (0.5 * Math.min(picture.w, picture.h)) / biggest : 1);

  // Pictures, decoded once each.
  const decoded = new Map<number, Surface | null>();
  const texture = async (i: number): Promise<Surface | null> => {
    if (!decoded.has(i)) {
      const img = raw.images[i];
      const d = img?.bytes ? await decode(img).catch(() => null) : null;
      decoded.set(i, d ? squareTexture(d) : null);
    }
    return decoded.get(i) ?? null;
  };

  const ids = raw.parts.map(() => newPartId());
  const out: Part[] = [];
  // Parts whose frames shear (only from other apps) have it in their points instead; what sits on them takes it on.
  const carried: (Frame | null)[] = [];
  for (let i = 0; i < raw.parts.length; i++) {
    const p = raw.parts[i];
    const parent = p.parent !== null && p.parent < i ? p.parent : null;
    let F = flipFrame(p.frame, k);
    // A part on a part with a pivot (from Pigmento) is placed from that part's node, which is the pivot's place.
    const under = parent !== null ? raw.parts[parent].pivot : undefined;
    if (under) {
      const pv = flip(under, k);
      F = frameChain([1, 0, 0, pv[0], 0, 1, 0, pv[1], 0, 0, 1, pv[2]], F);
    }
    const take = parent !== null ? carried[parent] : null;
    if (take) F = frameChain(take, F);
    const lin: Frame = [F[0], F[1], F[2], 0, F[4], F[5], F[6], 0, F[8], F[9], F[10], 0];
    const keep = placeable(F);
    carried[i] = keep ? null : lin;
    const pivot = p.pivot ? flip(p.pivot, k) : null;
    let points = p.points.map((q) => flip(q, k));
    if (pivot) points = points.map((q) => [q[0] + pivot[0], q[1] + pivot[1], q[2] + pivot[2]] as Vec3);
    if (!keep) points = points.map((q) => frameApply(lin, q[0], q[1], q[2]));
    const place = keep ? placeFromFrame(F) : { position: [F[3], F[7], F[11]] as Vec3, rotation: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3 };

    // Its colour: its most used material's; faces of other colours keep theirs.
    const counts = new Map<number, number>();
    for (const f of p.faces) counts.set(f.material, (counts.get(f.material) ?? 0) + 1);
    const colorOf = (m: number) => raw.materials[m]?.color ?? IMPORT_CLAY;
    const main = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
    const partColor = colorOf(main);
    // Its paint: Pigmento's own, or the picture its most used textured material has.
    const textured = [...counts].filter(([m]) => (raw.materials[m]?.paint ?? raw.materials[m]?.image ?? null) !== null).sort((a, b) => b[1] - a[1])[0]?.[0];
    const imageOf = (m: number) => raw.materials[m]?.paint ?? raw.materials[m]?.image ?? null;
    const image = textured !== undefined ? imageOf(textured) : null;
    const paint = image !== null ? await texture(image) : null;
    // UVs: kept on faces showing that picture; elsewhere only if they all lie on the texture.
    const inside = p.faces.every((f) => !f.uv || f.uv.every(([u, v]) => u >= -1e-3 && u <= 1 + 1e-3 && v >= -1e-3 && v <= 1 + 1e-3));
    const faces: Face[] = p.faces.map((f) => {
      const c = colorOf(f.material);
      const onPaint = paint !== null && imageOf(f.material) === image;
      const uv = f.uv && (onPaint || (paint === null && inside)) ? f.uv.map(([u, v]) => [u, v] as const) : null;
      return { v: [...f.v], uv, color: sameRgba(c, partColor) ? null : { ...c } };
    });
    // Points at one place made one, and flat triangles merged (only faces alike: colour and picture).
    let mesh: Mesh = weldPoints({ points, faces });
    mesh = mergeFlatTriangles(mesh, (a, b) => (a.color === null ? b.color === null : b.color !== null && sameRgba(a.color, b.color)) && (a.uv === null) === (b.uv === null));
    out.push({
      id: ids[i],
      name: p.name || `Part ${i + 1}`,
      mesh,
      color: { ...partColor },
      place,
      parent: parent !== null ? ids[parent] : null,
      shape: null,
      ...(pivot && pivot.some((v) => v !== 0) ? { pivot } : {}),
      ...(p.mirror ? { mirror: true } : {}),
      ...(paint ? { texture: paint } : {}),
    });
  }
  const look: ModelLook = raw.look ?? { outline: false, outlineColor: { r: 24, g: 22, b: 34, a: 255 }, outlineWidth: 3 };
  return { model: { parts: out, look }, scaled: fit };
}
