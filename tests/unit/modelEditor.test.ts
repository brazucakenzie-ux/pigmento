import { describe, expect, it } from 'vitest';
import { PaintDocument } from '@engine/doc/Document';
import { History } from '@engine/history/History';
import { AnimationController, type AnimHost } from '@engine/anim/AnimationController';
import { buildShape, modelFromShape } from '@engine/model/library';
import { HOME_PLACE, type Model } from '@engine/model/model';
import { ModelEditor } from '@engine/model/editor/ModelEditor';
import { VIEW_ANGLES, fitView, namedView, orbit, pan, projectPoint, viewName, viewRay, zoomAt, type ModelCamera } from '@engine/model/editor/modelCamera';
import type { Vec3 } from '@engine/anim/space';

const W = 800;
const H = 600;
const CLAY = { r: 188, g: 196, b: 214, a: 255 };
const cam = (o: Partial<ModelCamera> = {}): ModelCamera => ({ ...VIEW_ANGLES.front, scale: 2, target: [0, 0, 0], ...o });

describe('the model editor’s camera', () => {
  it('sees Front straight on: x right, y down, the target in the middle, at its scale', () => {
    const c = cam({ target: [10, 0, 0] });
    expect(projectPoint(c, W, H, [10, 0, 0])).toMatchObject({ x: 400, y: 300 });
    expect(projectPoint(c, W, H, [30, 5, 0])).toMatchObject({ x: 440, y: 310 });
    // Straight on, depth doesn't move it.
    expect(projectPoint(c, W, H, [30, 5, 500])).toMatchObject({ x: 440, y: 310 });
    expect(viewName(c)).toBe('front');
  });

  it('sees Side from the right (the back on the right) and Top from above (the front at the bottom)', () => {
    const side = cam(VIEW_ANGLES.side);
    expect(projectPoint(side, W, H, [0, 0, 10])!.x).toBeCloseTo(420, 9);
    // Its right side is nearest.
    expect(projectPoint(side, W, H, [10, 0, 0])!.z).toBeLessThan(projectPoint(side, W, H, [-10, 0, 0])!.z);
    const top = cam(VIEW_ANGLES.top);
    expect(projectPoint(top, W, H, [0, 0, -10])!.y).toBeCloseTo(320, 9);
    // Its top (y up is negative) is nearest.
    expect(projectPoint(top, W, H, [0, -10, 0])!.z).toBeLessThan(projectPoint(top, W, H, [0, 10, 0])!.z);
  });

  it('finds the model point under the pointer, with and without perspective', () => {
    for (const c of [cam({ ...VIEW_ANGLES.perspective, target: [5, -3, 8] }), cam({ ...VIEW_ANGLES.side, target: [5, -3, 8] })]) {
      const P: Vec3 = [40, -25, 12];
      const s = projectPoint(c, W, H, P)!;
      const { origin, dir } = viewRay(c, W, H, s.x, s.y);
      // P is on the line: (P − origin) is along dir.
      const d = [0, 1, 2].map((i) => P[i] - origin[i]);
      const along = d[0] * dir[0] + d[1] * dir[1] + d[2] * dir[2];
      for (let i = 0; i < 3; i++) expect(d[i] - along * dir[i]).toBeCloseTo(0, 6);
    }
  });

  it('turns with perspective (never past straight down), slides with the pointer, and zooms about it', () => {
    const turned = orbit(cam(), 50, 10000);
    expect(turned.ortho).toBe(false);
    expect(turned.pitch).toBeLessThan(Math.PI / 2);
    expect(viewName(turned)).toBeNull();
    // A slide of 20 px right moves what's under the pointer 20 px right.
    const c = cam();
    const P: Vec3 = [12, 7, 0];
    const before = projectPoint(c, W, H, P)!;
    const after = projectPoint(pan(c, 20, -10), W, H, P)!;
    expect([after.x - before.x, after.y - before.y].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([20, -10]);
    // Zooming keeps the point under the pointer where it is.
    const under = projectPoint(c, W, H, P)!;
    const z = zoomAt(c, W, H, 1.7, under.x, under.y);
    expect(z.scale).toBeCloseTo(3.4, 9);
    const still = projectPoint(z, W, H, P)!;
    expect(still.x).toBeCloseTo(under.x, 6);
    expect(still.y).toBeCloseTo(under.y, 6);
  });

  it('fits a box in view, and a named view keeps where it looks', () => {
    const f = fitView(cam(), W, H, { min: [-100, -50, -20], max: [100, 50, 20] });
    expect(f.target).toEqual([0, 0, 0]);
    expect(f.scale * Math.hypot(200, 100, 40)).toBeCloseTo(0.8 * 600, 6);
    const top = namedView(f, 'top');
    expect(top.target).toEqual(f.target);
    expect(top.scale).toBe(f.scale);
    expect(viewName(top)).toBe('top');
  });
});

function setup(model: Model) {
  const doc = new PaintDocument({ width: 800, height: 600 });
  const history = new History();
  const host: AnimHost = { get doc() { return doc; }, history, commitLive: () => undefined, notify: () => undefined, animationChanged: () => undefined };
  const anim = new AnimationController(host);
  anim.namer = (n) => `Model ${n}`;
  const p = anim.addModel(model, doc.layers[0].id, { x: 400, y: 300 })!;
  let changes = 0;
  const editor = new ModelEditor({ anim, doc, editorChanged: () => void changes++ }, p.id, W, H);
  return { doc, anim, history, editor, piece: p, changes: () => changes };
}

/** A box in the middle and a smaller one well to its right. */
function twoBoxes(): Model {
  const m = modelFromShape('box', { width: 100, height: 100, depth: 100 }, CLAY, 'Box');
  return { ...m, parts: [...m.parts, { id: 'right', name: 'Right box', mesh: buildShape('box', { width: 40, height: 40, depth: 40 }), color: CLAY, place: { ...HOME_PLACE, position: [150, 0, 0] }, parent: null }] };
}

describe('the model editor', () => {
  it('starts in perspective with the whole model in view', () => {
    const { editor } = setup(twoBoxes());
    expect(editor.info()).toMatchObject({ view: 'perspective', name: 'Model 1', selected: [] });
    expect(editor.info().parts.map((p) => p.name)).toEqual(['Box', 'Right box']);
    const c = editor.camera;
    for (const P of [[-50, -50, -50], [170, 20, 20]] as Vec3[]) {
      const s = projectPoint(c, W, H, P)!;
      expect(s.x).toBeGreaterThan(0);
      expect(s.x).toBeLessThan(W);
    }
  });

  it('selects the part clicked (Shift adds or takes away), and nothing when clicking empty space', () => {
    const { editor } = setup(twoBoxes());
    editor.setView('front');
    const click = (P: Vec3, shift = false) => {
      const s = projectPoint(editor.camera, W, H, P)!;
      editor.pointerDown(s, 0, 1, { shift, space: false });
      editor.pointerUp(s, 1);
    };
    click([150, 0, 0]);
    expect(editor.selected).toEqual(['right']);
    click([0, 0, 0], true);
    expect(editor.selected).toHaveLength(2);
    click([150, 0, 0], true);
    expect(editor.selected).not.toContain('right');
    click([0, 400, 0]);
    expect(editor.selected).toEqual([]);
    // A drag isn't a click.
    const s = projectPoint(editor.camera, W, H, [150, 0, 0])!;
    editor.pointerDown(s, 0, 1, { shift: false, space: false });
    editor.pointerUp({ x: s.x + 30, y: s.y }, 1);
    expect(editor.selected).toEqual([]);
  });

  it('turns the view with the right button and slides it with the middle one', () => {
    const { editor, changes } = setup(twoBoxes());
    const before = changes();
    const was = { ...editor.camera };
    editor.pointerDown({ x: 100, y: 100 }, 2, 7, { shift: false, space: false });
    expect(editor.busy).toBe(true);
    editor.pointerMove({ x: 160, y: 100 }, 7);
    editor.pointerUp({ x: 160, y: 100 }, 7);
    expect(editor.camera.yaw).not.toBe(was.yaw);
    editor.pointerDown({ x: 100, y: 100 }, 1, 8, { shift: false, space: false });
    editor.pointerMove({ x: 100, y: 140 }, 8);
    expect(editor.camera.target).not.toEqual(was.target);
    expect(editor.cancel()).toBe(true);
    expect(changes()).toBeGreaterThan(before);
  });

  it('follows undo: parts that are gone leave the selection, and it’s done when the model is', () => {
    const { anim, history, editor, piece } = setup(twoBoxes());
    editor.select(['right']);
    const m = anim.piece(piece.id)!.model!;
    expect(anim.setModel(piece.id, { ...m, parts: m.parts.slice(0, 1) })).toBe(true);
    expect(editor.refresh()).toBe(true);
    expect(editor.selected).toEqual([]);
    history.undo();
    expect(editor.refresh()).toBe(true);
    expect(editor.info().parts).toHaveLength(2);
    // Undoing the model itself.
    history.undo();
    expect(editor.refresh()).toBe(false);
  });
});
