import { toHex8, type RGBA } from '../core/color';
import type { Vec3 } from '../anim/space';
import type { Surface } from '../raster/Surface';
import { faceNormal, transformMesh, triangulateFace, type Mesh } from '../model/mesh';
import { partFrame, partInstances, type Model, type Part } from '../model/model';
import { texturePad, triangleTexels } from '../model/unwrap';
import { PX_PER_METRE, srgbToLinear } from './modelImport';

/**
 * A model written for other apps: glTF 2.0 binary (`.glb`) or Wavefront OBJ with its `.mtl` and
 * pictures, as it rests (no animation). 100 px a metre, Pigmento's y down and z away turned to y up
 * and z towards the viewer. Faces are flat (each corner its own point and normal, as Pigmento
 * shades them) and seen from both sides.
 *
 * A painted part's picture for other apps has its faces' colours under the paint (they show the
 * picture instead of the colour). In glTF, each part is a node (on the node of the part it sits on),
 * a mirrored part's copy is a node of its own, and Pigmento's own colours, paint, pivots, mirrors and
 * ink ride along in \`extras\`, so the file opens in Pigmento as it was.
 */

/** PNG bytes from a straight-alpha picture. */
export type EncodePng = (data: Uint8ClampedArray, w: number, h: number) => Promise<Uint8Array>;

const K = 1 / PX_PER_METRE;
/** A point (or a move) in a file's axes and units. */
const out = (p: Readonly<Vec3>): Vec3 => [p[0] * K, -p[1] * K, -p[2] * K];
/** A direction in a file's axes. */
const outDir = (n: Readonly<Vec3>): Vec3 => [n[0], -n[1], -n[2]];
const linear = (c: RGBA): [number, number, number, number] => [srgbToLinear(c.r / 255), srgbToLinear(c.g / 255), srgbToLinear(c.b / 255), c.a / 255];

/**
 * A part's picture for other apps: each face's place on its texture filled with the face's colour
 * (and the room round it), the paint laid over it.
 */
export function bakedTexture(part: Part): { data: Uint8ClampedArray; size: number } | null {
  const t = part.texture;
  if (!t) return null;
  const size = t.width;
  const data = new Uint8ClampedArray(size * size * 4);
  const inside = new Uint8Array(size * size);
  const near = new Float32Array(size * size).fill(Infinity);
  const pad = texturePad(size);
  for (const f of part.mesh.faces) {
    if (!f.uv) continue;
    const c = f.color ?? part.color;
    for (const [a, b, d] of triangulateFace(part.mesh.points, f)) {
      triangleTexels([f.uv[a][0] * size, f.uv[a][1] * size], [f.uv[b][0] * size, f.uv[b][1] * size], [f.uv[d][0] * size, f.uv[d][1] * size], size, pad, (x, y, _w0, _w1, _w2, inTri, d) => {
        const i = y * size + x;
        if (inside[i] || (!inTri && d >= near[i])) return;
        if (inTri) inside[i] = 1;
        else near[i] = d;
        data.set([c.r, c.g, c.b, 255], i * 4);
      });
    }
  }
  // The paint over it (straight alpha).
  const paint = t.toRGBA();
  for (let i = 0; i < data.length; i += 4) {
    const a = paint[i + 3] / 255;
    if (!a || !data[i + 3]) continue;
    for (let k = 0; k < 3; k++) data[i + k] = paint[i + k] * a + data[i + k] * (1 - a);
  }
  return { data, size };
}

/** A unit quaternion (x, y, z, w) from a rotation's columns. */
function quaternion(c: readonly Vec3[]): [number, number, number, number] {
  const [m00, m10, m20] = c[0];
  const [m01, m11, m21] = c[1];
  const [m02, m12, m22] = c[2];
  const tr = m00 + m11 + m22;
  let q: [number, number, number, number];
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s];
  }
  const l = Math.hypot(...q) || 1;
  return q.map((v) => v / l) as [number, number, number, number];
}

