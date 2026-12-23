"""Small helpers shared by the desk render scripts (run inside Blender)."""
import math

import bpy
from mathutils import Vector


def srgb(hex_colour):
    """'#rrggbb' to the linear RGBA that Blender materials expect."""
    out = []
    for i in (1, 3, 5):
        c = int(hex_colour[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


class Nodes:
    """Terse node-tree builder."""

    def __init__(self, material):
        material.use_nodes = True
        self.tree = material.node_tree
        self.tree.nodes.clear()

    def add(self, kind, inputs=None, **props):
        node = self.tree.nodes.new(kind)
        for key, value in props.items():
            setattr(node, key, value)
        for key, value in (inputs or {}).items():
            self._set(node.inputs[key], value)
        return node

    def _set(self, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value

    def math(self, op, a, b=0.0):
        return self.add('ShaderNodeMath', {0: a, 1: b}, operation=op).outputs[0]

    def ramp(self, fac, stops):
        node = self.add('ShaderNodeValToRGB', {0: fac})
        els = node.color_ramp.elements
        while len(els) < len(stops):
            els.new(0.5)
        for i, (pos, col) in enumerate(stops):
            els[i].position = pos
            els[i].color = col if len(col) == 4 else (*col, 1)
        return node.outputs[0]

    def mix(self, fac, a, b, blend='MIX'):
        node = self.add('ShaderNodeMix', data_type='RGBA', blend_type=blend)
        for idx, value in ((0, fac), (6, a), (7, b)):
            self._set(node.inputs[idx], value)
        return node.outputs[2]

    def output(self, shader):
        self.add('ShaderNodeOutputMaterial', {'Surface': shader.outputs[0]})


def surface(name, colour, rough=0.5, metallic=0.0, bump=0.0, bump_scale=400.0, vary=0.0, **extra):
    """Principled material with optional fine bump and faint tone/roughness variation."""
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    n = Nodes(mat)
    colour = srgb(colour) if isinstance(colour, str) else colour
    pos = n.add('ShaderNodeTexCoord').outputs['Object']
    inputs = {'Base Color': colour, 'Roughness': rough, 'Metallic': metallic}
    if vary:
        noise = n.add('ShaderNodeTexNoise', {'Vector': pos, 'Scale': 7.0, 'Detail': 6.0}).outputs[0]
        dark = tuple(c * (1 - vary) for c in colour[:3]) + (1,)
        inputs['Base Color'] = n.mix(noise, dark, colour)
        inputs['Roughness'] = n.math('ADD', n.math('MULTIPLY', noise, 0.16), rough - 0.08)
    if bump:
        fine = n.add('ShaderNodeTexNoise', {'Vector': pos, 'Scale': bump_scale, 'Detail': 3.0}).outputs[0]
        inputs['Normal'] = n.add('ShaderNodeBump', {'Height': fine, 'Strength': bump, 'Distance': 0.001}).outputs[0]
    inputs.update({k.replace('_', ' '): v for k, v in extra.items()})
    n.output(n.add('ShaderNodeBsdfPrincipled', inputs))
    return mat


def link(obj, mat=None, smooth=True, parent=None):
    bpy.context.scene.collection.objects.link(obj)
    if mat:
        obj.data.materials.clear()
        obj.data.materials.append(mat)
    if smooth and obj.type == 'MESH':
        for poly in obj.data.polygons:
            poly.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def mesh_object(name, verts, faces, mat, smooth=True, parent=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.validate()
    return link(bpy.data.objects.new(name, mesh), mat, smooth, parent)


def bevel(obj, width, segments=4):
    mod = obj.modifiers.new('Bevel', 'BEVEL')
    mod.width, mod.segments, mod.limit_method = width, segments, 'ANGLE'
    mod.harden_normals = True
    return obj


def box(name, lo, hi, mat, radius=0.003, segments=4, parent=None):
    """Axis-aligned bevelled box between two corners."""
    lo, hi = Vector(lo), Vector(hi)
    half, mid = (hi - lo) / 2, (hi + lo) / 2
    verts = [(x * half.x, y * half.y, z * half.z) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    obj = mesh_object(name, verts, faces, mat, parent=parent)
    obj.location = mid
    if radius:
        bevel(obj, radius, segments)
    return obj


def slab(name, size, corner, height, mat, edge=0.001, location=(0, 0, 0), rotation=0.0, parent=None):
    """Flat plate with rounded corners in plan: phone, mat, keyboard case, monitor foot."""
    w, d = size[0] / 2 - corner, size[1] / 2 - corner
    ring = []
    for cx, cy, start in ((w, d, 0), (-w, d, 90), (-w, -d, 180), (w, -d, 270)):
        for i in range(13):
            a = math.radians(start + i * 7.5)
            ring.append((cx + corner * math.cos(a), cy + corner * math.sin(a)))
    n = len(ring)
    verts = [(x, y, 0) for x, y in ring] + [(x, y, height) for x, y in ring]
    faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
    faces += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    obj = mesh_object(name, verts, faces, mat, parent=parent)
    obj.location = location
    obj.rotation_euler.z = rotation
    bevel(obj, edge, 3)
    return obj


def lathe(name, profile, mat, steps=96, location=(0, 0, 0), rotation=(0, 0, 0), parent=None):
    """Spin a list of (radius, height) points about local Z."""
    verts, faces = [], []
    for r, z in profile:
        for i in range(steps):
            a = 2 * math.pi * i / steps
            verts.append((r * math.cos(a), r * math.sin(a), z))
    for j in range(len(profile) - 1):
        for i in range(steps):
            k = (i + 1) % steps
            faces.append((j * steps + i, j * steps + k, (j + 1) * steps + k, (j + 1) * steps + i))
    obj = mesh_object(name, verts, faces, mat, parent=parent)
    obj.location, obj.rotation_euler = location, rotation
    obj.data.set_sharp_from_angle(angle=math.radians(35))
    return obj


def tube(name, points, radius, mat, radii=None, parent=None):
    """Smooth round tube through points."""
    curve = bpy.data.curves.new(name, 'CURVE')
    curve.dimensions, curve.bevel_depth, curve.bevel_resolution = '3D', radius, 8
    curve.use_fill_caps = True
    spline = curve.splines.new('BEZIER')
    spline.bezier_points.add(len(points) - 1)
    for i, point in enumerate(points):
        bp = spline.bezier_points[i]
        bp.co = point
        bp.handle_left_type = bp.handle_right_type = 'AUTO'
        bp.radius = radii[i] if radii else 1
    return link(bpy.data.objects.new(name, curve), mat, parent=parent)
