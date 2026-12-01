import type { I18nKey } from '../../i18n';
import type { Vec3 } from '../anim/space';
import type { RGBA } from '../core/color';
import { face, faceCentre, faceNormal, flipFace, type Face, type Mesh } from './mesh';
import { DEFAULT_LOOK, newPartId, type Model } from './model';

/**
 * The 3D shape library: the parts a model starts from. Each is centred on its own origin (its
 * pivot), sized in picture pixels; round ones stand upright (their axis down y, the top at -y),
 * with as many sides as asked for, for the low-poly look. Every face comes out facing outward.
 */

export type ModelShapeId = 'box' | 'wedge' | 'pyramid' | 'prism' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'plane';

export interface ModelShapeParam {
  key: string;
  labelKey: I18nKey;
  min: number;
  max: number;
  default: number;
  /** Pixels, or a count (sides, rings). */
  unit: 'px' | '';
}

export interface ModelShapeDef {
  id: ModelShapeId;
  labelKey: I18nKey;
  params: readonly ModelShapeParam[];
  build(p: Readonly<Record<string, number>>): Mesh;
}

const size = (key: 'width' | 'height' | 'depth', d: number): ModelShapeParam => ({ key, labelKey: `model.param.${key}`, min: 1, max: 4096, default: d, unit: 'px' });
const count = (key: 'sides' | 'rings' | 'tubeSides', min: number, max: number, d: number): ModelShapeParam => ({ key, labelKey: `model.param.${key}`, min, max, default: d, unit: '' });

/** Turn every face to face away from `inside(face's middle)` (the shape's middle when that gives null, or with no inside). */
function outward(m: Mesh, inside?: (c: Vec3) => Vec3 | null): Mesh {
  const mid: Vec3 = [0, 0, 0];
  for (const p of m.points) for (let k = 0; k < 3; k++) mid[k] += p[k] / m.points.length;
  const faces = m.faces.map((f) => {
    const c = faceCentre(m.points, f);
    const n = faceNormal(m.points, f);
    const ref = inside?.(c) ?? mid;
    const d = n[0] * (c[0] - ref[0]) + n[1] * (c[1] - ref[1]) + n[2] * (c[2] - ref[2]);
    return d < 0 ? flipFace(f) : f;
  });
  return { points: m.points, faces };
}

/** A ring of n points round the upright axis at height y (x across, z back). */
function ring(n: number, rx: number, rz: number, y: number, turn = 0): Vec3[] {
  return Array.from({ length: n }, (_, i) => {
    const a = turn + (2 * Math.PI * i) / n;
    return [rx * Math.cos(a), y, rz * Math.sin(a)];
  });
}

const range = (n: number) => [...Array(n).keys()];

function box(w: number, h: number, d: number): Mesh {
  const [x, y, z] = [w / 2, h / 2, d / 2];
  const points: Vec3[] = [
    [-x, -y, -z],
    [x, -y, -z],
    [x, y, -z],
    [-x, y, -z],
    [-x, -y, z],
    [x, -y, z],
    [x, y, z],
    [-x, y, z],
  ];
  return outward({ points, faces: [face(0, 1, 2, 3), face(4, 5, 6, 7), face(0, 1, 5, 4), face(3, 2, 6, 7), face(0, 3, 7, 4), face(1, 2, 6, 5)] });
}

/** A ramp: full height at the back, sloping down to the front edge. */
function wedge(w: number, h: number, d: number): Mesh {
  const [x, y, z] = [w / 2, h / 2, d / 2];
  const points: Vec3[] = [
    [-x, y, -z], // front bottom
    [x, y, -z],
    [x, y, z], // back bottom
    [-x, y, z],
    [-x, -y, z], // back top
    [x, -y, z],
  ];
  return outward({ points, faces: [face(0, 1, 2, 3), face(3, 2, 5, 4), face(0, 1, 5, 4), face(0, 3, 4), face(1, 2, 5)] });
}

/** A many-sided base and a point at the top. */
function pyramid(n: number, w: number, h: number, d: number): Mesh {
  const base = ring(n, w / 2, d / 2, h / 2, -Math.PI / 2 - Math.PI / n);
  const points: Vec3[] = [...base, [0, -h / 2, 0]];
  const top = n;
  return outward({ points, faces: [face(...range(n)), ...range(n).map((i) => face(i, (i + 1) % n, top))] });
}

