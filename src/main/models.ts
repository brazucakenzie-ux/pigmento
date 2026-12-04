import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { OpenedModel } from '@shared/assets';

/**
 * 3D model files from other apps, read with the files they name beside them: a `.gltf`'s buffers
 * and pictures, an `.obj`'s `.mtl`s and their pictures. Only files of those kinds are read, only
 * from the model's own folder (or below it; a name pointing elsewhere is looked for there by its
 * file name alone), and only so much in all.
 */

export const MODEL_EXTENSIONS = ['glb', 'gltf', 'obj'] as const;
const MAX_BYTES = 256 * 1024 * 1024;
const MAX_FILES = 64;
const SIDE_EXTENSIONS = new Set(['bin', 'mtl', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']);

/** Model files a Save dialog has just chosen: only these may be written (with their .mtl and pictures beside them). */
const chosen = new Set<string>();

/** A side file's name: a plain name of a material or picture, in the same folder. */
const SIDE_NAME = /^[^\\/:*?"<>|]+\.(mtl|png)$/i;

export function chooseModelPath(p: string): { path: string; format: 'glb' | 'obj' } {
  let at = p;
  let ext = path.extname(at).slice(1).toLowerCase();
  if (ext !== 'glb' && ext !== 'obj') {
    at = `${at}.glb`;
    ext = 'glb';
  }
  chosen.add(at);
  return { path: at, format: ext as 'glb' | 'obj' };
}

/** A model's file (chosen by a Save dialog) and the files beside it, written. */
export async function writeModelFiles(p: string, main: Uint8Array, side: Record<string, Uint8Array>, write: (file: string, bytes: Uint8Array) => Promise<void>): Promise<void> {
  if (!chosen.has(p)) throw new Error('This file wasn’t chosen to save to');
  const names = Object.keys(side);
  if (names.length > MAX_FILES || names.some((n) => !SIDE_NAME.test(n) || n.startsWith('.'))) throw new Error('Invalid file names');
  for (const n of names) await write(path.join(path.dirname(p), n), side[n]);
  await write(p, main);
  chosen.delete(p);
}

export function isModelPath(p: string): boolean {
  return (MODEL_EXTENSIONS as readonly string[]).includes(path.extname(p).slice(1).toLowerCase());
}

/** The names a `.gltf` gives its buffers and pictures (data inside it left out). */
function gltfNames(text: string): string[] {
  try {
    const j = JSON.parse(text) as { buffers?: { uri?: unknown }[]; images?: { uri?: unknown }[] };
    return [...(j.buffers ?? []), ...(j.images ?? [])].flatMap((b) => (b && typeof b.uri === 'string' && !b.uri.startsWith('data:') ? [safeDecode(b.uri)] : []));
  } catch {
    return [];
  }
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The lines `word …` of a text, with what follows the word. */
function lines(text: string, word: string): string[] {
  const out: string[] = [];
  for (const l of text.split(/\r?\n/)) {
    const m = new RegExp(`^\\s*${word}\\s+(.+?)\\s*$`).exec(l);
    if (m) out.push(m[1]);
  }
  return out;
}

/** A `map_Kd` line's file (its options come first). */
function mapFile(args: string): string {
  const words = args.split(/\s+/);
  const takes: Record<string, number> = { '-blendu': 1, '-blendv': 1, '-bm': 1, '-boost': 1, '-cc': 1, '-clamp': 1, '-imfchan': 1, '-mm': 2, '-o': 3, '-s': 3, '-t': 3, '-texres': 1 };
  let i = 0;
  while (i < words.length && takes[words[i]] !== undefined) i += 1 + takes[words[i]];
  return words.slice(i).join(' ');
}

/** A model file and the files it names beside it (by the names it gives them). */
export async function readModelFiles(p: string): Promise<OpenedModel> {
  const stat = await fs.stat(p);
  if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('File is too large');
  const main = await fs.readFile(p);
  const folder = path.dirname(p);
  let total = main.length;
  const files: Record<string, Uint8Array> = {};
  const read = async (name: string): Promise<Buffer | null> => {
    if (name in files || Object.keys(files).length >= MAX_FILES) return null;
    if (!SIDE_EXTENSIONS.has(path.extname(name).slice(1).toLowerCase())) return null;
    // Inside the model's folder, or else its file name there.
    let at = path.resolve(folder, name);
    const rel = path.relative(folder, at);
    if (rel.startsWith('..') || path.isAbsolute(rel)) at = path.join(folder, path.basename(name.replace(/\\/g, '/')));
    try {
      const s = await fs.stat(at);
      if (!s.isFile() || total + s.size > MAX_BYTES) return null;
      const buf = await fs.readFile(at);
      total += buf.length;
      files[name] = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      return buf;
    } catch {
      return null;
    }
  };
  const ext = path.extname(p).slice(1).toLowerCase();
  if (ext === 'gltf') for (const n of gltfNames(main.toString('utf8'))) await read(n);
  if (ext === 'obj') {
    for (const lib of lines(main.toString('utf8'), 'mtllib')) {
      const mtl = await read(lib);
      if (mtl) for (const pic of lines(mtl.toString('utf8'), 'map_Kd')) await read(mapFile(pic));
    }
  }
  return { name: path.basename(p), bytes: new Uint8Array(main.buffer, main.byteOffset, main.byteLength), files };
}
