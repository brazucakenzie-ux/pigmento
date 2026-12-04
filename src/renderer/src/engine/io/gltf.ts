import type { Frame } from '../anim/frames';
import { frameChain, IDENTITY_FRAME } from '../anim/frames';
import type { Vec3 } from '../anim/space';
import { parseHex } from '../core/color';
import type { ModelLook } from '../model/model';
import { colorFromLinear, ModelImportError, type RawFace, type RawImage, type RawMaterial, type RawModel, type RawPart } from './modelImport';

/**
 * glTF 2.0 (`.glb`, or `.gltf` with its `.bin` and pictures beside it) read into a RawModel:
 * each node with a mesh becomes a part, sitting on the nearest node above it that has one (nodes
 * between are taken into its place), its triangles (also strips and fans) with their UVs and
 * materials (base colour, and its picture). Cameras, lights, skins, animations and lines are left
 * out. Compressed meshes and pictures that need decoders Pigmento hasn't got are refused.
 */

type Json = Record<string, unknown>;

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

/** Extensions that change how a file must be read and that Pigmento can't read. */
const UNREADABLE = new Set(['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_texture_basisu']);

const isObj = (x: unknown): x is Json => typeof x === 'object' && x !== null && !Array.isArray(x);
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const num = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const bad = (reason: string) => new ModelImportError('error.modelInvalid', { reason });

/** Whether bytes are a binary glTF. */
export function isGlb(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) === GLB_MAGIC;
}

/** The file names a `.gltf` (JSON) names beside it: its buffers and pictures (not data in the file). */
export function gltfSideFiles(text: string): string[] {
  try {
    const j = JSON.parse(text) as Json;
    return [...arr(j.buffers), ...arr(j.images)].flatMap((b) => (isObj(b) && typeof b.uri === 'string' && !b.uri.startsWith('data:') ? [decodeURIComponent(b.uri)] : []));
  } catch {
    return [];
  }
}

