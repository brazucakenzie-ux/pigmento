import type { Frame } from '../anim/frames';
import type { Vec3 } from '../anim/space';
import { colorFromLinear, ModelImportError, type RawFace, type RawImage, type RawMaterial, type RawModel, type RawPart } from './modelImport';

/**
 * Wavefront OBJ (with its `.mtl` materials and their pictures beside it) read into a RawModel: each
 * object (`o`, or each group `g` in a file without objects) a part, placed at the middle of its
 * box, its polygons with their UVs (OBJ's go up the picture; Pigmento's down) and materials. The
 * materials' diffuse colours (Kd) are taken as linear, as Blender writes them, and `map_Kd` as
 * the picture over them. Normals, curves, lines and points are left out.
 */

/** The files an OBJ's materials need beside it: its `mtllib`s. */
export function objMaterialFiles(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*mtllib\s+(.+?)\s*$/.exec(line);
    if (m) out.push(m[1]);
  }
  return out;
}

/** The pictures an MTL names (each material's `map_Kd`, its last word being the file). */
export function mtlPictureFiles(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*map_Kd\s+(.+?)\s*$/.exec(line);
    if (m) out.push(pictureName(m[1]));
  }
  return out;
}

/** The file in a `map_Kd` line's arguments (options like `-s 1 1 1` come first). */
function pictureName(args: string): string {
  const words = args.split(/\s+/);
  // Options take their values; what's left at the end is the file (which may have spaces).
  let i = 0;
  const takes: Record<string, number> = { '-blendu': 1, '-blendv': 1, '-bm': 1, '-boost': 1, '-cc': 1, '-clamp': 1, '-imfchan': 1, '-mm': 2, '-o': 3, '-s': 3, '-t': 3, '-texres': 1 };
  while (i < words.length && words[i].startsWith('-') && takes[words[i]] !== undefined) i += 1 + takes[words[i]];
  return words.slice(i).join(' ');
}

const find = (files: ReadonlyMap<string, Uint8Array>, name: string): Uint8Array | undefined => files.get(name) ?? files.get(name.replace(/\\/g, '/')) ?? files.get(name.split(/[\\/]/).pop()!);

/** An OBJ file's text (`files` holds its `.mtl`s and pictures, by name) as a RawModel. */
export function parseObj(text: string, files: ReadonlyMap<string, Uint8Array> = new Map()): RawModel {
  const materials: RawMaterial[] = [];
  const images: RawImage[] = [];
  const byName = new Map<string, number>();
  for (const lib of objMaterialFiles(text)) {
    const bytes = find(files, lib);
    if (!bytes) continue;
    let current: RawMaterial | null = null;
    for (const raw of new TextDecoder().decode(bytes).split(/\r?\n/)) {
      const line = raw.trim();
      const [word, ...rest] = line.split(/\s+/);
      if (word === 'newmtl') {
        current = { name: rest.join(' '), color: { r: 255, g: 255, b: 255, a: 255 }, image: null };
        byName.set(current.name, materials.length);
        materials.push(current);
      } else if (current && word === 'Kd' && rest.length >= 3) {
        current.color = colorFromLinear(Number(rest[0]) || 0, Number(rest[1]) || 0, Number(rest[2]) || 0, current.color.a / 255);
      } else if (current && word === 'd' && rest.length >= 1) {
        current.color = { ...current.color, a: Math.round(Math.max(0, Math.min(1, Number(rest[0]) || 0)) * 255) };
      } else if (current && word === 'map_Kd' && rest.length) {
        const name = pictureName(rest.join(' '));
        images.push({ name, bytes: find(files, name) ?? null });
        current.image = images.length - 1;
      }
    }
  }

  const v: Vec3[] = [];
  const vt: [number, number][] = [];
  type Building = { name: string; index: Map<number, number>; points: Vec3[]; faces: RawFace[] };
  const parts: Building[] = [];
  let part: Building | null = null;
  let material = -1;
  const hasObjects = /^\s*o\s/m.test(text);
  const start = (name: string) => {
    part = { name, index: new Map(), points: [], faces: [] };
    parts.push(part);
  };
  const lines = text.split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    let line = lines[n];
    // A line ending in a backslash goes on.
    while (line.endsWith('\\') && n + 1 < lines.length) line = line.slice(0, -1) + ' ' + lines[++n];
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const [word, ...rest] = t.split(/\s+/);
    if (word === 'v') v.push([Number(rest[0]) || 0, Number(rest[1]) || 0, Number(rest[2]) || 0]);
    else if (word === 'vt') vt.push([Number(rest[0]) || 0, 1 - (Number(rest[1]) || 0)]);
    else if (word === 'o' || (word === 'g' && !hasObjects)) start(rest.join(' '));
    else if (word === 'usemtl') material = byName.get(rest.join(' ')) ?? -1;
    else if (word === 'f' && rest.length >= 3) {
      if (!part) start('');
      const p = part!;
      const corners = rest.map((c) => {
        const [a, b] = c.split('/');
        const vi = Number(a);
        const ti = b ? Number(b) : NaN;
        return { v: vi < 0 ? v.length + vi : vi - 1, t: Number.isNaN(ti) ? -1 : ti < 0 ? vt.length + ti : ti - 1 };
      });
      if (corners.some((c) => !(c.v >= 0 && c.v < v.length))) throw new ModelImportError('error.modelInvalid', { reason: `line ${n + 1}: a face names a point the file hasn’t got` });
      const local = corners.map((c) => {
        let i = p.index.get(c.v);
        if (i === undefined) {
          i = p.points.length;
          p.index.set(c.v, i);
          p.points.push([...v[c.v]] as Vec3);
        }
        return i;
      });
      const uv = corners.every((c) => c.t >= 0 && c.t < vt.length) ? corners.map((c) => [...vt[c.t]] as [number, number]) : null;
      p.faces.push({ v: local, uv, material });
    }
  }

  // Each part placed at the middle of its box, its points about it.
  const out: RawPart[] = parts
    .filter((p) => p.faces.length)
    .map((p) => {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (const q of p.points) for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], q[k]);
        max[k] = Math.max(max[k], q[k]);
      }
      const c = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
      const frame: Frame = [1, 0, 0, c[0], 0, 1, 0, c[1], 0, 0, 1, c[2]];
      return { name: p.name, parent: null, frame, points: p.points.map((q) => [q[0] - c[0], q[1] - c[1], q[2] - c[2]] as Vec3), faces: p.faces };
    });
  return { parts: out, materials, images };
}
