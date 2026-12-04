import { z } from 'zod';
import type { ToolDef } from './types';

/**
 * 3D models (Stop 9E): making a model piece, and editing one (its parts, their places and colours,
 * their faces, and painting on them), each call one undo step. Seeing a model from any side is
 * get_picture_image's `model`; importing one is open_file, exporting one export_image.
 */

const SHAPES = ['box', 'wedge', 'pyramid', 'prism', 'cylinder', 'cone', 'sphere', 'torus', 'plane'] as const;
const SHAPE = z
  .enum(SHAPES)
  .describe('A shape from the library: box, wedge, pyramid, prism, cylinder or cone (upright, along y), sphere, torus (lying flat) or plane (flat, facing up).');
const PARAMS = z
  .record(z.string(), z.number())
  .optional()
  .describe('Its sizes in pixels (width across x, height along y, depth along z) and, for some shapes, sides (3–32), rings (sphere, 2–16) or tubeSides (torus, 3–16). Others keep their defaults.');
const COLOR = z.string().regex(/^#?[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/).describe('A colour, as #rrggbb.');
const VEC = z.tuple([z.number(), z.number(), z.number()]);
const VIEW = z.enum(['front', 'back', 'left', 'right', 'top', 'bottom', 'perspective']);
const FACES = z
  .union([z.literal('all'), z.enum(['front', 'back', 'left', 'right', 'top', 'bottom']), z.array(z.number().int().min(0))])
  .describe('Which faces: all, those facing a way in the model (front faces the viewer, top faces up, right is +x), or face numbers.');

const CHANGE = z.object({
  do: z
    .enum(['add_part', 'add_profile', 'set_part', 'delete_part', 'faces', 'paint', 'fill', 'look'])
    .describe(
      'add_part: a library shape as a new part. add_profile: an outline extruded or spun into a part. set_part: change a part. delete_part. faces: an operation on some faces of a part. paint: a brush stroke on the model, as seen from a side. fill: paint whole faces in one colour. look: the model’s ink outline.',
    ),
  part: z.string().optional().describe('The part (an id or name from the last answer, or get_picture_info). Needed by set_part, delete_part, faces and fill; paint paints every part if left out.'),
  name: z.string().min(1).max(200).optional().describe('add_part, add_profile, set_part: its name.'),
  shape: SHAPE.optional(),
  params: PARAMS,
  color: COLOR.optional().describe('add_part, add_profile, set_part: its colour. faces (op color), paint, fill: the colour to use.'),
  position: VEC.optional().describe('Where the part is in the model, in pixels: x right, y down, z away from the viewer.'),
  rotation: VEC.optional().describe('Degrees: tilt (its top going back), turn (its right side going back), spin (clockwise as seen from the front).'),
  scale: z.union([z.number(), VEC]).optional().describe('Its size, times its own (a number, or x, y and z).'),
  parent: z.string().nullable().optional().describe('The part it sits on and moves with (null: the model).'),
  mirror: z.boolean().optional().describe('Shown again mirrored across the model’s middle (x = 0), as wings are.'),
  pivot: VEC.optional().describe('set_part: the point of its own it turns about.'),
  spin: VEC.optional().describe('set_part: turning on and on, in turns a second round its own z (spin), x (tilt) and y (turn).'),
  kind: z.enum(['extrude', 'spin']).optional().describe('add_profile: extrude the outline (as thick as depth) or spin it round an axis (a half-outline).'),
  plane: z.enum(['front', 'side', 'top']).optional().describe('add_profile: the view the outline is drawn in: front (u = x, v = y), side (u = z, v = y) or top (u = x, v = z).'),
  outline: z.array(z.tuple([z.number(), z.number()])).min(2).max(256).optional().describe('add_profile: its corners in order, [u, v] in pixels about the part’s origin (a half-outline to one side of the axis, for spin).'),
  depth: z.number().positive().optional().describe('add_profile (extrude): its thickness in pixels.'),
  bevel: z.number().min(0).optional().describe('add_profile (extrude): how much its edges are bevelled, in pixels.'),
  sides: z.number().int().min(3).max(64).optional().describe('add_profile (spin): how many sides round.'),
  angle: z.number().min(1).max(360).optional().describe('add_profile (spin): how far round, in degrees (360 if left out).'),
  axis: z.enum(['vertical', 'horizontal']).optional().describe('add_profile (spin): the axis it spins round, through the part’s origin.'),
  faces: FACES.optional(),
  op: z
    .enum(['extrude', 'inset', 'bevel', 'delete', 'flip', 'triangulate', 'color'])
    .optional()
    .describe('faces: pull the faces out (extrude, by amount), make them smaller inside themselves (inset), bevel their edges, delete them, flip them, cut them into triangles, or colour them.'),
  amount: z.number().optional().describe('faces: how far (extrude, pixels), how much (inset, bevel, pixels).'),
  view: VIEW.optional().describe('paint: the side it’s painted from (perspective: from the front, above and to the left).'),
  stroke: z.array(VEC).min(1).max(1000).optional().describe('paint: points the brush goes through, in the model (on its surface, as seen from view), in pixels.'),
  size: z.number().positive().max(2000).optional().describe('paint: the brush’s size, in the model’s pixels (8 if left out).'),
  brush: z.string().optional().describe('paint: a brush (an id from list_available brushes; round if left out).'),
  erase: z.boolean().optional().describe('paint: take paint off instead.'),
  textureSize: z.union([z.literal(256), z.literal(512), z.literal(1024), z.literal(2048), z.literal(4096)]).optional().describe('set_part: its texture’s size in texels (finer paint for bigger).'),
  ink: z.boolean().optional().describe('look: ink round the model’s edges and along its creases.'),
  inkColor: COLOR.optional().describe('look: the ink’s colour.'),
  inkWidth: z.number().min(0.5).max(50).optional().describe('look: the ink’s width, in pixels.'),
});

export const MODEL_TOOLS: readonly ToolDef[] = [
  {
    name: 'make_model',
    title: 'Make model',
    description:
      'Make a 3D model piece from a library shape, on the active pixels layer (or a new one). It is drawn shaded by the picture’s light and animates like any piece (set_keyframe; tilt and turn show its sides). Build on it with edit_model; see it from any side with get_picture_image (model).',
    kind: 'edit',
    readOnly: false,
    input: {
      shape: SHAPE,
      params: PARAMS,
      color: COLOR.optional().describe('Its colour (a light clay if left out).'),
      name: z.string().min(1).max(200).optional().describe('Its name.'),
      x: z.number().optional().describe('Where its middle is on the picture, in pixels (the middle if left out).'),
      y: z.number().optional().describe('Where its middle is, down.'),
    },
  },
  {
    name: 'edit_model',
    title: 'Edit model',
    description:
      'Change a 3D model piece, as in its editor, in one undo step: add parts (library shapes, or outlines extruded or spun), place, colour, mirror, parent and delete them, work on their faces (extrude, inset, bevel, delete, flip, triangulate, colour), paint on them with a brush from a side, fill faces, and set the ink. The changes are made in order. Positions are model pixels: x right, y down, z away from the viewer; rotations in degrees. The answer lists the parts (ids, names, faces).',
    kind: 'edit',
    readOnly: false,
    input: {
      model: z.string().describe('The model piece (an id from get_picture_info).'),
      changes: z.array(CHANGE).min(1).max(100).describe('What to do, in order.'),
    },
  },
];