/** Rings stacked up the axis (radius scale per ring), capped at the ends. */
function lathe(n: number, w: number, h: number, d: number, rings: readonly { y: number; r: number }[]): Mesh {
  const points: Vec3[] = [];
  const faces: Face[] = [];
  const start: number[] = [];
  for (const rg of rings) {
    start.push(points.length);
    if (rg.r <= 0) points.push([0, rg.y, 0]);
    else points.push(...ring(n, (w / 2) * rg.r, (d / 2) * rg.r, rg.y));
  }
  const at = (k: number, i: number) => (rings[k].r <= 0 ? start[k] : start[k] + (i % n));
  for (let k = 0; k + 1 < rings.length; k++) {
    for (let i = 0; i < n; i++) {
      const v = [at(k, i), at(k, i + 1), at(k + 1, i + 1), at(k + 1, i)];
      const unique = v.filter((x, j) => v.indexOf(x) === j);
      if (unique.length >= 3) faces.push(face(...unique));
    }
  }
  if (rings[0].r > 0) faces.push(face(...range(n).map((i) => at(0, i))));
  const last = rings.length - 1;
  if (rings[last].r > 0) faces.push(face(...range(n).map((i) => at(last, i))));
  // Sides face away from the axis; the caps (on it) away from the middle.
  return outward({ points, faces }, (c) => (Math.hypot(c[0], c[2]) < 1e-6 ? null : [0, c[1], 0]));
}

/** An upright column: its top `top` times as wide as its base (1 a cylinder or prism, 0 a cone). */
function column(n: number, w: number, h: number, d: number, top: number): Mesh {
  return lathe(n, w, h, d, [
    { y: -h / 2, r: top },
    { y: h / 2, r: 1 },
  ]);
}

function sphere(n: number, rings: number, w: number, h: number, d: number): Mesh {
  const rs = range(rings + 1).map((k) => {
    const a = Math.PI * (k / rings);
    // The poles are points (sin π is a hair above 0 in floating point).
    return { y: -(h / 2) * Math.cos(a), r: k === 0 || k === rings ? 0 : Math.sin(a) };
  });
  return outward(lathe(n, w, h, d, rs));
}

function torus(n: number, tubeSides: number, w: number, h: number, d: number): Mesh {
  // The tube's radius across is h / 2; the ring runs through its middle.
  const tube = h / 2;
  const rx = Math.max(tube, w / 2 - tube);
  const rz = Math.max(tube, d / 2 - tube);
  const points: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    const [cx, cz] = [Math.cos(a), Math.sin(a)];
    for (let j = 0; j < tubeSides; j++) {
      const b = (2 * Math.PI * j) / tubeSides;
      const out = tube * Math.cos(b);
      points.push([(rx + out) * cx, tube * Math.sin(b), (rz + out) * cz]);
    }
  }
  const at = (i: number, j: number) => (i % n) * tubeSides + (j % tubeSides);
  const faces = range(n).flatMap((i) => range(tubeSides).map((j) => face(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1))));
  // Outward from the ring's middle line, nearest to each face.
  return outward({ points, faces }, (c) => {
    const a = Math.atan2(c[2] / rz, c[0] / rx);
    return [rx * Math.cos(a), 0, rz * Math.sin(a)];
  });
}

/** A flat rectangle lying on the ground (facing up). */
function plane(w: number, d: number): Mesh {
  const [x, z] = [w / 2, d / 2];
  const points: Vec3[] = [
    [-x, 0, -z],
    [x, 0, -z],
    [x, 0, z],
    [-x, 0, z],
  ];
  // Wound to face up (-y).
  const f = face(0, 1, 2, 3);
  return { points, faces: [faceNormal(points, f)[1] < 0 ? f : flipFace(f)] };
}

