# Makes the 3D import fixtures with Blender (5.2): a small house, its body red, its roof blue with a
# chimney sitting on it (parented), and a sign on its front with a picture on it. Exported as
# house.glb, house-separate.gltf (+ .bin and the picture) and house.obj (+ .mtl and the picture).
#
#   blender -b --factory-startup --python make-house.py -- <output folder>
import math
import os
import sys

import bpy

out = sys.argv[sys.argv.index('--') + 1]
os.makedirs(out, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, rgba, image=None):
    m = bpy.data.materials.new(name)
    if hasattr(m, 'use_nodes'):
        m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = rgba
    if image is not None:
        tex = m.node_tree.nodes.new('ShaderNodeTexImage')
        tex.image = image
        m.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    return m


def finish(obj, name, mat):
    obj.name = name
    obj.data.name = name
    obj.data.materials.append(mat)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.select_set(False)


red = material('Walls', (0.6, 0.05, 0.04, 1))
blue = material('Roof', (0.05, 0.12, 0.5, 1))
brick = material('Brick', (0.25, 0.25, 0.25, 1))
picture = bpy.data.images.new('sign', 128, 128)
picture.generated_type = 'COLOR_GRID'
picture.filepath_raw = os.path.join(out, 'sign.png')
picture.file_format = 'PNG'
picture.save()
sign_mat = material('Sign', (1, 1, 1, 1), picture)

bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.75))
body = bpy.context.active_object
body.scale = (2, 2, 1.5)
finish(body, 'Body', red)

bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=1.6, radius2=0, depth=1, location=(0, 0, 2), rotation=(0, 0, math.pi / 4))
roof = bpy.context.active_object
finish(roof, 'Roof', blue)

bpy.ops.mesh.primitive_cube_add(size=1, location=(0.6, 0.3, 2.3))
chimney = bpy.context.active_object
chimney.scale = (0.25, 0.25, 0.6)
finish(chimney, 'Chimney', brick)
chimney.parent = roof
chimney.matrix_parent_inverse = roof.matrix_world.inverted()

# The sign stands on the front (Blender's −Y), facing out.
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, -1.01, 0.9), rotation=(math.pi / 2, 0, 0))
sign = bpy.context.active_object
sign.scale = (0.8, 0.4, 1)
finish(sign, 'Sign', sign_mat)

bpy.ops.export_scene.gltf(filepath=os.path.join(out, 'house.glb'), export_format='GLB')
bpy.ops.export_scene.gltf(filepath=os.path.join(out, 'house-separate.gltf'), export_format='GLTF_SEPARATE')
bpy.ops.wm.obj_export(filepath=os.path.join(out, 'house.obj'), export_materials=True, path_mode='RELATIVE')