/** A part's node transform for glTF (translation, rotation, scale), in the file's axes: its frame without its pivot. */
function nodeTransform(p: Part): { translation: Vec3; rotation: [number, number, number, number]; scale: Vec3 } {
  // Its turning alone, as Pigmento places parts.
  const F = partFrame({ position: [0, 0, 0], rotation: p.place.rotation, scale: [1, 1, 1] });
  const R = (v: Vec3): Vec3 => [F[0] * v[0] + F[1] * v[1] + F[2] * v[2], F[4] * v[0] + F[5] * v[1] + F[6] * v[2], F[8] * v[0] + F[9] * v[1] + F[10] * v[2]];
  // In the file's axes: C · R · C, C = diag(1, −1, −1).
  const cols = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((e) => outDir(R(outDir(e))));
  const s = p.place.scale;
  // A negative scale (a mirrored part) stays a scale.
  return { translation: out(p.place.position), rotation: quaternion(cols), scale: [s[0], s[1], s[2]] };
}

/** Triangles of a mesh grouped by the look of their faces (colour, and whether on the paint), each corner its own vertex. */
function groupsOf(mesh: Mesh, part: Part, painted: boolean): Map<string, { color: RGBA; textured: boolean; pos: number[]; nor: number[]; uv: number[] }> {
  const groups = new Map<string, { color: RGBA; textured: boolean; pos: number[]; nor: number[]; uv: number[] }>();
  for (const f of mesh.faces) {
    const color = f.color ?? part.color;
    const textured = painted && f.uv !== null;
    const key = `${toHex8(color)} ${textured}`;
    let g = groups.get(key);
    if (!g) {
      g = { color, textured, pos: [], nor: [], uv: [] };
      groups.set(key, g);
    }
    const fn = faceNormal(mesh.points, f);
    // A face with no area still needs a normal of length 1.
    const n = outDir(fn[0] || fn[1] || fn[2] ? fn : [0, 0, -1]);
    for (const tri of triangulateFace(mesh.points, f)) {
      for (const k of tri) {
        g.pos.push(...out(mesh.points[f.v[k]]));
        g.nor.push(...n);
        if (textured) g.uv.push(f.uv![k][0], f.uv![k][1]);
      }
    }
  }
  return groups;
}