/** A mesh scaled and moved to fill a w × h × d box about its origin exactly (a flat side stays flat). */
function fit(m: Mesh, w: number, h: number, d: number): Mesh {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of m.points) for (let k = 0; k < 3; k++) [lo[k], hi[k]] = [Math.min(lo[k], p[k]), Math.max(hi[k], p[k])];
  const want = [w, h, d];
  const s = [0, 1, 2].map((k) => (hi[k] - lo[k] > 1e-9 ? want[k] / (hi[k] - lo[k]) : 1));
  const c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
  return { points: m.points.map((p) => [0, 1, 2].map((k) => (p[k] - c[k]) * s[k]) as Vec3), faces: m.faces };
}

const W = size('width', 200);
const H = size('height', 200);
const D = size('depth', 200);

export const MODEL_SHAPES: readonly ModelShapeDef[] = [
  { id: 'box', labelKey: 'model.shape.box', params: [W, H, D], build: (p) => box(p.width, p.height, p.depth) },
  { id: 'wedge', labelKey: 'model.shape.wedge', params: [W, H, D], build: (p) => wedge(p.width, p.height, p.depth) },
  { id: 'pyramid', labelKey: 'model.shape.pyramid', params: [W, H, D, count('sides', 3, 12, 4)], build: (p) => fit(pyramid(p.sides, p.width, p.height, p.depth), p.width, p.height, p.depth) },
  { id: 'prism', labelKey: 'model.shape.prism', params: [W, H, D, count('sides', 3, 12, 6)], build: (p) => fit(column(p.sides, p.width, p.height, p.depth, 1), p.width, p.height, p.depth) },
  { id: 'cylinder', labelKey: 'model.shape.cylinder', params: [W, H, D, count('sides', 3, 32, 12)], build: (p) => fit(column(p.sides, p.width, p.height, p.depth, 1), p.width, p.height, p.depth) },
  { id: 'cone', labelKey: 'model.shape.cone', params: [W, H, D, count('sides', 3, 32, 12)], build: (p) => fit(column(p.sides, p.width, p.height, p.depth, 0), p.width, p.height, p.depth) },
  { id: 'sphere', labelKey: 'model.shape.sphere', params: [W, H, D, count('sides', 3, 32, 12), count('rings', 2, 16, 6)], build: (p) => fit(sphere(p.sides, p.rings, p.width, p.height, p.depth), p.width, p.height, p.depth) },
  { id: 'torus', labelKey: 'model.shape.torus', params: [size('width', 240), size('height', 60), size('depth', 240), count('sides', 3, 32, 16), count('tubeSides', 3, 16, 8)], build: (p) => fit(torus(p.sides, p.tubeSides, p.width, p.height, p.depth), p.width, p.height, p.depth) },
  { id: 'plane', labelKey: 'model.shape.plane', params: [W, D], build: (p) => plane(p.width, p.depth) },
];

export function modelShape(id: string): ModelShapeDef | undefined {
  return MODEL_SHAPES.find((s) => s.id === id);
}

/** A shape's settings: its defaults, with what's given kept in range (counts whole). */
export function shapeParams(def: ModelShapeDef, given: Readonly<Record<string, number>> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of def.params) {
    const v = given[p.key];
    const raw = typeof v === 'number' && Number.isFinite(v) ? v : p.default;
    const clamped = Math.min(p.max, Math.max(p.min, raw));
    out[p.key] = p.unit === '' ? Math.round(clamped) : clamped;
  }
  return out;
}

/** A model of one part: a library shape with its settings, in a colour. */
export function modelFromShape(id: ModelShapeId, given: Readonly<Record<string, number>>, color: RGBA, name: string): Model {
  const place = { position: [0, 0, 0] as Vec3, rotation: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3 };
  const def = modelShape(id);
  if (!def) throw new Error(`No 3D shape ${id}`);
  const params = shapeParams(def, given);
  return { parts: [{ id: newPartId(), name, mesh: def.build(params), color: { ...color }, place, parent: null, shape: { id, params } }], look: { ...DEFAULT_LOOK } };
}

/** A shape from the library, built with its settings (kept in range). */
export function buildShape(id: ModelShapeId, given: Readonly<Record<string, number>> = {}): Mesh {
  const def = modelShape(id);
  if (!def) throw new Error(`No 3D shape ${id}`);
  return def.build(shapeParams(def, given));
}
