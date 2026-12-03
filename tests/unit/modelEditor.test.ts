import { describe, expect, it } from 'vitest';
import { PaintDocument } from '@engine/doc/Document';
import { History } from '@engine/history/History';
import { AnimationController, type AnimHost } from '@engine/anim/AnimationController';
import { buildShape, modelFromShape } from '@engine/model/library';
import { HOME_PLACE, modelBounds, modelTriangles, type Model } from '@engine/model/model';
import { ModelEditor } from '@engine/model/editor/ModelEditor';
import { movePoints } from '@engine/model/meshEdit';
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
  const told: string[] = [];
  const editor = new ModelEditor({ anim, doc, history, editorChanged: () => void changes++, notify: (_k, key) => void told.push(key), primary: CLAY, secondary: CLAY, modelBrush: () => null, paintChanged: () => undefined }, p.id, W, H);
  return { doc, anim, history, editor, piece: p, changes: () => changes, told };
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

/** Straight on from the front, 1 view pixel a model pixel, the model's origin in the middle (400, 300). */
function front(editor: ModelEditor) {
  editor.camera = { ...VIEW_ANGLES.front, scale: 1, target: [0, 0, 0] };
}

function drag(editor: ModelEditor, from: { x: number; y: number }, to: { x: number; y: number }, ctrl = false) {
  editor.pointerDown(from, 0, 3, { shift: false, space: false });
  editor.pointerMove({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, 3, { ctrl });
  editor.pointerMove(to, 3, { ctrl });
  editor.pointerUp(to, 3);
}

describe('editing parts in the model editor', () => {
  it('adds a library part in the middle of the view, on the grid, selected, in one undo step', () => {
    const { editor, history, anim, piece } = setup(twoBoxes());
    editor.camera = { ...editor.camera, target: [33, -9, 52] };
    const steps = history.length;
    expect(editor.addPart('cone', 'Cone', { sides: 6 })).toBe(true);
    expect(history.length).toBe(steps + 1);
    const m = anim.piece(piece.id)!.model!;
    const cone = m.parts[2];
    expect(cone).toMatchObject({ name: 'Cone', shape: { id: 'cone' } });
    expect(cone.place.position).toEqual([40, -0, 60]);
    expect(editor.selected).toEqual([cone.id]);
    history.undo();
    expect(editor.refresh()).toBe(true);
    expect(editor.selected).toEqual([]);
  });

  it('duplicates the selected parts a grid step over, deletes them, but never the last one', () => {
    const { editor, anim, piece, told } = setup(twoBoxes());
    editor.select(['right']);
    expect(editor.duplicate()).toBe(true);
    const m = anim.piece(piece.id)!.model!;
    expect(m.parts).toHaveLength(3);
    expect(m.parts[2].place.position).toEqual([170, 0, 0]);
    expect(editor.selected).toEqual([m.parts[2].id]);
    expect(editor.deleteSelected()).toBe(true);
    expect(anim.piece(piece.id)!.model!.parts).toHaveLength(2);
    editor.select(anim.piece(piece.id)!.model!.parts.map((p) => p.id));
    expect(editor.deleteSelected()).toBe(false);
    expect(told).toEqual(['notice.modelLastPart']);
  });

  it('renames, places by numbers and reshapes, each one step, and the same place again is no step', () => {
    const { editor, history, anim, piece } = setup(twoBoxes());
    const box = anim.piece(piece.id)!.model!.parts[0].id;
    expect(editor.rename(box, 'Hull')).toBe(true);
    const place = { position: [5, 6, 7] as Vec3, rotation: [0, 0.5, 0] as Vec3, scale: [1, 2, 1] as Vec3 };
    expect(editor.setPlace(box, place)).toBe(true);
    const steps = history.length;
    expect(editor.setPlace(box, place)).toBe(false);
    expect(history.length).toBe(steps);
    expect(editor.reshape(box, { width: 300 })).toBe(true);
    const part = anim.piece(piece.id)!.model!.parts[0];
    expect(part).toMatchObject({ name: 'Hull', place, shape: { params: expect.objectContaining({ width: 300 }) } });
    expect(history.length).toBe(steps + 1);
  });

  it('moves a part along an arrow: on the grid, to another part’s side when near it, or freely with Ctrl; one step', () => {
    const { editor, history, anim, piece } = setup(twoBoxes());
    front(editor);
    const box = anim.piece(piece.id)!.model!.parts[0].id;
    editor.select([box]);
    const steps = history.length;
    // The X arrow runs from the middle (400, 300) to the right.
    drag(editor, { x: 470, y: 300 }, { x: 507, y: 300 });
    expect(history.length).toBe(steps + 1);
    expect(anim.piece(piece.id)!.model!.parts[0].place.position[0]).toBe(40);
    history.undo();
    drag(editor, { x: 470, y: 300 }, { x: 507, y: 300 }, true);
    expect(anim.piece(piece.id)!.model!.parts[0].place.position[0]).toBeCloseTo(37, 6);
    history.undo();
    // The right box's left side is at x = 130: the box's right side (50) snaps to it from 3 px away.
    drag(editor, { x: 470, y: 300 }, { x: 547, y: 300 });
    expect(anim.piece(piece.id)!.model!.parts[0].place.position[0]).toBeCloseTo(80, 6);
  });

  it('turns a part round a ring in 15° steps, and stretches it along its own axis', () => {
    const { editor, anim, piece } = setup(twoBoxes());
    front(editor);
    const box = anim.piece(piece.id)!.model!.parts[0].id;
    editor.select([box]);
    editor.setTool('turn');
    // The ring round Z (towards you), a quarter turn clockwise on the view.
    const r = 78 / Math.SQRT2;
    drag(editor, { x: 400 + r, y: 300 - r }, { x: 400 + r + 2, y: 300 + r });
    const turned = anim.piece(piece.id)!.model!.parts[0].place.rotation;
    expect(turned[2]).toBeCloseTo(Math.PI / 2, 9);
    expect(turned[0]).toBeCloseTo(0, 9);
    editor.setTool('scale');
    editor.setPlace(box, { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
    drag(editor, { x: 490, y: 300 }, { x: 580, y: 300 });
    expect(anim.piece(piece.id)!.model!.parts[0].place.scale).toEqual([2, 1, 1]);
  });

  it('puts a part back when the drag is given up (Esc), and a click on the gizmo is no step', () => {
    const { editor, history, anim, piece } = setup(twoBoxes());
    front(editor);
    const box = anim.piece(piece.id)!.model!.parts[0].id;
    editor.select([box]);
    const steps = history.length;
    editor.pointerDown({ x: 470, y: 300 }, 0, 4, { shift: false, space: false });
    editor.pointerMove({ x: 550, y: 300 }, 4);
    expect(editor.shown!.parts[0].place.position[0]).toBe(80);
    expect(editor.cancel()).toBe(true);
    expect(editor.shown!.parts[0].place.position[0]).toBe(0);
    drag(editor, { x: 470, y: 300 }, { x: 471, y: 300 });
    expect(history.length).toBe(steps);
    expect(editor.selected).toEqual([box]);
  });
});

describe('outlines in the model editor', () => {
  const click = (editor: ModelEditor, u: number, v: number, ctrl = false) => {
    editor.pointerDown({ x: 400 + u, y: 300 + v }, 0, 9, { shift: false, space: false, ctrl });
    editor.pointerUp({ x: 400 + u, y: 300 + v }, 9);
  };

  it('extrudes an outline clicked out on the grid of a straight-on view, in one step', () => {
    const { editor, history, anim, piece } = setup(twoBoxes());
    // From perspective, it goes to Front first.
    editor.startProfile('extrude', 'Wing');
    expect(editor.info().view).toBe('front');
    front(editor);
    for (const [u, v] of [[-38, -21], [62, -19], [61, 40], [-40, 39]]) click(editor, u, v);
    expect(editor.info().draft).toMatchObject({ kind: 'extrude', points: 4, ready: true });
    // Its part shows in the view before it's made.
    expect(editor.shown!.parts).toHaveLength(3);
    const steps = history.length;
    // Clicking the first point again closes it and makes the part.
    click(editor, -40, -20);
    expect(history.length).toBe(steps + 1);
    const m = anim.piece(piece.id)!.model!;
    const wing = m.parts[2];
    expect(wing).toMatchObject({ name: 'Wing', profile: { kind: 'extrude', plane: 'xy', depth: 20 } });
    // On the grid: −40 … 60 across, −20 … 40 down, its origin in the middle.
    expect(wing.place.position).toEqual([10, 10, 0]);
    expect(wing.profile!.outline).toEqual([[-50, -30], [50, -30], [50, 30], [-50, 30]]);
    expect(editor.selected).toEqual([wing.id]);
    expect(editor.info().draft).toBeNull();
    // Its thickness changed afterwards, in one step.
    expect(editor.reprofile(wing.id, { depth: 50 })).toBe(true);
    expect(anim.piece(piece.id)!.model!.parts[2].profile).toMatchObject({ depth: 50 });
    expect(history.length).toBe(steps + 2);
  });

  it('spins a half-outline round the upright axis through the model’s origin', () => {
    const { editor, anim, piece } = setup(twoBoxes());
    front(editor);
    editor.startProfile('spin', 'Nose');
    editor.setSpin({ sides: 6 });
    for (const [u, v] of [[0, -60], [40, 0], [0, 60]]) click(editor, u, v);
    expect(editor.finishProfile()).toBe(true);
    const nose = anim.piece(piece.id)!.model!.parts[2];
    expect(nose.profile).toMatchObject({ kind: 'spin', sides: 6, axis: 'vertical' });
    expect(nose.place.position).toEqual([0, 0, 0]);
  });

  it('takes a shape’s outline from the picture, and says why when an outline can’t make a part', () => {
    const { editor, anim, piece, told } = setup(twoBoxes());
    front(editor);
    editor.camera = { ...editor.camera, target: [100, 0, 0] };
    editor.startProfile('extrude', 'Plate');
    editor.useOutline([[500, 500], [580, 500], [580, 540], [500, 540]], 'layer/shape/0');
    expect(editor.info().draft).toMatchObject({ source: 'layer/shape/0', ready: true });
    expect(editor.finishProfile()).toBe(true);
    // Its middle in the middle of the view.
    expect(anim.piece(piece.id)!.model!.parts[2].place.position).toEqual([100, 0, 0]);
    // Two points can't be extruded; Backspace takes one back; Esc gives up.
    editor.startProfile('extrude', 'Bad');
    click(editor, 0, 0);
    click(editor, 40, 0);
    click(editor, 80, 0);
    expect(editor.removeLastPoint()).toBe(true);
    expect(editor.info().draft!.points).toBe(2);
    expect(editor.finishProfile()).toBe(false);
    expect(told).toEqual(['notice.modelOutline']);
    expect(editor.cancel()).toBe(true);
    expect(editor.info().draft).toBeNull();
  });
});

describe('mirror, colours and ink in the model editor', () => {
  it('mirrors a part across the model’s middle, live: counted, measured, drawn and picked as that part', () => {
    const { editor, anim, piece, history } = setup(twoBoxes());
    front(editor);
    editor.select(['right']);
    const steps = history.length;
    expect(editor.setMirror(true)).toBe(true);
    expect(history.length).toBe(steps + 1);
    const m = anim.piece(piece.id)!.model!;
    expect(m.parts[1].mirror).toBe(true);
    expect(editor.info()).toMatchObject({ mirrored: true, part: { mirror: true } });
    // 12 triangles a box: the right one twice.
    expect(modelTriangles(m)).toBe(36);
    expect(modelBounds(m)).toEqual({ min: [-170, -50, -50], max: [170, 50, 50] });
    // Clicking the mirrored copy (on the left) selects the part.
    editor.select([]);
    editor.pointerDown({ x: 400 - 150, y: 300 }, 0, 2, { shift: false, space: false });
    editor.pointerUp({ x: 400 - 150, y: 300 }, 2);
    expect(editor.selected).toEqual(['right']);
    // Moving it moves its copy the other way.
    editor.setPlace('right', { ...HOME_PLACE, position: [200, 0, 0] });
    expect(modelBounds(anim.piece(piece.id)!.model!)!.min[0]).toBe(-220);
    expect(editor.setMirror(false)).toBe(true);
    expect(modelTriangles(anim.piece(piece.id)!.model!)).toBe(24);
  });

  it('colours the selected parts, and turns the model’s ink on with its width and colour, each one step', () => {
    const { editor, anim, piece, history } = setup(twoBoxes());
    editor.select(anim.piece(piece.id)!.model!.parts.map((p) => p.id));
    const steps = history.length;
    expect(editor.setColor({ r: 10, g: 120, b: 200, a: 128 })).toBe(true);
    expect(anim.piece(piece.id)!.model!.parts.map((p) => p.color)).toEqual([{ r: 10, g: 120, b: 200, a: 255 }, { r: 10, g: 120, b: 200, a: 255 }]);
    expect(editor.setColor({ r: 10, g: 120, b: 200, a: 255 })).toBe(false);
    expect(editor.setLook({ outline: true, outlineWidth: 4 })).toBe(true);
    expect(editor.setLook({ outlineWidth: 400 })).toBe(true);
    expect(anim.piece(piece.id)!.model!.look).toMatchObject({ outline: true, outlineWidth: 50 });
    expect(history.length).toBe(steps + 3);
    history.undo();
    expect(anim.piece(piece.id)!.model!.look.outlineWidth).toBe(4);
  });
});

describe('selecting points, edges and faces', () => {
  const click = (editor: ModelEditor, x: number, y: number, mods: { shift?: boolean; alt?: boolean } = {}) => {
    editor.pointerDown({ x, y }, 0, 11, { shift: !!mods.shift, space: false, alt: !!mods.alt });
    editor.pointerUp({ x, y }, 11);
  };
  const box = (editor: ModelEditor, x0: number, y0: number, x1: number, y1: number, shift = false) => {
    editor.pointerDown({ x: x0, y: y0 }, 0, 12, { shift, space: false });
    editor.pointerMove({ x: x1, y: y1 }, 12);
    editor.pointerUp({ x: x1, y: y1 }, 12);
  };

  it('edits one part’s polygons (Tab), and says so when no one part is selected', () => {
    const { editor, told } = setup(twoBoxes());
    expect(editor.editPolygons()).toBe(false);
    expect(told).toEqual(['notice.modelPickPart']);
    editor.select(['right']);
    expect(editor.editPolygons()).toBe(true);
    expect(editor.info().polygons).toMatchObject({ partId: 'right', mode: 'faces', count: 0 });
    // Selecting another part goes back to parts; so does Esc.
    editor.select([]);
    expect(editor.info().polygons).toBeNull();
    editor.select(['right']);
    editor.editPolygons();
    expect(editor.cancel()).toBe(true);
    expect(editor.info().polygons).toBeNull();
  });

  it('picks the face in front, and box-selects only what shows (or everything in X-ray)', () => {
    const { editor, anim, piece } = setup(twoBoxes());
    front(editor);
    const id = anim.piece(piece.id)!.model!.parts[0].id;
    editor.select([id]);
    editor.editPolygons();
    const mesh = anim.piece(piece.id)!.model!.parts[0].mesh;
    const facing = mesh.faces.findIndex((f) => f.v.every((v) => mesh.points[v][2] === -50));
    click(editor, 400, 300);
    expect(editor.poly!.ids).toEqual([facing]);
    click(editor, 700, 100);
    expect(editor.poly!.ids).toEqual([]);
    box(editor, 300, 200, 500, 400);
    expect(editor.poly!.ids).toEqual([facing]);
    editor.setElementMode('points');
    expect(editor.poly!.ids).toHaveLength(4);
    box(editor, 300, 200, 500, 400);
    expect(editor.poly!.ids).toHaveLength(4);
    editor.poly!.setXray(true);
    box(editor, 300, 200, 500, 400);
    expect(editor.poly!.ids).toHaveLength(8);
    // Shift adds to the selection, or takes out what's in it already.
    editor.poly!.setXray(false);
    click(editor, 450, 350);
    expect(editor.poly!.ids).toHaveLength(1);
    click(editor, 350, 250, { shift: true });
    expect(editor.poly!.ids).toHaveLength(2);
    click(editor, 350, 250, { shift: true });
    expect(editor.poly!.ids).toHaveLength(1);
    editor.poly!.selectAll();
    expect(editor.poly!.ids).toHaveLength(8);
  });

  it('picks a ring of faces with Alt, and both halves with Mirror edits', () => {
    const m = modelFromShape('cylinder', { width: 100, height: 100, depth: 100, sides: 8 }, CLAY, 'Can');
    const { editor, piece, anim } = setup(m);
    front(editor);
    editor.select([m.parts[0].id]);
    editor.editPolygons();
    // Alt+click beside an upright edge on the front: the ring of sides round the can.
    const mesh = anim.piece(piece.id)!.model!.parts[0].mesh;
    const sides = mesh.faces.filter((f) => f.v.length === 4).length;
    const s = editor.poly!;
    const near = s.part()!.mesh.points.map((p) => ({ p, at: projectPoint(editor.camera, W, H, p)! })).filter(({ p }) => p[2] < 0 && p[1] > 0).sort((a, b) => a.at.x - b.at.x)[1];
    click(editor, near.at.x, 300, { alt: true });
    expect(editor.poly!.ids).toHaveLength(sides);
    // Mirror edits: a face on the right brings its twin on the left.
    s.setMirror(true);
    const right = mesh.faces.findIndex((f) => f.v.length === 4 && f.v.every((v) => mesh.points[v][0] > 1));
    s.select([right]);
    expect(s.ids).toHaveLength(2);
    expect(s.ids.map((f) => Math.sign(mesh.faces[f].v.reduce((t, v) => t + mesh.points[v][0], 0))).sort()).toEqual([-1, 1]);
  });
});

describe('moving points, edges and faces', () => {
  const pointsOf = (editor: ModelEditor) => editor.shown!.parts[0].mesh.points;

  it('moves the selected face with the gizmo, making the part a plain mesh, in one step', () => {
    const m = modelFromShape('box', { width: 100, height: 100, depth: 100 }, CLAY, 'Box');
    const { editor, history, anim, piece } = setup(m);
    front(editor);
    editor.select([m.parts[0].id]);
    editor.editPolygons();
    editor.poly!.setXray(true);
    const mesh = m.parts[0].mesh;
    const right = mesh.faces.findIndex((f) => f.v.every((v) => mesh.points[v][0] === 50));
    editor.poly!.select([right]);
    // The gizmo on the face's middle (450, 300): its X arrow to the right.
    const steps = history.length;
    editor.pointerDown({ x: 520, y: 300 }, 0, 21, { shift: false, space: false });
    editor.pointerMove({ x: 563, y: 300 }, 21);
    editor.pointerUp({ x: 563, y: 300 }, 21);
    expect(history.length).toBe(steps + 1);
    const part = anim.piece(piece.id)!.model!.parts[0];
    expect(part.shape).toBeNull();
    // Snapped to the grid: the face's middle from x = 50 to 100.
    const xs = mesh.faces[right].v.map((v) => part.mesh.points[v][0]);
    expect(xs).toEqual([100, 100, 100, 100]);
    expect(editor.info().polygons!.count).toBe(1);
    history.undo();
    expect(anim.piece(piece.id)!.model!.parts[0].shape).not.toBeNull();
  });

  it('keeps both halves mirrored with Mirror edits, the middle on the middle', () => {
    const m = modelFromShape('box', { width: 100, height: 100, depth: 100 }, CLAY, 'Box');
    const { editor } = setup(m);
    editor.select([m.parts[0].id]);
    editor.editPolygons();
    editor.setElementMode('points');
    editor.poly!.setMirror(true);
    // A corner on the right: its twin on the left comes too.
    const corner = m.parts[0].mesh.points.findIndex((p) => p[0] === 50 && p[1] === -50 && p[2] === -50);
    editor.poly!.select([corner]);
    expect(editor.poly!.ids).toHaveLength(2);
    // Moved out to the right by the numbers: the twin goes out to the left.
    expect(editor.movePointsTo(0, 30)).toBe(true);
    const pts = pointsOf(editor);
    const twin = pts.findIndex((p) => p[0] === -80);
    expect(pts[corner]).toEqual([80, -50, -50]);
    expect(pts[twin]).toEqual([-80, -50, -50]);
    // Points on the middle stay on it.
    expect(movePoints({ points: [[0, 5, 0], [10, 5, 0], [-10, 5, 0]], faces: [] }, [0, 1, 2], [1, 0, 0, 7, 0, 1, 0, 2, 0, 0, 1, 0], true).points).toEqual([[0, 7, 0], [17, 7, 0], [-17, 7, 0]]);
  });

  it('nudges the selection across the view with the arrows, parts too', () => {
    const m = modelFromShape('box', { width: 100, height: 100, depth: 100 }, CLAY, 'Box');
    const { editor, anim, piece } = setup(m);
    front(editor);
    editor.select([m.parts[0].id]);
    expect(editor.nudge(1, 0, 20)).toBe(true);
    expect(anim.piece(piece.id)!.model!.parts[0].place.position).toEqual([20, 0, 0]);
    editor.editPolygons();
    editor.setElementMode('points');
    editor.poly!.select([0]);
    const before = pointsOf(editor)[0];
    expect(editor.nudge(0, -1, 5)).toBe(true);
    expect(pointsOf(editor)[0]).toEqual([before[0], before[1] - 5, before[2]]);
  });
});

describe('operations on points, edges and faces', () => {
  it('extrudes at once, then takes another distance in place of its own step', () => {
    const m = modelFromShape('box', { width: 100, height: 100, depth: 100 }, CLAY, 'Box');
    const { editor, history, anim, piece, told } = setup(m);
    editor.select([m.parts[0].id]);
    editor.editPolygons();
    const mesh = m.parts[0].mesh;
    const topFace = mesh.faces.findIndex((f) => f.v.every((v) => mesh.points[v][1] === -50));
    editor.poly!.select([topFace]);
    const steps = history.length;
    expect(editor.operate('extrude')).toBe(true);
    expect(history.length).toBe(steps + 1);
    const minY = () => Math.min(...anim.piece(piece.id)!.model!.parts[0].mesh.points.map((p) => p[1]));
    expect(minY()).toBe(-70);
    expect(editor.info().polygons!.op).toMatchObject({ kind: 'extrude', params: { distance: 20 } });
    // Another distance: the same one step, done again.
    expect(editor.adjustOp({ distance: 45 })).toBe(true);
    expect(history.length).toBe(steps + 1);
    expect(minY()).toBe(-95);
    expect(editor.poly!.ids).toHaveLength(1);
    // Something else done since: its amount can't change any more.
    editor.nudge(1, 0, 5);
    expect(editor.info().polygons!.op).toBeNull();
    expect(editor.adjustOp({ distance: 10 })).toBe(false);
    // An operation with nothing to work on says so.
    editor.poly!.select([]);
    expect(editor.operate('inset')).toBe(false);
    expect(told.at(-1)).toBe('notice.modelOp.faces');
    // Undo takes the whole operation back.
    history.undo();
    history.undo();
    expect(minY()).toBe(-50);
  });

  it('works on both halves with Mirror edits', () => {
    const m = modelFromShape('box', { width: 100, height: 100, depth: 100 }, CLAY, 'Box');
    const { editor, anim, piece } = setup(m);
    editor.select([m.parts[0].id]);
    editor.editPolygons();
    editor.poly!.setMirror(true);
    const mesh = m.parts[0].mesh;
    const right = mesh.faces.findIndex((f) => f.v.every((v) => mesh.points[v][0] === 50));
    editor.poly!.select([right]);
    expect(editor.operate('extrude')).toBe(true);
    const xs = anim.piece(piece.id)!.model!.parts[0].mesh.points.map((p) => p[0]);
    expect(Math.max(...xs)).toBe(70);
    expect(Math.min(...xs)).toBe(-70);
  });
});

describe('faces’ colours in the model editor', () => {
  it('colours the selected faces (both halves with Mirror edits) and selects faces of the same colour', () => {
    const m = modelFromShape('box', { width: 100, height: 100, depth: 100 }, CLAY, 'Box');
    const { editor, anim, piece, history } = setup(m);
    editor.select([m.parts[0].id]);
    editor.editPolygons();
    editor.poly!.setMirror(true);
    const mesh = m.parts[0].mesh;
    const right = mesh.faces.findIndex((f) => f.v.every((v) => mesh.points[v][0] === 50));
    editor.poly!.select([right]);
    const steps = history.length;
    expect(editor.colorFaces({ r: 10, g: 20, b: 30, a: 9 })).toBe(true);
    expect(history.length).toBe(steps + 1);
    const faces = anim.piece(piece.id)!.model!.parts[0].mesh.faces;
    expect(faces.filter((f) => f.color?.r === 10)).toHaveLength(2);
    expect(editor.info().polygons!.faceColor).toEqual({ r: 10, g: 20, b: 30, a: 255 });
    editor.poly!.setMirror(false);
    editor.poly!.select([right]);
    expect(editor.selectSameColor()).toBe(true);
    expect(editor.poly!.ids).toHaveLength(2);
  });
});

describe('picking a colour', () => {
  it('makes one undo step however many colours it goes through', () => {
    const { editor, history, anim, piece } = setup(twoBoxes());
    editor.select(['right']);
    const steps = history.length;
    editor.startLiveChange();
    for (const r of [10, 40, 90]) editor.setColor({ r, g: 0, b: 0, a: 255 });
    editor.endLiveChange();
    expect(history.length).toBe(steps + 1);
    expect(anim.piece(piece.id)!.model!.parts[1].color.r).toBe(90);
    editor.setColor({ r: 5, g: 5, b: 5, a: 255 });
    expect(history.length).toBe(steps + 2);
    history.undo();
    history.undo();
    expect(anim.piece(piece.id)!.model!.parts[1].color).toEqual(CLAY);
  });
});