function base64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A glTF file (`files` holds what it names beside it, by name) as a RawModel. */
export function parseGltf(bytes: Uint8Array, files: ReadonlyMap<string, Uint8Array> = new Map()): RawModel {
  let json: Json;
  let bin: Uint8Array | null = null;
  try {
    if (isGlb(bytes)) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (dv.getUint32(4, true) !== 2) throw bad('not glTF 2.0');
      const length = Math.min(dv.getUint32(8, true), bytes.length);
      let at = 12;
      let text: string | null = null;
      while (at + 8 <= length) {
        const len = dv.getUint32(at, true);
        const type = dv.getUint32(at + 4, true);
        const body = bytes.subarray(at + 8, Math.min(length, at + 8 + len));
        if (type === CHUNK_JSON && text === null) text = new TextDecoder().decode(body);
        else if (type === CHUNK_BIN && bin === null) bin = body;
        at += 8 + len + ((4 - (len % 4)) % 4);
      }
      if (text === null) throw bad('no JSON');
      json = JSON.parse(text) as Json;
    } else {
      json = JSON.parse(new TextDecoder().decode(bytes)) as Json;
    }
  } catch (err) {
    if (err instanceof ModelImportError) throw err;
    throw bad('not glTF');
  }
  if (!isObj(json) || !isObj(json.asset) || !String(json.asset.version ?? '').startsWith('2')) throw bad('not glTF 2.0');
  for (const e of arr(json.extensionsRequired)) if (typeof e === 'string' && UNREADABLE.has(e)) throw new ModelImportError('error.modelUnsupported', { feature: e });

  // Buffers: the GLB's own, data in the file, or files beside it.
  const buffers: (Uint8Array | null)[] = arr(json.buffers).map((b, i) => {
    if (!isObj(b)) return null;
    if (typeof b.uri !== 'string') return i === 0 ? bin : null;
    if (b.uri.startsWith('data:')) {
      const comma = b.uri.indexOf(',');
      return comma > 0 && b.uri.slice(0, comma).endsWith(';base64') ? base64(b.uri.slice(comma + 1)) : null;
    }
    const name = decodeURIComponent(b.uri);
    const f = files.get(name) ?? files.get(name.split(/[\\/]/).pop()!);
    if (!f) throw new ModelImportError('error.modelMissingFile', { file: name });
    return f;
  });
  const views = arr(json.bufferViews).map((v) => (isObj(v) ? v : {}));
  const viewBytes = (i: number): { bytes: Uint8Array; stride: number } | null => {
    const v = views[i];
    const buf = v ? buffers[num(v.buffer, -1)] : null;
    if (!v || !buf) return null;
    const off = num(v.byteOffset, 0);
    const len = num(v.byteLength, 0);
    if (off + len > buf.length) throw bad('a buffer is too short');
    return { bytes: buf.subarray(off, off + len), stride: num(v.byteStride, 0) };
  };

  // Accessors: numbers out of their buffers, ints made 0 … 1 when normalized.
  const accessors = arr(json.accessors).map((a) => (isObj(a) ? a : {}));
  const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const read = (i: number): { count: number; size: number; at: (k: number, c: number) => number } => {
    const a = accessors[i];
    if (!a) throw bad('a missing accessor');
    const count = num(a.count, 0);
    const size = COMPONENTS[String(a.type)] ?? 0;
    const type = num(a.componentType, 0);
    const width = type === 5126 || type === 5125 ? 4 : type === 5123 || type === 5122 ? 2 : type === 5121 || type === 5120 ? 1 : 0;
    if (!size || !width) throw bad('an unknown accessor type');
    if (a.bufferView === undefined) return { count, size, at: () => 0 };
    const view = viewBytes(num(a.bufferView, -1));
    if (!view) throw bad('a missing buffer');
    const stride = view.stride || size * width;
    const off = num(a.byteOffset, 0);
    if (count > 0 && off + (count - 1) * stride + size * width > view.bytes.length) throw bad('an accessor runs past its buffer');
    const dv = new DataView(view.bytes.buffer, view.bytes.byteOffset, view.bytes.byteLength);
    const norm = a.normalized === true;
    const get = (o: number): number => {
      switch (type) {
        case 5126:
          return dv.getFloat32(o, true);
        case 5125:
          return dv.getUint32(o, true);
        case 5123:
          return norm ? dv.getUint16(o, true) / 65535 : dv.getUint16(o, true);
        case 5122:
          return norm ? Math.max(-1, dv.getInt16(o, true) / 32767) : dv.getInt16(o, true);
        case 5121:
          return norm ? dv.getUint8(o) / 255 : dv.getUint8(o);
        default:
          return norm ? Math.max(-1, dv.getInt8(o) / 127) : dv.getInt8(o);
      }
    };
    return { count, size, at: (k, c) => get(off + k * stride + c * width) };
  };

  // Pictures: in a buffer, in the file, or beside it.
  const images: RawImage[] = arr(json.images).map((im, i) => {
    const name = isObj(im) && typeof im.name === 'string' ? im.name : `picture ${i + 1}`;
    if (!isObj(im)) return { name, bytes: null };
    if (im.bufferView !== undefined) return { name, bytes: viewBytes(num(im.bufferView, -1))?.bytes ?? null };
    if (typeof im.uri === 'string') {
      if (im.uri.startsWith('data:')) {
        const comma = im.uri.indexOf(',');
        return { name, bytes: comma > 0 ? base64(im.uri.slice(comma + 1)) : null };
      }
      const file = decodeURIComponent(im.uri);
      return { name, bytes: files.get(file) ?? files.get(file.split(/[\\/]/).pop()!) ?? null };
    }
    return { name, bytes: null };
  });
  const textures = arr(json.textures).map((t) => {
    if (!isObj(t)) return null;
    const ext = isObj(t.extensions) ? t.extensions : {};
    // A WebP or other picture named by an extension (Pigmento's decoder reads WebP).
    for (const e of Object.values(ext)) if (isObj(e) && typeof e.source === 'number') return e.source;
    return typeof t.source === 'number' ? t.source : null;
  });
  const materials: RawMaterial[] = arr(json.materials).map((m, i) => {
    const mm = isObj(m) ? m : {};
    const pbr = isObj(mm.pbrMetallicRoughness) ? mm.pbrMetallicRoughness : {};
    const f = arr(pbr.baseColorFactor).map((x) => num(x, 1));
    const tex = isObj(pbr.baseColorTexture) ? textures[num(pbr.baseColorTexture.index, -1)] ?? null : null;
    const own = isObj(mm.extras) && isObj(mm.extras.pigmento) ? mm.extras.pigmento : null;
    const hex = own && typeof own.color === 'string' ? parseHex(own.color) : null;
    return {
      name: typeof mm.name === 'string' ? mm.name : `Material ${i + 1}`,
      color: hex ?? colorFromLinear(f[0] ?? 1, f[1] ?? 1, f[2] ?? 1, f[3] ?? 1),
      image: tex ?? null,
      ...(own && typeof own.paint === 'number' ? { paint: own.paint } : {}),
    };
  });
  const texCoordOf = (m: number): number => {
    const mm = arr(json.materials)[m];
    const pbr = isObj(mm) && isObj(mm.pbrMetallicRoughness) ? mm.pbrMetallicRoughness : {};
    return isObj(pbr.baseColorTexture) ? num(pbr.baseColorTexture.texCoord, 0) : 0;
  };

  // A mesh's triangles (strips and fans made triangles; points and lines left out).
  const meshes = arr(json.meshes).map((mesh) => {
    const points: Vec3[] = [];
    const faces: RawFace[] = [];
    for (const prim of isObj(mesh) ? arr(mesh.primitives) : []) {
      if (!isObj(prim) || !isObj(prim.attributes)) continue;
      const mode = num(prim.mode, 4);
      if (mode !== 4 && mode !== 5 && mode !== 6) continue;
      if (isObj(prim.extensions) && Object.keys(prim.extensions).some((k) => UNREADABLE.has(k))) throw new ModelImportError('error.modelUnsupported', { feature: Object.keys(prim.extensions).join(', ') });
      if (typeof prim.attributes.POSITION !== 'number') continue;
      const pos = read(prim.attributes.POSITION);
      const material = typeof prim.material === 'number' ? prim.material : -1;
      const uvName = `TEXCOORD_${material >= 0 ? texCoordOf(material) : 0}`;
      const uvs = typeof prim.attributes[uvName] === 'number' ? read(prim.attributes[uvName] as number) : null;
      const base = points.length;
      for (let k = 0; k < pos.count; k++) points.push([pos.at(k, 0), pos.at(k, 1), pos.at(k, 2)]);
      const idx = typeof prim.indices === 'number' ? read(prim.indices) : null;
      const n = idx ? idx.count : pos.count;
      const index = (k: number) => (idx ? idx.at(k, 0) : k);
      const tri = (a: number, b: number, c: number) => {
        if (a >= pos.count || b >= pos.count || c >= pos.count || a === b || b === c || a === c) return;
        faces.push({ v: [base + a, base + b, base + c], uv: uvs ? [a, b, c].map((k) => [uvs.at(k, 0), uvs.at(k, 1)] as [number, number]) : null, material });
      };
      if (mode === 4) for (let k = 0; k + 2 < n; k += 3) tri(index(k), index(k + 1), index(k + 2));
      else if (mode === 5) {
        for (let k = 0; k + 2 < n; k++) {
          if (k % 2) tri(index(k + 1), index(k), index(k + 2));
          else tri(index(k), index(k + 1), index(k + 2));
        }
      }
      else for (let k = 1; k + 1 < n; k++) tri(index(0), index(k), index(k + 1));
    }
    return { name: isObj(mesh) && typeof mesh.name === 'string' ? mesh.name : '', points, faces };
  });

  // Nodes: each with a mesh a part, on the nearest one above with a mesh.
  const nodes = arr(json.nodes).map((n) => (isObj(n) ? n : {}));
  const parts: RawPart[] = [];
  /** Each part's node, to keep the file's order. */
  const nodeOfPart: number[] = [];
  const localOf = (n: Json): Frame => {
    const m = arr(n.matrix).map((x) => num(x, 0));
    // Column-major 4 × 4.
    if (m.length === 16) return [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]];
    const t = arr(n.translation).map((x) => num(x, 0));
    const r = arr(n.rotation).map((x) => num(x, 0));
    const s = arr(n.scale).map((x) => num(x, 1));
    const [qx, qy, qz, qw] = r.length === 4 ? r : [0, 0, 0, 1];
    const [sx, sy, sz] = s.length === 3 ? s : [1, 1, 1];
    const [tx, ty, tz] = t.length === 3 ? t : [0, 0, 0];
    return [
      (1 - 2 * (qy * qy + qz * qz)) * sx,
      2 * (qx * qy - qz * qw) * sy,
      2 * (qx * qz + qy * qw) * sz,
      tx,
      2 * (qx * qy + qz * qw) * sx,
      (1 - 2 * (qx * qx + qz * qz)) * sy,
      2 * (qy * qz - qx * qw) * sz,
      ty,
      2 * (qx * qz - qy * qw) * sx,
      2 * (qy * qz + qx * qw) * sy,
      (1 - 2 * (qx * qx + qy * qy)) * sz,
      tz,
    ];
  };
  const seen = new Set<number>();
  const visit = (i: number, parent: number | null, above: Frame): void => {
    const n = nodes[i];
    if (!n || seen.has(i)) return;
    seen.add(i);
    const F = frameChain(above, localOf(n));
    let me = parent;
    let next = F;
    const own = isObj(n.extras) && isObj(n.extras.pigmento) ? n.extras.pigmento : null;
    // A mirrored copy Pigmento wrote for other apps: the part's mirror makes it again.
    if (own?.mirrorCopy === true) return;
    if (typeof n.mesh === 'number' && meshes[n.mesh]) {
      const mesh = meshes[n.mesh];
      const pivot = own && Array.isArray(own.pivot) && own.pivot.length === 3 ? (own.pivot.map((x) => num(x, 0)) as Vec3) : undefined;
      parts.push({
        name: typeof n.name === 'string' && n.name ? n.name : mesh.name,
        parent,
        frame: F,
        points: mesh.points.map((p) => [...p] as Vec3),
        faces: mesh.faces.map((f) => ({ ...f, v: [...f.v] })),
        ...(pivot ? { pivot } : {}),
        ...(own?.mirror === true ? { mirror: true } : {}),
      });
      me = parts.length - 1;
      nodeOfPart.push(i);
      next = [...IDENTITY_FRAME] as Frame;
    }
    for (const c of arr(n.children)) if (typeof c === 'number') visit(c, me, next);
  };
  const scenes = arr(json.scenes);
  const scene = scenes[num(json.scene, 0)];
  const children = new Set(nodes.flatMap((n) => arr(n.children)));
  const roots = isObj(scene) && Array.isArray(scene.nodes) ? scene.nodes : nodes.map((_, i) => i).filter((i) => !children.has(i));
  for (const r of roots) if (typeof r === 'number') visit(r, null, [...IDENTITY_FRAME] as Frame);

  // In the file's node order, each part after the part it sits on.
  const order: number[] = [];
  const placed = new Set<number>();
  while (order.length < parts.length) {
    let best = -1;
    for (let k = 0; k < parts.length; k++) {
      const pa = parts[k].parent;
      if (placed.has(k) || (pa !== null && !placed.has(pa))) continue;
      if (best < 0 || nodeOfPart[k] < nodeOfPart[best]) best = k;
    }
    order.push(best);
    placed.add(best);
  }
  const at = new Map(order.map((k, n) => [k, n]));
  const sorted = order.map((k) => ({ ...parts[k], parent: parts[k].parent === null ? null : at.get(parts[k].parent!)! }));
  parts.splice(0, parts.length, ...sorted);

  const asset = json.asset;
  const ownLook = isObj(asset.extras) && isObj(asset.extras.pigmento) && isObj(asset.extras.pigmento.look) ? asset.extras.pigmento.look : null;
  const look = ownLook ? lookOf(ownLook) : undefined;
  return { parts, materials, images, ...(look ? { look } : {}) };
}

function lookOf(j: Json): ModelLook | undefined {
  const c = typeof j.outlineColor === 'string' ? parseHex(j.outlineColor) : null;
  if (typeof j.outline !== 'boolean' || !c || typeof j.outlineWidth !== 'number') return undefined;
  return { outline: j.outline, outlineColor: c, outlineWidth: Math.max(0.5, Math.min(50, j.outlineWidth)) };
}
