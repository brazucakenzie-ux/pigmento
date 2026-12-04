import { describe, expect, it } from 'vitest';
import { PaintDocument } from '@engine/doc/Document';
import { History } from '@engine/history/History';
import { AnimationController, type AnimHost } from '@engine/anim/AnimationController';
import { modelFromShape } from '@engine/model/library';
import { faceNormal, triangulateFace, type Mesh } from '@engine/model/mesh';
import type { Model } from '@engine/model/model';
import { ModelEditor } from '@engine/model/editor/ModelEditor';
import { projectPoint } from '@engine/model/editor/modelCamera';
import { defaultBrush } from '@engine/brush/types';
import { rasterizeModel, screenModelAt } from '@engine/model/modelDraw';
import type { Vec3 } from '@engine/anim/space';
import type { Surface } from '@engine/raster/Surface';

const W = 800;
const H = 600;
const CLAY = { r: 188, g: 196, b: 214, a: 255 };
const RED = { r: 220, g: 30, b: 40, a: 255 };
const BLUE = { r: 20, g: 40, b: 230, a: 255 };

function setup(model: Model, size = 24) {
  const doc = new PaintDocument({ width: 800, height: 600 });
  const history = new History();
  const host: AnimHost = { get doc() { return doc; }, history, commitLive: () => undefined, notify: () => undefined, animationChanged: () => undefined };
  const anim = new AnimationController(host);
  anim.namer = (n) => `Model ${n}`;
  const p = anim.addModel(model, doc.layers[0].id, { x: 400, y: 300 })!;
  const changed: Surface[] = [];
  const brush = { settings: defaultBrush({ hardness: 1 }), size, opacity: 1, pressure: false };
  const editor = new ModelEditor(
    { anim, doc, history, editorChanged: () => undefined, notify: () => undefined, primary: RED, secondary: BLUE, modelBrush: (tool) => (tool === 'eraser' ? { ...brush, size: size + 16 } : brush), paintChanged: (t) => void changed.push(t) },
    p.id,
    W,
    H,
  );
  editor.setView('front');
  const at = (P: Vec3) => projectPoint(editor.camera, W, H, P)!;
  const stroke = (from: Vec3, to: Vec3, button = 0) => {
    const a = at(from);
    const b = at(to);
    editor.pointerDown(a, button, 1, { shift: false, space: false });
    for (let i = 1; i <= 10; i++) editor.pointerMove({ x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10 }, 1);
    editor.pointerUp(b, 1);
  };
  return { anim, history, editor, piece: p, at, stroke, changed, part: () => anim.piece(p.id)!.model!.parts[0] };
}

const box = () => modelFromShape('box', { width: 100, height: 100, depth: 100 }, CLAY, 'Box');
const faceTo = (m: Mesh, axis: number, sign: number) => m.faces.findIndex((f) => faceNormal(m.points, f)[axis] * sign > 0.99);

/** The paint at a point of a face (its texture at the point's UV). */
function paintAt(mesh: Mesh, texture: Surface, face: number, P: Vec3): [number, number, number, number] {
  const f = mesh.faces[face];
  for (const [i, j, k] of triangulateFace(mesh.points, f)) {
    const [A, B, C] = [mesh.points[f.v[i]], mesh.points[f.v[j]], mesh.points[f.v[k]]];
    // Barycentric weights in the triangle's plane.
    const v0 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const v1 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const v2 = [P[0] - A[0], P[1] - A[1], P[2] - A[2]];
    const d = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    const [d00, d01, d11, d20, d21] = [d(v0, v0), d(v0, v1), d(v1, v1), d(v2, v0), d(v2, v1)];
    const den = d00 * d11 - d01 * d01;
    const b = (d11 * d20 - d01 * d21) / den;
    const c = (d00 * d21 - d01 * d20) / den;
    const a = 1 - b - c;
    if (a < -1e-9 || b < -1e-9 || c < -1e-9) continue;
    const uv = f.uv!;
    const u = a * uv[i][0] + b * uv[j][0] + c * uv[k][0];
    const v = a * uv[i][1] + b * uv[j][1] + c * uv[k][1];
    const px = texture.getPixel(Math.floor(u * texture.width), Math.floor(v * texture.height));
    return [px.r, px.g, px.b, px.a];
  }
  throw new Error('not on the face');
}

