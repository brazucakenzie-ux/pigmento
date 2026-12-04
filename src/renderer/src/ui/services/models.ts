import type { OpenedModel } from '@shared/assets';
import { parseGltf } from '@engine/io/gltf';
import { parseObj } from '@engine/io/obj';
import { buildModel, ModelImportError } from '@engine/io/modelImport';
import { writeGlb, writeObj } from '@engine/io/modelExport';
import { engine } from '../state/engine';
import { showToast } from '../state/store';

/**
 * 3D models from other apps into the picture: File > Import 3D model… and files dropped on the
 * canvas. Each becomes a model piece named after its file, as one undo step.
 */

export const MODEL_FILE = /\.(glb|gltf|obj)$/i;

/** Pick a .glb, .gltf or .obj and add it to the picture as a model. */
export async function importModelFile(): Promise<boolean> {
  let file: OpenedModel | null;
  try {
    file = await window.pigmento.files.openModel();
  } catch {
    showToast({ kind: 'error', key: 'error.modelRead', params: { name: '' } });
    return false;
  }
  return file ? importOpenedModel(file) : false;
}

/** The model piece to export: the one being edited, or the selected one. */
function modelPieceId(): string | null {
  const ed = engine.modelEditor;
  if (ed) return ed.pieceId;
  const id = engine.anim.selectedId;
  return id && engine.anim.piece(id)?.model ? id : null;
}

/** Export model…: the model piece as .glb or .obj (+ .mtl and pictures), as it rests. */
export async function exportModelFile(): Promise<boolean> {
  const id = modelPieceId();
  const piece = id ? engine.anim.piece(id) : null;
  if (!piece?.model) return false;
  let where: { path: string; format: 'glb' | 'obj' } | null;
  try {
    where = await window.pigmento.files.chooseModelSave(`${piece.name}.glb`);
  } catch {
    where = null;
  }
  if (!where) return false;
  const name = where.path.split(/[\\/]/).pop() ?? where.path;
  const encode = (data: Uint8ClampedArray, w: number, h: number) => engine.codecs.encode('png', w, h, new Uint8ClampedArray(data), 100, 72);
  try {
    if (where.format === 'glb') await window.pigmento.files.writeModel(where.path, await writeGlb(piece.model, encode), {});
    else {
      const { obj, mtl, pictures } = await writeObj(piece.model, name.replace(/\.obj$/i, ''), encode);
      const base = obj.match(/^mtllib (.+)$/m)![1];
      await window.pigmento.files.writeModel(where.path, new TextEncoder().encode(obj), { [base]: new TextEncoder().encode(mtl), ...Object.fromEntries(pictures.map((p) => [p.name, p.bytes])) });
    }
  } catch {
    showToast({ kind: 'error', key: 'error.modelSave', params: { name } });
    return false;
  }
  showToast({ kind: 'info', key: 'notice.modelExported', params: { name } });
  return true;
}

/** A model file dropped on the canvas. */
export async function importDroppedModel(f: File): Promise<boolean> {
  const file = await window.pigmento.files.readDroppedModel(f).catch(() => null);
  if (!file) {
    showToast({ kind: 'error', key: 'error.modelRead', params: { name: f.name } });
    return false;
  }
  return importOpenedModel(file);
}

/** A model file (and the files it names beside it) read, made a model and added to the picture. */
export async function importOpenedModel(file: OpenedModel): Promise<boolean> {
  const name = file.name;
  const files = new Map(Object.entries(file.files));
  let missing = false;
  try {
    const raw = /\.obj$/i.test(name) ? parseObj(new TextDecoder().decode(file.bytes), files) : parseGltf(file.bytes, files);
    const used = new Set(raw.materials.flatMap((m) => [m.image, m.paint ?? null]).filter((i): i is number => i !== null));
    if ([...used].some((i) => !raw.images[i]?.bytes)) missing = true;
    const { model, scaled } = await buildModel(raw, { w: engine.doc.width, h: engine.doc.height }, async (img) => {
      try {
        return await engine.codecs.decode(img.bytes!);
      } catch {
        missing = true;
        return null;
      }
    });
    if (!engine.addModel(model, name.replace(MODEL_FILE, ''))) return false;
    showToast({ kind: 'info', key: scaled ? 'notice.modelImportedScaled' : 'notice.modelImported', params: { name, count: model.parts.length } });
    if (missing) showToast({ kind: 'info', key: 'notice.modelPicturesMissing', params: { name } });
    return true;
  } catch (err) {
    if (err instanceof ModelImportError) showToast({ kind: 'error', key: err.key, params: { ...err.params, name } });
    else showToast({ kind: 'error', key: 'error.modelRead', params: { name } });
    return false;
  }
}