/** The model as a glTF 2.0 binary. */
export async function writeGlb(model: Model, encodePng: EncodePng): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const view = (bytes: Uint8Array, target?: number): number => {
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      byteLength += pad;
    }
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length, ...(target ? { target } : {}) });
    chunks.push(bytes);
    byteLength += bytes.length;
    return bufferViews.length - 1;
  };
  const floats = (values: number[], type: 'VEC2' | 'VEC3', bounds = false): number => {
    const a = new Float32Array(values);
    const size = type === 'VEC2' ? 2 : 3;
    const extra: Record<string, unknown> = {};
    if (bounds) {
      const min = Array<number>(size).fill(Infinity);
      const max = Array<number>(size).fill(-Infinity);
      for (let i = 0; i < a.length; i++) {
        min[i % size] = Math.min(min[i % size], a[i]);
        max[i % size] = Math.max(max[i % size], a[i]);
      }
      Object.assign(extra, { min, max });
    }
    accessors.push({ bufferView: view(new Uint8Array(a.buffer), 34962), componentType: 5126, count: a.length / size, type, ...extra });
    return accessors.length - 1;
  };

  const images: Record<string, unknown>[] = [];
  const textures: Record<string, unknown>[] = [];
  const materials: Record<string, unknown>[] = [];
  const meshes: Record<string, unknown>[] = [];
  const nodes: Record<string, unknown>[] = [];
  const image = async (data: Uint8ClampedArray, size: number, name: string): Promise<number> => {
    images.push({ name, mimeType: 'image/png', bufferView: view(await encodePng(new Uint8ClampedArray(data), size, size)) });
    return images.length - 1;
  };
  // Each part's pictures: for other apps (colours under the paint) and Pigmento's own paint.
  const paintImage = new Map<Surface, number>();
  const baked = new Map<Part, number>();
  for (const p of model.parts) {
    if (!p.texture) continue;
    const b = bakedTexture(p)!;
    textures.push({ sampler: 0, source: await image(b.data, b.size, `${p.name} picture`) });
    baked.set(p, textures.length - 1);
    if (!paintImage.has(p.texture)) paintImage.set(p.texture, await image(p.texture.toRGBA(), p.texture.width, `${p.name} paint`));
  }
  const materialOf = new Map<string, number>();
  const material = (p: Part, color: RGBA, textured: boolean): number => {
    const tex = textured ? baked.get(p) : undefined;
    const key = `${toHex8(color)} ${tex ?? '-'}`;
    let i = materialOf.get(key);
    if (i === undefined) {
      const [r, g, b, a] = linear(color);
      materials.push({
        name: tex !== undefined ? `${p.name} painted` : toHex8(color),
        pbrMetallicRoughness: { baseColorFactor: tex !== undefined ? [1, 1, 1, a] : [r, g, b, a], metallicFactor: 0, roughnessFactor: 1, ...(tex !== undefined ? { baseColorTexture: { index: tex } } : {}) },
        doubleSided: true,
        ...(a < 1 ? { alphaMode: 'BLEND' } : {}),
        extras: { pigmento: { color: toHex8(color), ...(tex !== undefined && p.texture ? { paint: paintImage.get(p.texture) } : {}) } },
      });
      i = materials.length - 1;
      materialOf.set(key, i);
    }
    return i;
  };
  const meshOf = (mesh: Mesh, p: Part, name: string): number | null => {
    const primitives: Record<string, unknown>[] = [];
    for (const g of groupsOf(mesh, p, p.texture !== undefined).values()) {
      if (!g.pos.length) continue;
      const attributes: Record<string, number> = { POSITION: floats(g.pos, 'VEC3', true), NORMAL: floats(g.nor, 'VEC3') };
      if (g.textured) attributes.TEXCOORD_0 = floats(g.uv, 'VEC2');
      primitives.push({ attributes, material: material(p, g.color, g.textured), mode: 4 });
    }
    if (!primitives.length) return null;
    meshes.push({ name, primitives });
    return meshes.length - 1;
  };

  // Parts as nodes, each on its part's node; a child's place is from its part's node, so the part's pivot comes first.
  const nodeOf = new Map<string, number>();
  const ordered = [...model.parts];
  for (const p of ordered) {
    const pivot = p.pivot ?? [0, 0, 0];
    const own = { points: p.mesh.points.map((q) => [q[0] - pivot[0], q[1] - pivot[1], q[2] - pivot[2]] as Vec3), faces: p.mesh.faces };
    const m = meshOf(own, p, p.name);
    const t = nodeTransform(p);
    const parent = p.parent ? model.parts.find((q) => q.id === p.parent) : undefined;
    if (parent?.pivot) {
      const pv = out(parent.pivot);
      t.translation = [t.translation[0] - pv[0], t.translation[1] - pv[1], t.translation[2] - pv[2]];
    }
    nodes.push({
      name: p.name,
      ...(m !== null ? { mesh: m } : {}),
      translation: t.translation,
      rotation: t.rotation,
      scale: t.scale,
      ...(p.pivot || p.mirror ? { extras: { pigmento: { ...(p.pivot ? { pivot: out(p.pivot) } : {}), ...(p.mirror ? { mirror: true } : {}) } } } : {}),
    });
    nodeOf.set(p.id, nodes.length - 1);
  }
  const roots: number[] = [];
  for (const p of ordered) {
    const i = nodeOf.get(p.id)!;
    const parent = p.parent ? nodeOf.get(p.parent) : undefined;
    if (parent === undefined) roots.push(i);
    else {
      const kids = (nodes[parent].children as number[] | undefined) ?? [];
      kids.push(i);
      nodes[parent].children = kids;
    }
  }
  // A mirrored part's copy, as other apps can't make it: where it shows, marked so Pigmento leaves it out.
  for (const inst of partInstances(model)) {
    if (!inst.mirrored) continue;
    const m = meshOf(transformMesh(inst.part.mesh, inst.frame), inst.part, `${inst.part.name} (mirror)`);
    if (m === null) continue;
    nodes.push({ name: `${inst.part.name} (mirror)`, mesh: m, extras: { pigmento: { mirrorCopy: true } } });
    roots.push(nodes.length - 1);
  }

  const look = model.look;
  const json = {
    asset: { version: '2.0', generator: 'Pigmento', extras: { pigmento: { look: { outline: look.outline, outlineColor: toHex8(look.outlineColor), outlineWidth: look.outlineWidth } } } },
    scene: 0,
    scenes: [{ nodes: roots }],
    nodes,
    meshes,
    materials,
    ...(textures.length ? { textures, samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }] } : {}),
    ...(images.length ? { images } : {}),
    accessors,
    bufferViews,
    buffers: [{ byteLength }],
  };
  const bin = new Uint8Array(byteLength + ((4 - (byteLength % 4)) % 4));
  let at = 0;
  for (const c of chunks) {
    bin.set(c, at);
    at += c.length;
  }
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = text.length + ((4 - (text.length % 4)) % 4);
  const total = 12 + 8 + jsonLen + 8 + bin.length;
  const glb = new Uint8Array(total);
  const dv = new DataView(glb.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  glb.set(text, 20);
  glb.fill(0x20, 20 + text.length, 20 + jsonLen);
  dv.setUint32(20 + jsonLen, bin.length, true);
  dv.setUint32(24 + jsonLen, 0x004e4942, true);
  glb.set(bin, 28 + jsonLen);
  return glb;
}