describe('painting on a model', () => {
  it('paints a stroke where the faces are seen, into the part’s own texture, as one undo step', () => {
    const s = setup(box());
    s.editor.setPaint('brush');
    expect(s.editor.info().paint).toBe('brush');
    s.stroke([-30, 0, -50], [30, 0, -50]);
    expect(s.history.entries().slice(1).map((e) => e.label)).toEqual(['history.modelPaint']);
    const p = s.part();
    expect(p.texture?.width).toBe(512);
    expect(p.mesh.faces.every((f) => f.uv)).toBe(true);
    const front = faceTo(p.mesh, 2, -1);
    expect(paintAt(p.mesh, p.texture!, front, [0, 0, -50])).toEqual([RED.r, RED.g, RED.b, 255]);
    // Away from the stroke, and on the faces behind, nothing.
    expect(paintAt(p.mesh, p.texture!, front, [0, 40, -50])[3]).toBe(0);
    expect(paintAt(p.mesh, p.texture!, faceTo(p.mesh, 2, 1), [0, 0, 50])[3]).toBe(0);
    expect(s.changed.length).toBeGreaterThan(0);
    // Undo takes it off, with the texture it had (none).
    s.history.undo();
    expect(s.part().texture).toBeUndefined();
  });

  it('paints colour 2 with the right button, erases back to the faces’ colour, and fills whole faces', () => {
    const s = setup(box());
    s.editor.setPaint('brush');
    s.stroke([-30, -20, -50], [30, -20, -50], 2);
    let p = s.part();
    const front = faceTo(p.mesh, 2, -1);
    expect(paintAt(p.mesh, p.texture!, front, [0, -20, -50])).toEqual([BLUE.r, BLUE.g, BLUE.b, 255]);
    s.editor.setPaint('eraser');
    s.stroke([-30, -20, -50], [30, -20, -50]);
    p = s.part();
    expect(paintAt(p.mesh, p.texture!, front, [0, -20, -50])[3]).toBe(0);
    // Erased all of it (the eraser wider than the brush): nothing left, not even round the stroke's soft edge.
    let left = 0;
    const d = p.texture!.toRGBA();
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) left++;
    expect(left).toBe(0);
    s.editor.setPaint('fill');
    const c = s.at([10, 10, -50]);
    s.editor.pointerDown(c, 0, 1, { shift: false, space: false });
    s.editor.pointerUp(c, 1);
    p = s.part();
    for (const P of [[-49, -49, -50], [0, 0, -50], [49, 49, -50]] as Vec3[]) expect(paintAt(p.mesh, p.texture!, front, P)).toEqual([RED.r, RED.g, RED.b, 255]);
    expect(paintAt(p.mesh, p.texture!, faceTo(p.mesh, 1, -1), [0, -50, 0])[3]).toBe(0);
    expect(s.history.entries().slice(1).map((e) => e.label)).toEqual(['history.modelPaint', 'history.modelErasePaint', 'history.modelFill']);
    // Esc leaves painting, then the editor.
    expect(s.editor.cancel()).toBe(true);
    expect(s.editor.paintTool).toBeNull();
  });

  it('keeps paint to the selected faces when some are selected', () => {
    const s = setup(box());
    s.editor.select([s.part().id]);
    s.editor.editPolygons(true);
    s.editor.poly!.setMode('faces');
    s.editor.poly!.select([faceTo(s.part().mesh, 1, -1)]);
    s.editor.setPaint('brush');
    // Over the front face only: nothing selected there, nothing painted.
    s.stroke([-30, 0, -50], [30, 0, -50]);
    expect(s.history.entries()).toHaveLength(1);
    // The front face selected: painted, and still selected.
    const front = faceTo(s.part().mesh, 2, -1);
    s.editor.poly!.select([front]);
    s.stroke([-30, 0, -50], [30, 0, -50]);
    const p = s.part();
    expect(paintAt(p.mesh, p.texture!, front, [0, 0, -50])[3]).toBe(255);
    expect(s.editor.poly!.ids).toEqual([front]);
  });

  it('paints both sides of a mirrored part at once (they share its texture)', () => {
    const m = box();
    const s = setup({ ...m, parts: [{ ...m.parts[0], place: { ...m.parts[0].place, position: [80, 0, 0], scale: [0.5, 0.5, 0.5] }, mirror: true }] });
    s.editor.setPaint('brush');
    // Over the copy on the left only.
    s.stroke([-90, 0, -25], [-70, 0, -25]);
    const p = s.part();
    expect(p.texture!.bytes).toBeGreaterThan(0);
    // The original shows it too: drawn, it has red where the copy was painted, mirrored.
    const sm = screenModelAt(s.anim.piece(s.piece.id)!.model!, 0, [1, 0, 0, 400, 0, 1, 0, 300, 0, 0, 1, 0], { cx: 400, cy: 300, f: 1e9, px: 0, py: 0, pz: 0 }, null, { ortho: true });
    const img = rasterizeModel(sm, { x: 0, y: 0, w: 800, h: 600 });
    const red = (x: number, y: number) => {
      const i = ((y - img.y) * img.w + (x - img.x)) * 4;
      return img.data[i] > 150 && img.data[i + 2] < 100;
    };
    expect(red(400 - 80, 300)).toBe(true);
    expect(red(400 + 80, 300)).toBe(true);
  });
});
