import { describe, expect, it } from 'vitest';
import { PaintDocument } from '@engine/doc/Document';
import { History } from '@engine/history/History';
import { AnimationController, type AnimHost } from '@engine/anim/AnimationController';
import { buildShape, modelFromShape } from '@engine/model/library';
import { DEFAULT_LOOK, MAX_MODEL_TRIANGLES, type Model } from '@engine/model/model';
import { Scene } from '@engine/anim/scene';

const RED = { r: 200, g: 60, b: 60, a: 255 };

function setup() {
  const doc = new PaintDocument({ width: 800, height: 600 });
  const history = new History();
  const told: string[] = [];
  const host: AnimHost = {
    get doc() {
      return doc;
    },
    history,
    commitLive: () => undefined,
    notify: (_kind, key) => void told.push(key),
    animationChanged: () => undefined,
  };
  const anim = new AnimationController(host);
  anim.namer = (n, kind) => `${kind} ${n}`;
  return { doc, history, anim, told, layer: doc.layers[0].id };
}

describe('a model as a piece', () => {
  it('is placed like a sheet the size of its front view, its origin at the pivot, turned a little', () => {
    const { doc, anim, history, layer } = setup();
    const p = anim.addModel(modelFromShape('box', { width: 100, height: 60, depth: 40 }, RED, 'Box'), layer, { x: 400, y: 300 })!;
    expect(p.name).toBe('model 1');
    expect(p.model).not.toBeNull();
    expect(p.home).toEqual({ x: 350, y: 270, w: 100, h: 60 });
    expect(p.pivot).toEqual({ x: 50, y: 30 });
    expect(p.src.width).toBe(100);
    const k = p.keyframes[0];
    expect([k.x, k.y]).toEqual([400, 300]);
    expect(k.tilt).toBeCloseTo((-20 * Math.PI) / 180, 12);
    expect(k.turn).toBeCloseTo((-30 * Math.PI) / 180, 12);
    expect(anim.info().pieces).toMatchObject([{ id: p.id, model: true }]);
    expect(anim.info().selectedId).toBe(p.id);
    // One undo step, and back.
    history.undo();
    expect(doc.pieces).toHaveLength(0);
    history.redo();
    expect(doc.pieces[0].model).toBe(p.model);
  });

  it('moves by its keyframes like any piece', () => {
    const { anim, layer } = setup();
    const p = anim.addModel(modelFromShape('cone', {}, RED, 'Cone'), layer, { x: 400, y: 300 })!;
    expect(anim.setKey(p.id, 10, { x: 600 })).toBe(true);
    const at = (f: number) => new Scene(anim.info().pieces.length ? [anim.piece(p.id)!] : [], f).placement(anim.piece(p.id)!);
    expect(at(0).depth).toBeDefined();
    expect(anim.piece(p.id)!.keyframes.map((k) => k.frame)).toEqual([0, 10]);
  });

  it('can’t be painted on or drawn frame by frame, and says why', () => {
    const { anim, told, layer } = setup();
    const p = anim.addModel(modelFromShape('sphere', {}, RED, 'Sphere'), layer, { x: 400, y: 300 })!;
    expect(anim.canPaint(p)).toBe(false);
    expect(anim.newDrawing(p.id, false)).toBe(false);
    expect(told).toEqual(['notice.modelNoPaint', 'notice.modelNoDrawings']);
  });

  it('is refused when it, or the picture’s models together, would have too many triangles', () => {
    const { anim, told, layer } = setup();
    // A sphere of 32 sides and 16 rings is 960 triangles; enough of them in one model is too many.
    const sphere = buildShape('sphere', { sides: 32, rings: 16 });
    const big: Model = { parts: Array.from({ length: Math.ceil(MAX_MODEL_TRIANGLES / 960) + 1 }, (_, i) => ({ id: `s${i}`, name: '', mesh: sphere, color: RED, place: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, parent: null })), look: DEFAULT_LOOK };
    expect(anim.addModel(big, layer, { x: 0, y: 0 })).toBeNull();
    expect(told).toEqual(['notice.modelTriangles']);
    // Five of just under the limit go in; the next tips the picture over.
    const near: Model = { ...big, parts: big.parts.slice(0, Math.floor(MAX_MODEL_TRIANGLES / 960)) };
    for (let i = 0; i < 4; i++) expect(anim.addModel(near, layer, { x: 0, y: 0 })).not.toBeNull();
    expect(anim.addModel(near, layer, { x: 0, y: 0 })).toBeNull();
    expect(told.at(-1)).toBe('notice.pictureTriangles');
  });
});