/** A name safe as a file name or an OBJ name (no spaces). */
const safe = (s: string) => s.replace(/[^\p{L}\p{N}_.-]+/gu, '_').replace(/^_+|_+$/g, '') || 'part';

/** The model as OBJ text, its `.mtl` and its pictures (each file named after `base`). */
export async function writeObj(model: Model, base: string, encodePng: EncodePng): Promise<{ obj: string; mtl: string; pictures: { name: string; bytes: Uint8Array }[] }> {
  const name = safe(base);
  const obj: string[] = ['# Pigmento', `mtllib ${name}.mtl`];
  const mtl: string[] = ['# Pigmento'];
  const pictures: { name: string; bytes: Uint8Array }[] = [];
  const pictureOf = new Map<Part, string>();
  for (const [i, p] of model.parts.entries()) {
    const b = bakedTexture(p);
    if (!b) continue;
    const file = `${name}-${i + 1}.png`;
    pictures.push({ name: file, bytes: await encodePng(b.data, b.size, b.size) });
    pictureOf.set(p, file);
  }
  const materialOf = new Map<string, string>();
  const material = (p: Part, color: RGBA, textured: boolean): string => {
    const pic = textured ? pictureOf.get(p) : undefined;
    const key = `${toHex8(color)} ${pic ?? '-'}`;
    let m = materialOf.get(key);
    if (!m) {
      m = pic ? `${safe(p.name)}_painted_${materialOf.size + 1}` : `colour_${toHex8(color).slice(1)}`;
      const [r, g, b, a] = linear(color);
      mtl.push('', `newmtl ${m}`, pic ? 'Kd 1 1 1' : `Kd ${r.toFixed(6)} ${g.toFixed(6)} ${b.toFixed(6)}`, `d ${a.toFixed(6)}`, 'illum 1');
      if (pic) mtl.push(`map_Kd ${pic}`);
      materialOf.set(key, m);
    }
    return m;
  };
  let vCount = 0;
  let tCount = 0;
  for (const inst of partInstances(model)) {
    const p = inst.part;
    const world = transformMesh(p.mesh, inst.frame);
    obj.push(`o ${safe(p.name)}${inst.mirrored ? '_mirror' : ''}`);
    for (const q of world.points) obj.push(`v ${out(q).map((x) => x.toFixed(6)).join(' ')}`);
    let last = '';
    for (const f of world.faces) {
      const textured = p.texture !== undefined && f.uv !== null;
      const m = material(p, f.color ?? p.color, textured);
      if (m !== last) {
        obj.push(`usemtl ${m}`);
        last = m;
      }
      if (textured) {
        for (const [u, v] of f.uv!) obj.push(`vt ${u.toFixed(6)} ${(1 - v).toFixed(6)}`);
        obj.push(`f ${f.v.map((v, k) => `${vCount + v + 1}/${tCount + k + 1}`).join(' ')}`);
        tCount += f.uv!.length;
      } else obj.push(`f ${f.v.map((v) => vCount + v + 1).join(' ')}`);
    }
    vCount += world.points.length;
  }
  return { obj: obj.join('\n') + '\n', mtl: mtl.join('\n') + '\n', pictures };
}
