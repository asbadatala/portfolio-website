"""The seated figure: MPFB body and clothes, a pose solved to the keyboard, strand hair.

Run on its own to simulate the clothes and cache the figure in assets/person.blend.
"""
import importlib
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import Nodes, mesh_object, srgb, surface  # noqa: E402

ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'assets')
BROWS = 'eyebrow009'
NAPE_DROP = 0.033                          # nape hairline, metres below the ear lobes
PART = -0.036                              # the hair part, metres to his right of centre
KNIT_REPEAT = (0.150, 0.092)               # metres covered by one repeat of cable_knit.png

ARMHOLE = 0.6                              # sleeve weight at which the torso knit hands over to the sleeve knit

HEIGHT = 1.74
HIPS = Vector((-0.865, -0.33, 0.530))      # between the hip joints, world space
TORSO = 1.10                               # stretch of the spine, so the head stays put with the hips low in the chair
PELVIS_ROLL = 26                           # degrees the pelvis tips back when sitting
SPINE_LEAN = (12, 11, 10)                    # degrees forward, lower to upper
HEAD = {'nod': 14, 'turn': -10}
WRIST = {'l': Vector((-0.985, -0.002, 0.793)), 'r': Vector((-0.722, -0.014, 0.793))}
HAND_PITCH = 0.32                          # slope of the back of the hand, + rises towards the knuckles
TIP_Z = 0.7920                             # height of the fingertip bones when resting on the keys
HAND_YAW = {'l': -12, 'r': 8}             # degrees, + turns towards his left
ELBOW_HINT = {'l': Vector((-0.65, -0.35, -1)), 'r': Vector((0.55, -0.45, -1))}
KNEE = {'l': Vector((-1.02, 0.09, 0.60)), 'r': Vector((-0.705, 0.09, 0.60))}
ANKLE = {'l': Vector((-1.03, 0.02, 0.095)), 'r': Vector((-0.705, 0.07, 0.095))}
# Downward pitch of each finger's three segments, varied so the hands look caught mid-word.
CURL = {
    'l': {'index': (0, 38, 62), 'middle': (0, 42, 66), 'ring': (0, 42, 64), 'pinky': (0, 34, 54)},
    'r': {'index': (0, 34, 58), 'middle': (0, 44, 68), 'ring': (0, 40, 64), 'pinky': (0, 36, 56)},
}
MACRO = {'gender': 1.0, 'age': 0.5, 'muscle': 0.45, 'weight': 0.45, 'height': 0.5, 'proportions': 0.7,
         'race': {'asian': 0.12, 'caucasian': 0.62, 'african': 0.26}}
# Face shape. The first block is solved by fit_face.py from proportions measured in Ankit's photos;
# the last lines are set by eye. 'x-' applies to both sides.
FACE = {
    'head/head-scale-horiz-incr': 0.49, 'head/head-scale-vert-decr': 0.65, 'head/head-fat-incr': 0.24,
    'chin/chin-height-incr': 0.38, 'chin/chin-prominent-incr': 0.63, 'chin/chin-prognathism-incr': 0.43,
    'chin/chin-bones-incr': 0.16, 'nose/nose-scale-vert-decr': 0.04, 'nose/nose-scale-horiz-decr': 0.05,
    'nose/nose-width3-decr': 0.03, 'nose/nose-scale-depth-incr': 0.21, 'nose/nose-volume-incr': 0.16,
    'mouth/mouth-scale-horiz-decr': 0.22, 'mouth/mouth-scale-depth-incr': 0.04,
    'cheek/x-cheek-volume-incr': 0.09, 'mouth/mouth-trans-up': 0.05, 'mouth/mouth-trans-backward': 0.1,
    'nose/nose-trans-up': 0.7, 'nose/nose-trans-backward': 0.09, 'forehead/forehead-trans-backward': 0.05,
    'mouth/mouth-scale-vert-decr': 0.3, 'mouth/mouth-upperlip-height-incr': 0.4,
    'eyebrows/eyebrows-trans-up': 0.5, 'eyes/x-eye-epicanthus-out': 0.4, 'ears/x-ear-wing-incr': 0.2,
}
CLOTHES = {
    'sweater': 'toigo_fisherman_sweater', 'trousers': 'mindfront_male_trousers_2',
    'shoes': 'punkduck_tennis_shoes', 'glasses': 'kwnet_at_optical_glasses',
}


def mpfb(service):
    root = next(m for m in sys.modules if m.endswith('.mpfb'))
    return getattr(importlib.import_module(f'{root}.services.{service.lower()}'), service)


# ---------- pose ----------
class Poser:
    """Rotates bones by world-space directions; call top-down through the skeleton."""

    def __init__(self, rig):
        self.rig = rig

    def head(self, name):
        return self.rig.matrix_world @ self.rig.pose.bones[name].head

    def tail(self, name):
        return self.rig.matrix_world @ self.rig.pose.bones[name].tail

    def rotate(self, name, quat):
        bone = self.rig.pose.bones[name]
        pivot = Matrix.Translation(self.head(name))
        world = self.rig.matrix_world @ bone.matrix
        world = pivot @ quat.to_matrix().to_4x4() @ pivot.inverted() @ world
        bone.matrix = self.rig.matrix_world.inverted() @ world
        bpy.context.view_layer.update()

    def aim(self, name, end, direction):
        """Swing a bone so the world point `end` ends up in `direction` from its head."""
        self.rotate(name, (end - self.head(name)).rotation_difference(direction))

    def two_bone(self, upper, lower, last, target, hint):
        a = self.head(upper)
        l1 = (self.head(lower) - a).length
        l2 = (self.head(last) - self.head(lower)).length
        d = target - a
        dist = min(d.length, (l1 + l2) * 0.995)
        d.normalize()
        along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
        side = (hint - d * hint.dot(d)).normalized()
        joint = a + d * along + side * math.sqrt(max(l1 * l1 - along * along, 0))
        self.aim(upper, self.head(lower), joint - a)
        self.aim(lower, self.head(last), a + d * dist - self.head(lower))


def turn(axis, degrees):
    return Quaternion(Vector(axis), math.radians(degrees))


def pose_hand(p, s):
    outward = -1 if s == 'l' else 1
    yaw = turn((0, 0, 1), HAND_YAW[s])
    fwd = (yaw @ Vector((0, 1, HAND_PITCH))).normalized()
    p.aim(f'hand_{s}', p.head(f'middle_01_{s}'), fwd)
    # Roll the palm down: the index-to-pinky line should be nearly level.
    across = p.head(f'pinky_01_{s}') - p.head(f'index_01_{s}')
    want = yaw @ Vector((outward, 0, -0.12))
    across -= fwd * across.dot(fwd)
    want -= fwd * want.dot(fwd)
    sign = 1 if across.cross(want).dot(fwd) > 0 else -1
    p.rotate(f'hand_{s}', Quaternion(fwd, across.angle(want) * sign))
    for i, (finger, pitches) in enumerate(CURL[s].items()):
        fan = turn((0, 0, 1), (i - 1.5) * -5 * outward)
        # Turn the whole finger at the knuckle until its tip rests on the keys.
        names = [f'{finger}_0{k}_{s}' for k in (1, 2, 3)]
        lengths = [(p.tail(n) - p.head(n)).length for n in names]
        lo, hi = -50.0, 40.0
        for _ in range(30):
            mid = (lo + hi) / 2
            tip = p.head(names[0]).z - sum(l * math.sin(math.radians(q + mid)) for l, q in zip(lengths, pitches))
            lo, hi = (mid, hi) if tip > TIP_Z else (lo, mid)
        print('FINGER', names[0], 'knuckle', round(p.head(names[0]).z, 3), 'turned', round(mid, 1))
        for name, pitch in zip(names, pitches):
            a = math.radians(pitch + mid)
            p.aim(name, p.tail(name), yaw @ fan @ Vector((0, math.cos(a), -math.sin(a))))
    for k, d in enumerate(((0.58, 0.78, 0.10), (0.42, 0.86, -0.12), (0.22, 0.92, -0.26)), 1):
        name = f'thumb_0{k}_{s}'
        p.aim(name, p.tail(name), yaw @ Vector((-d[0] * outward, d[1], d[2])))


def pose(rig):
    p = Poser(rig)
    for name in ('spine_01', 'spine_02', 'spine_03'):
        rig.data.bones[name].inherit_scale = 'NONE'
        rig.pose.bones[name].scale = (1, TORSO, 1)
    for name in ('neck_01', 'clavicle_l', 'clavicle_r'):
        rig.data.bones[name].inherit_scale = 'NONE'
    bpy.context.view_layer.update()
    p.rotate('pelvis', turn((1, 0, 0), PELVIS_ROLL))
    rig.location += HIPS - (p.head('thigh_l') + p.head('thigh_r')) / 2
    bpy.context.view_layer.update()
    # He faces +Y, so turning about -X... +X tips backwards, -X leans forward.
    for i, name in enumerate(('spine_01', 'spine_02', 'spine_03')):
        p.rotate(name, turn((-1, 0, 0), SPINE_LEAN[i]))
    p.rotate('neck_01', turn((-1, 0, 0), HEAD['nod'] * 0.3 - 6))
    p.rotate('head', turn((-1, 0, 0), HEAD['nod'] * 0.7 - 12))
    p.rotate('neck_01', turn((0, 0, 1), HEAD['turn'] * 0.4))
    p.rotate('head', turn((0, 0, 1), HEAD['turn'] * 0.6))
    for s in 'lr':
        side = 1 if s == 'l' else -1
        p.rotate(f'clavicle_{s}', turn((0, 0, 1), -4 * side))
        hip = p.head(f'thigh_{s}')
        p.two_bone(f'thigh_{s}', f'calf_{s}', f'foot_{s}', ANKLE[s], KNEE[s] - (hip + ANKLE[s]) / 2)
        p.aim(f'foot_{s}', p.head(f'ball_{s}'), turn((0, 0, 1), 6 * side) @ Vector((0, 0.13, -0.062)))
        p.two_bone(f'upperarm_{s}', f'lowerarm_{s}', f'hand_{s}', WRIST[s], ELBOW_HINT[s])
        pose_hand(p, s)
    for name in ('head', 'index_03_l', 'index_03_r', 'lowerarm_l', 'lowerarm_r', 'calf_r', 'ball_r'):
        print('POSE', name, [round(v, 3) for v in p.head(name)], [round(v, 3) for v in p.tail(name)])


# ---------- materials ----------
def skin_material(texture):
    mat = bpy.data.materials.new('Skin')
    n = Nodes(mat)
    img = n.add('ShaderNodeTexImage', image=bpy.data.images.load(texture))
    colour = n.mix(1.0, img.outputs['Color'], srgb('#8f7965'), 'MULTIPLY')
    stubble = n.add('ShaderNodeAttribute', attribute_name='scalp_mask').outputs['Fac']
    colour = n.mix(stubble, colour, srgb('#0d0b0a'))
    beard = n.add('ShaderNodeAttribute', attribute_name='beard_mask').outputs['Fac']
    follicles = n.add('ShaderNodeTexNoise', {'Vector': n.add('ShaderNodeTexCoord').outputs['Object'],
                                             'Scale': 900.0, 'Detail': 1.0}).outputs[0]
    beard = n.math('MULTIPLY', beard, n.math('ADD', n.math('MULTIPLY', follicles, 0.17), 0.05))
    colour = n.mix(beard, colour, srgb('#1c1512'))
    lips = n.add('ShaderNodeAttribute', attribute_name='lip_mask').outputs['Fac']
    colour = n.mix(n.math('MULTIPLY', n.math('MINIMUM', n.math('MULTIPLY', lips, 3.3), 1.0), 0.75), colour, srgb('#6e4334'))
    colour = n.mix(n.math('MULTIPLY', n.math('SUBTRACT', lips, 0.3), 0.5), colour, srgb('#a9615a'))
    n.tree.nodes[-1].clamp_factor = True
    pos = n.add('ShaderNodeTexCoord').outputs['Object']
    pores = n.add('ShaderNodeTexNoise', {'Vector': pos, 'Scale': 700.0, 'Detail': 2.0}).outputs[0]
    bump = n.add('ShaderNodeBump', {'Height': pores, 'Strength': 0.15, 'Distance': 0.0006})
    # Hands are a little drier than the face, so they catch less shine.
    hands = n.add('ShaderNodeAttribute', attribute_name='hand_mask').outputs['Fac']
    rough = n.math('ADD', 0.58, n.math('MULTIPLY', hands, 0.08))
    shine = n.math('SUBTRACT', 0.35, n.math('MULTIPLY', hands, 0.08))
    n.output(n.add('ShaderNodeBsdfPrincipled', {
        'Base Color': colour, 'Roughness': rough, 'Specular IOR Level': shine, 'Subsurface Weight': 0.25, 'Subsurface Scale': 0.006,
        'Subsurface Radius': (1.0, 0.35, 0.2), 'Normal': bump.outputs[0]}))
    return mat


def knit_material(name='Cable knit', ribbed_only=False):
    """Oatmeal cable knit. 'ribs' holds (across, along, distance above the ribbed band) in metres."""
    mat = bpy.data.materials.new(name)
    n = Nodes(mat)
    rest = n.add('ShaderNodeAttribute', attribute_name='ribs').outputs['Vector']
    arm = n.add('ShaderNodeAttribute', attribute_name='sleeve').outputs['Fac']
    if not ribbed_only:
        rest = n.add('ShaderNodeMix', {0: n.math('GREATER_THAN', arm, ARMHOLE), 4: rest,
                                       5: n.add('ShaderNodeAttribute', attribute_name='sleeve_ribs').outputs['Vector']}, data_type='VECTOR').outputs[1]
    xyz = n.add('ShaderNodeSeparateXYZ', {0: rest})
    across, along = xyz.outputs[0], xyz.outputs[1]
    uv = n.add('ShaderNodeCombineXYZ', {0: n.math('ADD', n.math('DIVIDE', across, KNIT_REPEAT[0]), 0.67),
                                       1: n.math('DIVIDE', along, KNIT_REPEAT[1])})
    img = n.add('ShaderNodeTexImage', {'Vector': uv.outputs[0]}, interpolation='Cubic',
                image=bpy.data.images.load(os.path.join(ASSETS, 'generated', 'cable_knit.png')))
    img.image.colorspace_settings.name = 'Non-Color'
    rib = n.math('SINE', n.math('MULTIPLY', across, 2 * math.pi / 0.0075))
    row = n.math('SINE', n.math('MULTIPLY', along, 2 * math.pi / 0.0026))
    band = n.math('ADD', n.math('MULTIPLY', rib, 0.26), n.math('ADD', n.math('MULTIPLY', row, 0.04), 0.34))
    knit = band if ribbed_only else n.mix(n.math('GREATER_THAN', xyz.outputs[2], 0.0), band, img.outputs[0])
    fuzz = n.add('ShaderNodeTexNoise', {'Vector': rest, 'Scale': 700.0, 'Detail': 3.0}).outputs[0]
    if not ribbed_only:  # the seam sits slightly sunk in the knit
        seam = n.math('LESS_THAN', n.math('ABSOLUTE', n.math('SUBTRACT', arm, ARMHOLE)), 0.006)
        knit = n.mix(seam, knit, (0.12, 0.12, 0.12, 1))
    height = n.math('ADD', knit, n.math('MULTIPLY', fuzz, 0.07))
    tone = n.ramp(knit, [(0.05, srgb('#a8927a')), (0.45, srgb('#d3bfa6')), (0.95, srgb('#e6d6c0'))])
    heather = n.add('ShaderNodeTexNoise', {'Vector': rest, 'Scale': 260.0, 'Detail': 2.0}).outputs[0]
    tone = n.mix(n.math('MULTIPLY', heather, 0.25), tone, srgb('#b9a58c'))
    bump = n.add('ShaderNodeBump', {'Height': height, 'Strength': 1.0, 'Distance': 0.0018 if ribbed_only else 0.0042})
    n.output(n.add('ShaderNodeBsdfPrincipled', {
        'Base Color': tone, 'Roughness': 0.95, 'Sheen Weight': 0.35, 'Sheen Roughness': 0.45,
        'Normal': bump.outputs[0]}))
    return mat


def twill_material(normal_map):
    mat = bpy.data.materials.new('Olive twill')
    n = Nodes(mat)
    rest = n.add('ShaderNodeAttribute', attribute_name='ribs').outputs['Vector']
    weave = n.add('ShaderNodeTexNoise', {'Vector': rest, 'Scale': 1100.0, 'Detail': 2.0}).outputs[0]
    blotch = n.add('ShaderNodeTexNoise', {'Vector': rest, 'Scale': 9.0, 'Detail': 5.0}).outputs[0]
    bump = {'Height': weave, 'Strength': 0.25, 'Distance': 0.0006}
    if normal_map:
        img = n.add('ShaderNodeTexImage', image=bpy.data.images.load(normal_map))
        img.image.colorspace_settings.name = 'Non-Color'
        bump['Normal'] = n.add('ShaderNodeNormalMap', {'Color': img.outputs[0], 'Strength': 0.7}).outputs[0]
    n.output(n.add('ShaderNodeBsdfPrincipled', {
        'Base Color': n.mix(blotch, srgb('#6d6750'), srgb('#8a8368')), 'Roughness': 0.85,
        'Sheen Weight': 0.15, 'Normal': n.add('ShaderNodeBump', bump).outputs[0]}))
    return mat


def shoe_material(texture):
    """White canvas: keep the texture's shading, drop its coloured stripes."""
    mat = bpy.data.materials.new('White sneakers')
    n = Nodes(mat)
    img = n.add('ShaderNodeTexImage', image=bpy.data.images.load(texture))
    grey = n.add('ShaderNodeRGBToBW', {0: img.outputs[0]}).outputs[0]
    tone = n.ramp(grey, [(0.0, srgb('#cfc8bb')), (0.75, srgb('#efeae0'))])
    n.output(n.add('ShaderNodeBsdfPrincipled', {'Base Color': tone, 'Roughness': 0.6}))
    return mat


def tortoise_material():
    mat = bpy.data.materials.new('Tortoiseshell')
    n = Nodes(mat)
    pos = n.add('ShaderNodeTexCoord').outputs['Object']
    blotch = n.add('ShaderNodeTexNoise', {'Vector': pos, 'Scale': 95.0, 'Detail': 2.0, 'Distortion': 1.2}).outputs[0]
    tone = n.ramp(blotch, [(0.55, srgb('#170c09')), (0.78, srgb('#5a2f18'))])
    n.output(n.add('ShaderNodeBsdfPrincipled', {'Base Color': tone, 'Roughness': 0.28, 'Specular IOR Level': 0.35}))
    return mat


def hair_material():
    mat = bpy.data.materials.new('Hair')
    n = Nodes(mat)
    n.output(n.add('ShaderNodeBsdfHairPrincipled', model='CHIANG', parametrization='MELANIN'))
    node = next(x for x in n.tree.nodes if x.type == 'BSDF_HAIR_PRINCIPLED')
    for key, value in {'Melanin': 1.0, 'Melanin Redness': 0.0, 'Roughness': 0.20,
                       'Radial Roughness': 0.45, 'Random Color': 0.1, 'Random Roughness': 0.2}.items():
        node.inputs[key].default_value = value
    return mat


# ---------- cloth coordinates and hair ----------
def smooth(x, lo, hi):
    t = min(max((x - lo) / (hi - lo), 0), 1)
    return t * t * (3 - 2 * t)


def rib_coords(obj, rig):
    """Store (across, along) from the rest pose per face corner, so cables run down the
    torso, and mark how much each point belongs to a sleeve (knit_sleeves maps those later)."""
    mesh = obj.data
    attr = mesh.attributes.new('ribs', 'FLOAT_VECTOR', 'CORNER')
    mesh.attributes.new('sleeve_ribs', 'FLOAT_VECTOR', 'CORNER')  # filled in by knit_sleeves
    bones = rig.data.bones
    arm_groups = {g.index: g.name[-1] for g in obj.vertex_groups
                  if g.name.startswith(('upperarm', 'lowerarm', 'hand'))}
    middle = bones['spine_02'].head_local.y
    neck = bones['neck_01'].head_local.z
    weight = []
    for v in mesh.vertices:
        arm = {'l': 0.0, 'r': 0.0}
        for g in v.groups:
            if g.group in arm_groups:
                arm[arm_groups[g.group]] += g.weight
        weight.append(arm)

    value = [max(w.values()) for w in weight]
    near = [[] for _ in value]
    for e in mesh.edges:
        near[e.vertices[0]].append(e.vertices[1])
        near[e.vertices[1]].append(e.vertices[0])
    for _ in range(4):
        value = [0.5 * w + 0.5 * sum(value[j] for j in near[i]) / max(len(near[i]), 1) for i, w in enumerate(value)]
    mesh.attributes.new('sleeve', 'FLOAT', 'POINT').data.foreach_set('value', value)
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            # Torso: unfold like a box, straight across the back, then round the flanks.
            depth = co.y - middle
            across = abs(co.x)
            if across * 0.706 > depth:
                across += across * 0.706 - depth
            # Over the shoulders the cloth lies flat, so count the distance forwards as well as up.
            over = smooth(co.z, neck - 0.15, neck - 0.03) * (middle + 0.10 - co.y) * (1 if poly.center.y > middle - 0.02 else -1)
            attr.data[li].vector = (math.copysign(across, poly.center.x), co.z + over, 1.0)


def plain_hem(sweater, cut=0.085, length=0.150, rows=6):
    """Replace the stock folded, ribbed waistband with a plain extension of the knit, long enough to drape."""
    bm = bmesh.new()
    bm.from_mesh(sweater.data)
    low = min(v.co.z for v in bm.verts)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < low + cut and abs(v.co.x) < 0.30], context='VERTS')
    ring = [e for e in bm.edges if e.is_boundary and all(v.co.z < low + cut + 0.10 and abs(v.co.x) < 0.30 for v in e.verts)]
    start = {v for e in ring for v in e.verts}
    middle = sum((v.co for v in start), Vector()) / len(start)
    top = {}
    for v in start:
        top[v] = v.co.copy()
    for k in range(1, rows + 1):
        new = bmesh.ops.extrude_edge_only(bm, edges=ring)['geom']
        ring = [e for e in new if isinstance(e, bmesh.types.BMEdge) and e.is_boundary and all(v in new for v in e.verts)]
        fresh, t, following = {v for e in ring for v in e.verts}, k / rows, {}
        for v in fresh:
            above = next(e.other_vert(v) for e in v.link_edges if e.other_vert(v) in top)
            source = following[v] = top[above]
            flare = 1 + 0.10 * t
            v.co = (middle.x + (source.x - middle.x) * flare, middle.y + (source.y - middle.y) * flare,
                    source.z + (low + cut - length - source.z) * t)
        top = following
    bm.normal_update()
    bm.to_mesh(sweater.data)
    bm.free()
    print('HEM', len(start), 'around')


def reshape(obj, key, rig):
    """Tailoring in the rest pose: shorten and slim the trouser legs, slim the sleeves, lengthen the sweater."""
    verts = obj.data.vertices
    low = min(v.co.z for v in verts)
    if key == 'trousers':
        knee = rig.data.bones['calf_l'].head_local
        ankle = rig.data.bones['foot_l'].head_local
        for v in verts:
            if v.co.z < knee.z:
                t = (knee.z - v.co.z) / (knee.z - low)
                cx = math.copysign(knee.x + (ankle.x - knee.x) * t, v.co.x)
                cy = knee.y + (ankle.y - knee.y) * t
                v.co.x = cx + (v.co.x - cx) * (1 - 0.18 * t)
                v.co.y = cy + (v.co.y - cy) * (1 - 0.18 * t)
                v.co.z += 0.045 * t
    else:
        chest = rig.data.bones['spine_03'].head_local.z
        for v in verts:
            side = 'l' if v.co.x > 0 else 'r'
            a, b = (rig.data.bones[f'{n}_{side}'].head_local for n in ('upperarm', 'lowerarm'))
            axis = (b - a).normalized()
            along = (v.co - a).dot(axis) / (b - a).length
            if along > 0 and abs(v.co.x) > abs(a.x):
                slim = 1 - 0.20 * smooth(along, 0.0, 0.35) * (1 - smooth(along, 0.75, 1.25))
                on_axis = a + axis * (v.co - a).dot(axis)
                v.co = on_axis + (v.co - on_axis) * slim
            if v.co.z < chest and abs(v.co.x) < 0.24:
                t = (chest - v.co.z) / (chest - low)
                v.co.z -= 0.018 * t


def fill_seat(trousers, rounds=24):
    """Skinning flattens the seat when the hips bend; push it back out to a rounded seated shape."""
    mesh, world = trousers.data, trousers.matrix_world.copy()
    back = world.inverted()
    centre = HIPS + Vector((0, -0.030, 0.002))
    size, power = Vector((0.156, 0.076, 0.084)), 3.0
    co = [world @ v.co for v in mesh.vertices]
    near = [[] for _ in co]
    for e in mesh.edges:
        a, b = e.vertices
        near[a].append(b)
        near[b].append(a)

    def inside(c):
        d = c - centre
        return sum(abs(d[i] / size[i]) ** power for i in range(3)) ** (1 / power)

    def region(c):
        # Only the seat: behind the hip joints and below the waistband, fading out along the thighs.
        return smooth(HIPS.y + 0.16 - c.y, 0.0, 0.12) * smooth(HIPS.z + 0.065 - c.z, 0.0, 0.07) * smooth(1.6 - inside(c), 0.0, 0.3)

    weight = [region(c) for c in co]
    active = [i for i, w in enumerate(weight) if w > 0.01]
    for step in range(rounds):
        old = {i: co[i].copy() for i in active}
        for i in active:
            mean = sum((old.get(j, co[j]) for j in near[i]), Vector()) / max(len(near[i]), 1)
            c = old[i].lerp(mean, 0.5 * weight[i]) if near[i] else old[i]
            k = inside(c)
            if k < 1:
                c = c.lerp(centre + (c - centre) / max(k, 0.3), weight[i] * (0.6 if step < rounds - 4 else 0.25))
            co[i] = c
    for i in active:
        mesh.vertices[i].co = back @ co[i]


def flatten_underside(trousers, rounds=14):
    """Run the seat straight into the thighs, as if resting on a cushion, with no dip between them."""
    mesh, world = trousers.data, trousers.matrix_world.copy()
    back = world.inverted()
    co = np.array([world @ v.co for v in mesh.vertices])
    # Lowest point of the cloth on a grid, seen from below.
    cell, x0, y0 = 0.012, HIPS.x - 0.27, HIPS.y - 0.17
    nx, ny = 46, 36
    low = np.full((nx, ny), np.nan)
    gx, gy = (co[:, 0] - x0) / cell, (co[:, 1] - y0) / cell
    for i in np.flatnonzero((gx >= 0) & (gx < nx) & (gy >= 0) & (gy < ny) & (co[:, 2] > HIPS.z - 0.135) & (co[:, 2] < HIPS.z)):
        a, b = int(gx[i]), int(gy[i])
        low[a, b] = np.nanmin([low[a, b], co[i, 2]])
    # Blur over the filled cells only, so gaps between vertices don't count as high cloth.
    def blur(grid):
        pad = np.pad(grid, 1, mode='edge')
        return sum(pad[1 + a:nx + 1 + a, 1 + b:ny + 1 + b] for a in (-1, 0, 1) for b in (-1, 0, 1)) / 9
    height, filled = np.nan_to_num(low), (~np.isnan(low)).astype(float)
    for _ in range(3):
        height, filled = blur(height), blur(filled)
    low = np.where(filled > 0.02, height / np.maximum(filled, 1e-6), HIPS.z)
    # The underside of the upper thigh, carried back under the seat.
    thigh = low[:, int((HIPS.y + 0.09 - y0) / cell):int((HIPS.y + 0.13 - y0) / cell)].mean(axis=1)

    def sample(grid, u, v):
        u, v = min(max(u - 0.5, 0), nx - 1.001), min(max(v - 0.5, 0), ny - 1.001)
        a, b = int(u), int(v)
        s, t = u - a, v - b
        return ((grid[a, b] * (1 - s) + grid[a + 1, b] * s) * (1 - t)
                + (grid[a, b + 1] * (1 - s) + grid[a + 1, b + 1] * s) * t)

    profile = np.repeat(thigh[:, None], ny, axis=1)
    weight = np.zeros(len(co))
    top = HIPS.z + 0.01
    for i in np.flatnonzero((gx >= 0) & (gx < nx) & (gy >= 0) & (gy < ny) & (co[:, 2] > HIPS.z - 0.135) & (co[:, 2] < top + 0.03)):
        y = co[i, 1] - HIPS.y
        w = smooth(y, -0.115, -0.045) * smooth(0.13 - y, 0.0, 0.05)
        weight[i] = w * smooth(top + 0.03 - co[i, 2], 0.0, 0.04)
        floor = sample(low, gx[i], gy[i])
        if co[i, 2] < top and floor < top - 0.02:
            goal = floor + (sample(profile, gx[i], gy[i]) - floor) * w
            co[i, 2] = top - (top - co[i, 2]) * (top - goal) / (top - floor)
    edges = np.array([e.vertices for e in mesh.edges])
    count = np.maximum(np.bincount(edges.ravel(), minlength=len(co)), 1)[:, None]
    for _ in range(rounds):
        total = np.zeros_like(co)
        np.add.at(total, edges[:, 0], co[edges[:, 1]])
        np.add.at(total, edges[:, 1], co[edges[:, 0]])
        co += (total / count - co) * 0.5 * weight[:, None]
    for i in np.flatnonzero(weight > 0):
        mesh.vertices[i].co = back @ Vector(co[i])


def iron(mesh, back, co, weight, rounds):
    """Smooth world-space points where weighted; alternating shrink and grow removes wrinkles but keeps volume."""
    edges = np.array([e.vertices for e in mesh.edges])
    count = np.maximum(np.bincount(edges.ravel(), minlength=len(co)), 1)[:, None]
    for step in range(rounds * 2):
        total = np.zeros_like(co)
        np.add.at(total, edges[:, 0], co[edges[:, 1]])
        np.add.at(total, edges[:, 1], co[edges[:, 0]])
        co += (total / count - co) * (0.5 if step % 2 == 0 else -0.505) * weight[:, None]
    for i in np.flatnonzero(weight > 0):
        mesh.vertices[i].co = back @ Vector(co[i])


def smooth_elbows(sweater, rig, rounds=25):
    """Open out the pinched fold inside each elbow."""
    mesh, world = sweater.data, sweater.matrix_world.copy()
    co = np.array([world @ v.co for v in mesh.vertices])
    weight = np.zeros(len(co))
    for side in 'lr':
        shoulder, elbow, wrist = (rig.matrix_world @ rig.pose.bones[f'{n}_{side}'].head for n in ('upperarm', 'lowerarm', 'hand'))
        crook = ((shoulder - elbow).normalized() + (wrist - elbow).normalized()).normalized()
        for i, c in enumerate(co):
            away = Vector(c) - elbow
            # Only the inside of the bend: the outside is stretched tight over the elbow.
            weight[i] = max(weight[i], smooth(0.13 - away.length, 0.0, 0.06) * smooth(away.dot(crook), 0.0, 0.03))
    iron(mesh, world.inverted(), co, weight, rounds)


def knit_sleeves(mesh, joints, turns=36, step=0.01):
    """Lay the knit on the finished sleeves: cables of one width, running straight down the arm and round the elbow.

    joints gives the posed shoulder, elbow and wrist of each arm; the mesh is final and in world space.
    """
    co = np.zeros(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    share = np.zeros(len(co))
    mesh.attributes['sleeve'].data.foreach_get('value', share)
    corner = np.zeros(len(mesh.loops), int)
    mesh.loops.foreach_get('vertex_index', corner)
    first = np.zeros(len(mesh.polygons), int)
    size = np.zeros(len(mesh.polygons), int)
    mesh.polygons.foreach_get('loop_start', first)
    mesh.polygons.foreach_get('loop_total', size)
    lead = np.repeat(first, size)                     # the first corner of each corner's face
    out = np.zeros((len(corner), 3))
    split = (joints['l'][0].x + joints['r'][0].x) / 2

    def soften(a, rounds):
        for _ in range(rounds):
            a[1:-1] = (a[:-2] + 2 * a[1:-1] + a[2:]) / 4
        return a

    for side in 'lr':
        shoulder, elbow, wrist = (np.array(j) for j in joints[side])
        up, fore = shoulder - elbow, wrist - elbow
        up, fore = up / np.linalg.norm(up), fore / np.linalg.norm(fore)
        a, b = elbow + up * 0.085, elbow + fore * 0.085
        t = np.linspace(0, 1, 40)[:, None]
        path = np.vstack([np.linspace(shoulder + up * 0.12, a, 60)[:-1], a * (1 - t) ** 2 + elbow * 2 * t * (1 - t) + b * t * t,
                          np.linspace(b, wrist + fore * 0.04, 60)[1:]])
        mine = np.flatnonzero((share > 0.25) & ((co[:, 0] < split) == (side == 'l')))
        pts = co[mine]
        for attempt in range(4):
            gone = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
            n = int(gone[-1] / step) + 1
            even = np.linspace(0, gone[-1], n)
            path = np.stack([np.interp(even, gone, path[:, k]) for k in range(3)], axis=1)
            tangent = np.gradient(path, axis=0)
            tangent /= np.linalg.norm(tangent, axis=1)[:, None]
            # A frame carried down the arm without twisting; it starts facing outwards and back, towards the camera.
            aim = np.array((1.0 if side == 'r' else -1.0, -0.6, 0.3))
            frame = []
            for d in tangent:
                aim = aim - d * (aim @ d)
                aim = aim / np.linalg.norm(aim)
                frame.append(aim)
            frame = np.array(frame)
            near = np.concatenate([((c[:, None] - path) ** 2).sum(2).argmin(1) for c in np.array_split(pts, 40)])
            # Slide between path points for a smooth position along the arm.
            slide = np.clip(((pts - path[near]) * tangent[near]).sum(1) / (even[1] - even[0]), -0.6, 0.6)
            u = np.clip(near + slide, 0, n - 1.001)
            i, f = u.astype(int), (u - u.astype(int))[:, None]
            mid, d, e = (q[i] * (1 - f) + q[i + 1] * f for q in (path, tangent, frame))
            rad = pts - mid
            x, y = (rad * e).sum(1), (rad * np.cross(d, e)).sum(1)
            angle, radius = np.arctan2(y, x), np.hypot(x, y)
            table, count = np.zeros((n, turns)), np.zeros((n, turns))
            cell = np.floor((angle / (2 * math.pi) + 0.5) * turns).astype(int) % turns
            np.add.at(table, (np.rint(u).astype(int), cell), radius)
            np.add.at(count, (np.rint(u).astype(int), cell), 1)
            for _ in range(10):
                for g in (table, count):
                    g[:] = (np.roll(g, 1, 1) + 2 * g + np.roll(g, -1, 1)) / 4
                    soften(g, 1)
            rows = np.arange(n)
            found = count.sum(1) > 0.5                # past the cuff there is no cloth; repeat the last row that has some
            usual = np.interp(rows, rows[found], table.sum(1)[found] / count.sum(1)[found])
            table = np.where(count > 1e-4, table / np.maximum(count, 1e-9), usual[:, None])
            if attempt == 3:
                break
            # Move the path to the middle of the cloth and measure again.
            theta = ((np.arange(turns) + 0.5) / turns - 0.5) * 2 * math.pi
            cx, cy = 2 * (table * np.cos(theta)).mean(1), 2 * (table * np.sin(theta)).mean(1)
            low, high = int(0.17 / step), n - int(0.05 / step)
            for c in (cx, cy):
                c[:low], c[high:] = c[low], c[high]
                soften(c, 12)
            path = soften(path + frame * cx[:, None] + np.cross(tangent, frame) * cy[:, None], 6)
        arc = np.concatenate([np.zeros((n, 1)), np.cumsum(table, axis=1) * 2 * math.pi / turns], axis=1)
        girth = arc[:, -1].copy()
        arc -= arc[:, turns // 2][:, None]
        left = np.linalg.norm(np.diff(path, axis=0), axis=1).sum() - 0.04 - np.arange(n) * (even[1] - even[0])  # still to go to the wrist
        # Three pattern repeats close up round the forearm; above the elbow the scale holds and the girth adds ribs.
        fit = 3 * KNIT_REPEAT[0] / girth
        bend = int(np.argmin(np.abs(left - np.linalg.norm(wrist - elbow))))
        fit[:bend] = fit[bend]
        arc *= soften(fit, 20)[:, None]
        print('KNIT', side, 'girth', np.round(girth[5::8], 3), 'scale', np.round(fit[5::8], 2))
        where = np.full(len(co), -1)
        where[mine] = np.arange(len(mine))
        loops = np.flatnonzero((where[corner] >= 0) & (where[corner[lead]] >= 0))
        k, ref = where[corner[loops]], where[corner[lead[loops]]]
        turn_by = angle[k] - np.round((angle[k] - angle[ref]) / (2 * math.pi)) * 2 * math.pi
        v = (turn_by / (2 * math.pi) + 0.5) * turns
        lap = np.floor(v / turns)
        v = v - lap * turns
        j = np.minimum(v.astype(int), turns - 1)
        g, i, f = v - j, u[k].astype(int), u[k] - u[k].astype(int)

        def look(c):
            return arc[i, c] * (1 - f) + arc[i + 1, c] * f
        across = look(j) * (1 - g) + look(j + 1) * g + lap * (look(turns) - look(0))
        togo = left[i] * (1 - f) + left[i + 1] * f
        out[loops] = np.stack([across, -togo, togo - 0.075], axis=1)
    mesh.attributes['sleeve_ribs'].data.foreach_set('vector', out.ravel())


def fill_upper_arms(sweater, rig, turns=24, steps=22):
    """Fill hollows along each upper sleeve, so it runs straight from the shoulder to the elbow."""
    mesh, world = sweater.data, sweater.matrix_world.copy()
    back = world.inverted()
    co = np.array([world @ v.co for v in mesh.vertices])
    names = {g.index: g.name for g in sweater.vertex_groups}
    for side in 'lr':
        shoulder, elbow = (np.array(rig.matrix_world @ rig.pose.bones[f'{n}_{side}'].head) for n in ('upperarm', 'lowerarm'))
        length = np.linalg.norm(elbow - shoulder)
        axis = (elbow - shoulder) / length
        ref = np.cross(axis, (1, 0, 0))
        ref /= np.linalg.norm(ref)
        other = np.cross(axis, ref)
        mine = np.array([v.index for v in mesh.vertices
                         if sum(g.weight for g in v.groups if names[g.group] == f'upperarm_{side}') > 0.35])
        rel = co[mine] - shoulder
        t = rel @ axis / length
        radial = rel - (rel @ axis)[:, None] * axis
        radius = np.linalg.norm(radial, axis=1)
        angle = (np.arctan2(radial @ other, radial @ ref) / (2 * math.pi) + 0.5) * turns
        # Average radius on a grid of (distance down the arm, angle round it).
        grid, count = np.zeros((steps, turns)), np.zeros((steps, turns))
        u = t * (steps - 1)
        ok = (u >= 0) & (u <= steps - 1)
        np.add.at(grid, (np.rint(u[ok]).astype(int), angle[ok].astype(int) % turns), radius[ok])
        np.add.at(count, (np.rint(u[ok]).astype(int), angle[ok].astype(int) % turns), 1)
        for _ in range(4):
            for g in (grid, count):
                g[:] = (np.roll(g, 1, 1) + 2 * g + np.roll(g, -1, 1)) / 4
                g[1:-1] = (g[:-2] + 2 * g[1:-1] + g[2:]) / 4
        grid /= np.maximum(count, 1e-9)
        # Stretch a string over each lengthwise profile; wherever the cloth is below it, lift it to the string.
        first, last = 2, steps - 2
        lift = np.zeros_like(grid)
        for k in range(turns):
            for i in range(first, last + 1):
                best = grid[i, k]
                for a in range(first, i):
                    for b in range(i + 1, last + 1):
                        best = max(best, grid[a, k] + (grid[b, k] - grid[a, k]) * (i - a) / (b - a))
                lift[i, k] = best - grid[i, k]
        for _ in range(2):
            lift = (np.roll(lift, 1, 1) + 2 * lift + np.roll(lift, -1, 1)) / 4
        print('ARM', side, 'deepest hollow filled', round(lift.max() * 1000, 1), 'mm')
        ui, ai = np.clip(u, 0, steps - 1.001), (angle - 0.5) % turns
        i, j = ui.astype(int), ai.astype(int) % turns
        f, g = ui - i, ai - np.floor(ai)
        j2 = (j + 1) % turns
        add = (lift[i, j] * (1 - g) + lift[i, j2] * g) * (1 - f) + (lift[i + 1, j] * (1 - g) + lift[i + 1, j2] * g) * f
        co[mine] += radial / np.maximum(radius, 1e-6)[:, None] * (add * ok)[:, None]
        for n in mine:
            mesh.vertices[n].co = back @ Vector(co[n])


def smooth_back(sweater, rounds=30):
    """Ease out the crease that the bent spine leaves straight across the back."""
    mesh, world = sweater.data, sweater.matrix_world.copy()
    co = np.array([world @ v.co for v in mesh.vertices])
    weight = np.array([smooth(0.21 - abs(c[0] - HIPS.x), 0.0, 0.05) * smooth(HIPS.y + 0.02 - c[1], 0.0, 0.06)
                       * smooth(c[2], HIPS.z + 0.16, HIPS.z + 0.24) * smooth(HIPS.z + 0.52 - c[2], 0.0, 0.08) for c in co])
    iron(mesh, world.inverted(), co, weight, rounds)


def smooth_legs(trousers, rounds=120):
    """Iron out the bunched cloth around the knees, and lightly down the shins, without thinning the legs."""
    mesh, world = trousers.data, trousers.matrix_world.copy()
    back = world.inverted()
    co = np.array([world @ v.co for v in mesh.vertices])
    weight = np.zeros(len(co))
    for i, c in enumerate(co):
        knee = min(KNEE.values(), key=lambda k: abs(k.x - c[0]))
        near = smooth(0.26 - (Vector(c) - knee).length, 0.0, 0.12)
        shin = 0.35 * smooth(knee.z - 0.05 - c[2], 0.0, 0.08) * smooth(c[2], 0.13, 0.20)
        weight[i] = max(near, shin)
    iron(mesh, back, co, weight, rounds)


# Folds where the trousers bend behind the knee, as (y, z) offsets from the knee joint seen from the side:
# three points on the fold, its depth and its half width in metres.
FOLDS = [
    (((-0.150, -0.150), (-0.050, -0.112), (0.046, -0.022)), 0.0130, 0.0085),
    (((-0.145, -0.172), (-0.070, -0.160), (0.022, -0.104)), 0.0115, 0.0070),
    (((-0.130, -0.205), (-0.080, -0.208), (-0.020, -0.180)), 0.0065, 0.0070),
    (((-0.150, -0.110), (-0.070, -0.060), (0.000, 0.000)), 0.0065, 0.0090),
    (((0.026, -0.110), (0.004, -0.250), (-0.050, -0.420)), 0.0060, 0.0130),
]


def crease_knees(mesh):
    """Press folds into the finished trousers, fanning out from the back of each knee towards the kneecap."""
    co = np.array([v.co for v in mesh.vertices])
    legs = {s: abs(co[:, 0] - KNEE[s].x) for s in KNEE}
    for s, other in (('l', 'r'), ('r', 'l')):
        knee, ankle = np.array(KNEE[s]), np.array(ANKLE[s])
        hip = knee + np.array((0, -0.40, -0.03))
        mine = np.where((legs[s] < legs[other]) & (co[:, 1] > knee[1] - 0.24))[0]
        c = co[mine]

        def nearest(a, b, pts):
            t = np.clip(((pts - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1)[:, None]
            return a + (b - a) * t
        middle = knee - np.array((0, 0.02, 0.055))      # centre of the bent leg, inside the cloth
        p1, p2 = nearest(hip, middle, c), nearest(middle, ankle, c)
        d1, d2 = np.linalg.norm(c - p1, axis=1), np.linalg.norm(c - p2, axis=1)
        out = c - np.where((d1 < d2)[:, None], p1, p2)
        out /= np.linalg.norm(out, axis=1)[:, None] + 1e-9
        push = np.zeros(len(c))
        for k, (points, depth, width) in enumerate(FOLDS):
            a, b, e = (np.array(q) + knee[1:] for q in points)
            t = np.linspace(0, 1, 41)[:, None]
            b = 2 * b - (a + e) / 2                     # so the curve passes through the middle point
            line = a * (1 - t) ** 2 + b * 2 * t * (1 - t) + e * t * t
            line[:, 1] += 0.002 * np.sin(t[:, 0] * 7 + k * 2 + (s == 'l'))
            best, side, along = np.full(len(c), 9.0), np.zeros(len(c)), np.zeros(len(c))
            for i in range(40):
                q, r = line[i], line[i + 1] - line[i]
                rel = c[:, 1:] - q
                f = np.clip(rel @ r / (r @ r), 0, 1)
                off = rel - f[:, None] * r
                d = np.linalg.norm(off, axis=1)
                hit = d < best
                best[hit], along[hit] = d[hit], ((i + f) / 40)[hit]
                side[hit] = np.sign(r[0] * off[:, 1] - r[1] * off[:, 0])[hit]
            fade = np.clip((1 - along) / 0.45, 0, 1) ** 0.8 * np.clip(along / 0.12 + 0.35, 0, 1)
            d = best * side / width
            # A sharp valley with a rounder roll of cloth above it than below.
            push += depth * fade * (-np.exp(-np.abs(d) ** 1.5) + 0.60 * np.exp(-((d - 2.4) / 1.5) ** 2) + 0.30 * np.exp(-((d + 2.4) / 1.5) ** 2))
        co[mine] = c + out * push[:, None]
    mesh.vertices.foreach_set('co', co.ravel())
    mesh.update()


def level_hem(sweater, trousers, rounds=40):
    """Settle the lower sweater: soften ripples and keep it lying just outside the trousers."""
    mesh, band = sweater.data, sweater.vertex_groups['band'].index
    weight = [next((g.weight for g in v.groups if g.group == band), 0.0) for v in mesh.vertices]
    near = {i: [] for i, w in enumerate(weight) if w}
    for e in mesh.edges:
        a, b = e.vertices
        if a in near:
            near[a].append(b)
        if b in near:
            near[b].append(a)
    count = {}
    for poly in mesh.polygons:
        for key in poly.edge_keys:
            count[key] = count.get(key, 0) + 1
    rim = {i for key, c in count.items() if c == 1 for i in key}
    under = BVHTree.FromPolygons([v.co for v in trousers.data.vertices], [tuple(f.vertices) for f in trousers.data.polygons])
    middle = sum((mesh.vertices[i].co for i in near), Vector()) / len(near)
    for _ in range(rounds):
        old = {i: mesh.vertices[i].co.copy() for i in near}
        for i, links in near.items():
            # The open edge is smoothed only along itself, so the band keeps its depth.
            use = [j for j in links if j in rim] if i in rim else links
            mean = sum((old.get(j, mesh.vertices[j].co) for j in use), Vector()) / max(len(use), 1)
            co = old[i].lerp(mean, 0.5 * weight[i]) if use else old[i]
            hit, normal, _, _ = under.find_nearest(co)
            if normal.dot(hit - middle) < 0:
                normal = -normal
            gap = (co - hit).dot(normal)
            if gap < 0.010 and (co - hit).length < 0.05:
                co = co + normal * (0.010 - gap)
            mesh.vertices[i].co = co


def drape(rig, body, garments, move=26, settle=14):
    """Simulate the clothes while the figure moves from the rest pose into the seat, then freeze them."""
    scene = bpy.context.scene
    final = {b.name: b.matrix_basis.copy() for b in rig.pose.bones}
    for bone in rig.pose.bones:
        bone.rotation_mode = 'QUATERNION'
        bone.matrix_basis = Matrix()
        bone.keyframe_insert('rotation_quaternion', frame=1)
        bone.matrix_basis = final[bone.name]
        bone.keyframe_insert('rotation_quaternion', frame=move)
    # The visible body is masked under the clothes, so collide with an unmasked copy.
    solid = body.copy()
    solid.data = body.data.copy()
    scene.collection.objects.link(solid)
    for mod in list(solid.modifiers):
        if mod.type == 'SUBSURF' or (mod.type == 'MASK' and mod.vertex_group != 'body'):
            solid.modifiers.remove(mod)
    for obj in (solid, body, *(g[0] for g in garments)):
        for mod in obj.modifiers:
            if mod.type == 'ARMATURE':
                mod.use_deform_preserve_volume = True
    solid.modifiers.new('Collision', 'COLLISION')
    solid.collision.thickness_outer = 0.004
    solid.collision.cloth_friction = 12
    solid.hide_render = True
    for obj, opts in garments:
        for mod in list(obj.modifiers):
            if mod.type != 'ARMATURE':
                obj.modifiers.remove(mod)
        pin = obj.vertex_groups.new(name='pin')
        for v in obj.data.vertices:
            pin.add([v.index], opts['pin'](v.co), 'REPLACE')
        cloth = obj.modifiers.new('Cloth', 'CLOTH')
        cs = cloth.settings
        cs.quality, cs.mass, cs.air_damping = 6, 0.25, 2
        cs.tension_stiffness = cs.compression_stiffness = opts['stretch']
        cs.shear_stiffness, cs.bending_stiffness = 6, opts['bend']
        cs.vertex_group_mass, cs.pin_stiffness = 'pin', 1
        cs.shrink_min = -opts['loose']
        if opts.get('hem'):
            band = obj.vertex_groups.new(name='band')
            low = min(v.co.z for v in obj.data.vertices)
            for v in obj.data.vertices:
                w = min(max((low + opts['hem'] + 0.02 - v.co.z) / 0.03, 0), 1)
                if abs(v.co.x) < 0.24 and w:
                    band.add([v.index], w, 'REPLACE')
        cloth.collision_settings.distance_min = 0.003
        cloth.collision_settings.collision_quality = 3
        cloth.collision_settings.use_self_collision = opts['self']
        cloth.collision_settings.self_distance_min = 0.003
        if opts['solid']:
            obj.modifiers.new('Collision', 'COLLISION')
            obj.collision.thickness_outer = 0.004
        cloth.point_cache.frame_start, cloth.point_cache.frame_end = 1, move + settle
    scene.frame_start, scene.frame_end = 1, move + settle
    for frame in range(1, move + settle + 1):
        scene.frame_set(frame)
    graph = bpy.context.evaluated_depsgraph_get()
    for obj, opts in garments:
        frozen = bpy.data.meshes.new_from_object(obj.evaluated_get(graph), depsgraph=graph)
        obj.modifiers.clear()
        obj.data = frozen
        for poly in frozen.polygons:
            poly.use_smooth = True
        sub = obj.modifiers.new('Smooth', 'SUBSURF')
        sub.levels = sub.render_levels = 2
        thick = obj.modifiers.new('Thickness', 'SOLIDIFY')
        thick.thickness, thick.offset = opts['thick'], 0
    bpy.data.objects.remove(solid)
    fill_seat(garments[1][0])
    flatten_underside(garments[1][0])
    smooth_legs(garments[1][0])
    smooth_elbows(garments[0][0], rig)
    fill_upper_arms(garments[0][0], rig)
    smooth_back(garments[0][0])
    level_hem(garments[0][0], garments[1][0])


def add_sideburns(body):
    """Extend the scalp area down in front of each ear, to about the middle of the ear."""
    mix = body.shape_key_add(name='sideburn_tmp', from_mix=True)
    co = [Vector(d.co) for d in mix.data]
    ears = body.vertex_groups['ears'].index
    scalp, skin = body.vertex_groups['scalp'], body.vertex_groups['body'].index
    pts = [co[v.index] for v in body.data.vertices if any(g.group == ears and g.weight > 0.5 for g in v.groups)]
    front, top, low = min(p.y for p in pts), max(p.z for p in pts), min(p.z for p in pts)
    for v in body.data.vertices:
        c, names = co[v.index], {g.group for g in v.groups}
        if (skin in names and ears not in names and abs(c.x) > 0.05
                and front - 0.020 < c.y < front + 0.004 and low + (top - low) * 0.42 < c.z < top + 0.025):
            scalp.add([v.index], 1.0, 'REPLACE')
    # Fill the nape down to one straight line, behind the ears.
    cut = low - NAPE_DROP
    for v in body.data.vertices:
        c = co[v.index]
        if skin in {g.group for g in v.groups} and c.y > front + 0.034 and abs(c.x) < 0.075 and cut - 0.012 < c.z < top:
            if ears not in {g.group for g in v.groups}:
                scalp.add([v.index], 1.0, 'REPLACE')
    body['nape_cut'] = cut
    body.shape_key_remove(mix)


def scalp_hair(body, rig, count, seed=4):
    """Straight dark hair: parted on his left, swept across to his right, longer sides, tapered nape."""
    rng = np.random.default_rng(seed)
    group = body.vertex_groups['scalp'].index
    mesh = body.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    world, spin = body.matrix_world, body.matrix_world.to_3x3()
    verts = [world @ v.co for v in mesh.vertices]
    normals = [(spin @ v.normal).normalized() for v in mesh.vertices]
    ids = {v.index for v in mesh.vertices if any(g.group == group and g.weight > 0.5 for g in v.groups)}
    all_tris = [tuple(t.vertices) for t in mesh.loop_triangles]
    tris = [t for t in all_tris if all(i in ids for i in t)]
    bvh = BVHTree.FromPolygons(verts, all_tris)
    pb = rig.pose.bones['head']
    turned = (rig.matrix_world @ pb.matrix).to_3x3() @ pb.bone.matrix_local.to_3x3().inverted()
    fwd = (turned @ Vector((0, -1, 0))).normalized()
    up = (turned @ Vector((0, 0, 1))).normalized()
    right = fwd.cross(up)
    pts = [verts[i] for i in ids]
    top = max(p.dot(up) for p in pts)
    low = top - 0.181
    pose_head = rig.matrix_world @ pb.matrix @ pb.bone.matrix_local.inverted()
    cut = (pose_head @ Vector((0, 0.05, body['nape_cut']))).dot(up)
    pts = [p for p in pts if p.dot(up) > low]
    centre = sum(pts, Vector()) / len(pts)
    crown = max(pts, key=lambda p: p.dot(up) - 0.55 * p.dot(fwd) + 0.1 * p.dot(right))
    print('HAIR', len(ids), len(tris), 'height', round(top - low, 3))
    area = np.array([(verts[b] - verts[a]).cross(verts[c] - verts[a]).length for a, b, c in tris])
    area /= area.sum()
    # Neighbouring strands share a clump, which gives readable locks.
    clumps = [verts[tris[i][0]] for i in rng.choice(len(tris), 1100, p=area)]
    kd = KDTree(len(clumps))
    for i, p in enumerate(clumps):
        kd.insert(p, i)
    kd.balance()
    clump_dir = rng.normal(0, 1, (len(clumps), 3))
    clump_len = rng.uniform(0.72, 1.18, len(clumps))
    clump_phase = rng.uniform(0, 2 * math.pi, len(clumps))
    clump_lift = rng.uniform(0.25, 1.0, len(clumps))
    steps = 11
    out = np.zeros((count, steps, 3), np.float32)
    for k, ti in enumerate(rng.choice(len(tris), count, p=area)):
        r1, r2 = rng.random(2)
        s = math.sqrt(r1)
        weights = (1 - s, s * (1 - r2), s * r2)
        root, nrm = Vector(), Vector()
        for v, f in zip(tris[ti], weights):
            root += verts[v] * f
            nrm += normals[v] * f
        nrm.normalize()
        h = (root.dot(up) - low) / (top - low)
        ci = kd.find(root)[1]
        rel = root - crown
        ahead = rel.dot(fwd)
        across = (root - centre).dot(right)
        top_part = smooth(h, 0.62, 0.84)
        front = smooth(ahead, -0.015, 0.035)
        side = smooth(abs(across), 0.045, 0.065) * (1 - top_part)
        mixw = top_part * front
        # Soft part: strands within a couple of centimetres of it can fall either way.
        over = smooth(across + rng.normal(0, 0.006), PART - 0.010, PART + 0.012)
        far = smooth(across, 0.0, 0.05)
        length = 0.012 + 0.014 * smooth(h, 0.0, 0.40) + top_part * (0.018 + 0.020 * mixw * over * (1 - 0.65 * far))
        if side > 0.5 and h < 0.62 and ahead > 0.02:
            length = min(length, 0.017)
        if h < 0.42 and ahead > 0.05:
            length = 0.008
        length *= (1 + (clump_len[ci] - 1) * 0.6) * rng.uniform(0.86, 1.06)
        # Top: across from the left part to his right, turning back at the temple so the forehead stays open.
        swept = right * 1.0 + fwd * (0.42 - 0.75 * far) - up * (0.05 + 0.45 * far)
        short_side = -right * 0.35 - fwd * 0.10 - up * 0.9
        fall = rel.normalized() * 0.45 - up * 1.0 - fwd * 0.10 * front
        flow = (swept * over + short_side * (1 - over)) * mixw + fall * (1 - mixw)
        flow += Vector(clump_dir[ci]) * (0.09 + 0.12 * top_part) + Vector(rng.normal(0, 0.035, 3))
        stray = 0.5 if rng.random() < 0.025 else 0.0
        taper = mixw * (0.35 + 0.65 * over)
        height = (0.6 + 0.4 * clump_lift[ci]) * rng.uniform(0.55, 1)
        pos = root.copy()
        line = cut + rng.normal(0, 0.0005)
        if root.dot(up) < line + 0.0015:
            out[k] = root - nrm * 0.004  # below the hairline: bury it
            continue
        for j in range(steps):
            out[k, j] = pos
            f = j / (steps - 1)
            nn = bvh.find_nearest(pos)[1]
            if nn.dot(nrm) < 0:
                nn = -nn
            d = (flow - nn * flow.dot(nn)).normalized()
            d += nn * ((0.13 + 0.50 * taper + stray) * (1 - f) ** 1.5 - 0.05 * f)
            wave = math.sin(2 * math.pi * f * length / 0.030 + clump_phase[ci])
            d += nn.cross(d) * ((0.06 + 0.20 * taper) * wave)
            pull = (clumps[ci] - root) * (0.40 * f / max(length, 0.02))
            d = (d.normalized() + pull - nn * pull.dot(nn)).normalized()
            pos = pos + d * (length / (steps - 1))
            if pos.dot(up) < line:  # clipped square at the nape
                pos = pos + up * (line - pos.dot(up)) + nn * 0.00002 * j
                out[k, j + 1:] = pos
                break
            near = bvh.find_nearest(pos)[0]
            floor = 0.0010 + (0.0065 * smooth(h, 0.05, 0.6) + 0.0115 * taper) * min(f * 3, 1) * height
            if (pos - near).dot(nn) < floor:
                pos = near + nn * floor
    hair = bpy.data.hair_curves.new('Hair')
    hair.add_curves([steps] * count)
    hair.attributes['position'].data.foreach_set('vector', out.ravel())
    radius = np.tile(np.linspace(1, 0.35, steps) * 0.000048, count).astype(np.float32)
    attr = hair.attributes.get('radius') or hair.attributes.new('radius', 'FLOAT', 'POINT')
    attr.data.foreach_set('value', radius)
    obj = bpy.data.objects.new('Hair', hair)
    bpy.context.scene.collection.objects.link(obj)
    hair.materials.append(hair_material())
    return obj


# ---------- collar and glasses ----------
def collar(rig, sweater):
    """Ribbed quarter-zip collar: stands up round the neck, then folds over outwards."""
    p = Poser(rig)
    base, top = p.head('neck_01'), p.head('head')
    axis = (top - base).normalized()
    front = (Vector((0, 1, 0)) - axis * axis.y).normalized()
    side = front.cross(axis)
    base = base - front * 0.010 - axis * 0.006
    graph = bpy.context.evaluated_depsgraph_get()
    knit = BVHTree.FromObject(sweater, graph)
    to_local = sweater.matrix_world.inverted()
    stand = [(0.0625, -0.030), (0.0605, -0.012), (0.0600, 0.004), (0.0610, 0.015), (0.0635, 0.0205)]
    gap, steps, flap = math.radians(24), 120, 8
    folds, lands, columns = [], [], []
    for i in range(steps + 1):
        a = gap + (2 * math.pi - 2 * gap) * i / steps
        out = front * math.cos(a) * 1.05 + side * math.sin(a)
        drop = axis * (-0.026 * max(math.cos(a), 0) ** 1.5)
        columns.append([base + out * r + axis * h + drop for r, h in stand])
        folds.append((columns[-1][-1], out))
        aim = base + out * 0.088 - axis * 0.022 + drop
        near, normal, _, _ = knit.find_nearest(to_local @ aim)
        near, normal = sweater.matrix_world @ near, (sweater.matrix_world.to_3x3() @ normal).normalized()
        lands.append(near + (normal if normal.dot(out + axis) > 0 else -normal) * 0.0095)
    for _ in range(90):
        lands = [lands[0]] + [lands[i] * 0.5 + (lands[i - 1] + lands[i + 1]) * 0.25 for i in range(1, steps)] + [lands[-1]]
    for i, (fold, out) in enumerate(folds):
        bend = fold + out * 0.015 + axis * 0.002
        for k in range(1, flap + 1):
            t = k / flap
            columns[i].append(fold * (1 - t) ** 2 + bend * (2 * t * (1 - t)) + lands[i] * t * t)
    # Tuck the sweater's own neckband in, so it can't show through the collar.
    for v in sweater.data.vertices:
        rel = sweater.matrix_world @ v.co - base
        up = rel.dot(axis)
        out = rel - axis * up
        if up > -0.030 and out.length < 0.092:
            v.co = to_local @ (base + axis * (up - 0.006) + out * 0.88)
    rows = len(stand) + flap
    verts, coords = [], []
    for j in range(rows):
        for i in range(steps + 1):
            a = gap + (2 * math.pi - 2 * gap) * i / steps
            verts.append(columns[i][j])
            coords.append((a * 0.082, j * 0.005, -1))
    row = steps + 1
    faces = [(j * row + i, j * row + i + 1, (j + 1) * row + i + 1, (j + 1) * row + i)
             for j in range(rows - 1) for i in range(steps)]
    obj = mesh_object('Collar', verts, faces, knit_material('Rib knit', ribbed_only=True))
    attr = obj.data.attributes.new('ribs', 'FLOAT_VECTOR', 'POINT')
    for i, c in enumerate(coords):
        attr.data[i].vector = c
    sub = obj.modifiers.new('Smooth', 'SUBSURF')
    sub.levels = sub.render_levels = 1
    thick = obj.modifiers.new('Thickness', 'SOLIDIFY')
    thick.thickness, thick.offset = 0.0024, 0
    return obj


def face_masks(body):
    """Per-vertex masks for lips, a light beard shadow and the hands, placed from the fitted body."""
    mix = body.shape_key_add(name='face_masks_tmp', from_mix=True)
    co = [Vector(d.co) for d in mix.data]
    groups = {g.name: g.index for g in body.vertex_groups}

    def members(name):
        return [v.index for v in body.data.vertices if any(g.group == groups[name] and g.weight > 0.5 for g in v.groups)]

    lips, ears = members('lips'), members('ears')
    mouth = sum((co[i] for i in lips), Vector()) / len(lips)
    lip_top = max(co[i].z for i in lips)
    ear_low, ear_y = min(co[i].z for i in ears), sum(co[i].y for i in ears) / len(ears)
    lip_set, ear_set = set(lips), set(ears)
    hands = body.data.attributes.new('hand_mask', 'FLOAT', 'POINT')
    skin = [i for i in members('body')]
    reach = max(abs(co[i].x) for i in skin)  # fingertips, arms out in the rest pose
    for i in skin:
        hands.data[i].value = smooth(abs(co[i].x), reach - 0.24, reach - 0.18)
    lip_mask = body.data.attributes.new('lip_mask', 'FLOAT', 'POINT')
    beard = body.data.attributes.new('beard_mask', 'FLOAT', 'POINT')
    for i, c in enumerate(co):
        if i in lip_set:
            lip_mask.data[i].value = 1 if c.z < mouth.z else 0.3
        if i in lip_set or i in ear_set or c.z < mouth.z - 0.085 or c.z > ear_low + 0.03:
            continue
        # The beard line runs from the bottom of the ear to just above the lip.
        t = min(max((c.y - ear_y) / (mouth.y - ear_y), 0), 1)
        line = (ear_low + 0.012) * (1 - t) + (lip_top + 0.010) * t - 0.020 * math.sin(math.pi * t)
        upper = min(max((line - c.z) / 0.012, 0), 1)
        lower = min(max((c.z - (mouth.z - 0.085)) / 0.03, 0), 1)
        back = min(max((ear_y - 0.004 - c.y) / 0.015, 0), 1)
        beard.data[i].value = upper * lower * back
    # Feather the lip edge into the surrounding skin.
    near = {i: [] for i in range(len(co))}
    for e in body.data.edges:
        a, b = e.vertices
        near[a].append(b)
        near[b].append(a)
    old = [d.value for d in lip_mask.data]
    for i, links in near.items():
        if links and (old[i] or any(old[j] for j in links)):
            lip_mask.data[i].value = 0.5 * old[i] + 0.5 * sum(old[j] for j in links) / len(links)
    body.shape_key_remove(mix)


def round_glasses(obj):
    """Keep the fitted temples, swap the rectangular front for round rims and clear lenses."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    head = obj.vertex_groups['head'].index if 'head' in obj.vertex_groups else obj.vertex_groups.new(name='head').index
    face_y = min(v.co.y for v in bm.verts)
    # Follow the fitted temples back to the ears, then rebuild them thicker.
    arms = {}
    for sx in (-1, 1):
        old = [v.co.copy() for v in bm.verts if v.co.x * sx > 0.0655 or (v.co.y > face_y + 0.02 and v.co.x * sx > 0)]
        y0, y1 = min(c.y for c in old), max(c.y for c in old)
        path = []
        for k in range(1, 9):
            near = [c for c in old if abs(c.y - (y0 + (y1 - y0) * k / 8)) < (y1 - y0) / 14]
            if near:
                path.append(sum(near, Vector()) / len(near))
        arms[sx] = path
    front = [v for v in bm.verts if v.co.y < face_y + 0.0125 and abs(v.co.x) < 0.0655]
    mid_z = sum(v.co.z for v in front) / len(front) - 0.003
    bmesh.ops.delete(bm, geom=list(bm.verts), context='VERTS')
    deform = bm.verts.layers.deform.verify()

    def rim(cx, segs=96, sides=14):
        """Rounded-square lens rim, wider at the top with a heavier brow line."""
        rows = []
        for i in range(segs):
            a = 2 * math.pi * i / segs
            c, d = math.cos(a), math.sin(a)
            x = math.copysign(abs(c) ** (2 / 2.7), c) * (0.0252 + 0.0012 * d)
            z = math.copysign(abs(d) ** (2 / 2.7), d) * 0.0212
            wide = 0.0019 + 0.0010 * max(d, 0)
            rows.append([bm.verts.new((cx + x + wide * math.cos(b) * c, face_y + 0.004 + 0.0021 * math.sin(b),
                                       mid_z - 0.001 + z + wide * math.cos(b) * d))
                         for b in (2 * math.pi * k / sides for k in range(sides))])
        for i in range(segs):
            for k in range(sides):
                a, b = rows[i], rows[(i + 1) % segs]
                bm.faces.new((a[k], b[k], b[(k + 1) % sides], a[(k + 1) % sides]))
        return [v for r_ in rows for v in r_]

    def bar(a, b, r):
        out = bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=r, radius2=r, depth=(b - a).length)['verts']
        spin = (b - a).to_track_quat('Z', 'Y').to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=Matrix.Translation((a + b) / 2) @ spin, verts=out)
        return out

    def temple(path):
        rows = []
        for i, c in enumerate(path):
            t = i / (len(path) - 1)
            hx, hz = 0.0014 + 0.0002 * t, 0.0027 - 0.0008 * math.sin(math.pi * min(t * 1.2, 1))
            rows.append([bm.verts.new((c.x + hx * math.cos(a), c.y, c.z + hz * math.sin(a)))
                         for a in (2 * math.pi * k / 12 for k in range(12))])
        for a, b in zip(rows, rows[1:]):
            for k in range(12):
                bm.faces.new((a[k], b[k], b[(k + 1) % 12], a[(k + 1) % 12]))
        bm.faces.new(rows[0])
        bm.faces.new(rows[-1])
        return [v for r_ in rows for v in r_]

    new, y = [], face_y + 0.004
    for sx in (-1, 1):
        new += rim(sx * 0.0358)
        hinge = Vector((sx * 0.0705, y + 0.003, mid_z + 0.0115))
        new += bar(Vector((sx * 0.0585, y, mid_z + 0.0125)), hinge, 0.0032)
        new += temple([hinge] + [hinge.lerp(arms[sx][4], t) for t in (0.25, 0.5, 0.75)] + arms[sx][4:])
    bridge = [Vector((0.0112 * math.sin(t), y - 0.001 * math.cos(t), mid_z + 0.0065 + 0.0045 * math.cos(t)))
              for t in (math.pi / 2 * k / 7 for k in range(-7, 8))]
    for a, b in zip(bridge, bridge[1:]):
        new += bar(a, b, 0.0022)
    for v in new:
        v[deform][head] = 1.0
    bm.to_mesh(obj.data)
    bm.free()


# ---------- build ----------
def build(hair_count=80000):
    human, targets = mpfb('HumanService'), mpfb('TargetService')
    macro = targets.get_default_macro_info_dict()
    macro.update(MACRO)
    body = human.create_human(macro_detail_dict=macro)
    target_dir = mpfb('LocationService').get_mpfb_data('targets')
    for name, weight in FACE.items():
        for full in ([name] if '/x-' not in name else [name.replace('/x-', '/l-'), name.replace('/x-', '/r-')]):
            targets.load_target(body, os.path.join(target_dir, full + '.target.gz'), weight=weight, name=full.split('/')[1])
    rig = human.add_builtin_rig(body, 'game_engine')
    root = mpfb('LocationService').get_user_data()
    parts = {}
    for key, name in CLOTHES.items():
        parts[key] = human.add_mhclo_asset(os.path.join(root, 'clothes', name, f'{name}.mhclo'), body, subdiv_levels=2)
    for kind, name in (('Eyebrows', BROWS), ('Eyes', 'high-poly')):
        path = os.path.join(root, kind.lower(), name, f'{name}.mhclo')
        parts[kind.lower()] = human.add_mhclo_asset(path, body, asset_type=kind)
    rig.scale = [HEIGHT / rig.data.bones['head'].tail_local.z * 0.985] * 3
    rig.rotation_euler = (0, 0, math.pi)
    bpy.context.view_layer.update()

    add_sideburns(body)
    mask = body.data.attributes.new('scalp_mask', 'FLOAT', 'POINT')
    scalp = body.vertex_groups['scalp'].index
    fitted = body.shape_key_add(name='nape_tmp', from_mix=True)
    low_nape = {i for i, d in enumerate(fitted.data) if d.co.z < body['nape_cut'] + 0.004}
    body.shape_key_remove(fitted)
    for v in body.data.vertices:
        below = v.index in low_nape
        mask.data[v.index].value = 0.0 if below else max((g.weight for g in v.groups if g.group == scalp), default=0.0)
    face_masks(body)
    body.data.materials.clear()
    body.data.materials.append(skin_material(
        os.path.join(root, 'skins', 'young_caucasian_male2', 'young_lightskinned_male_diffuse2.png')))
    sub = body.modifiers.new('Smooth', 'SUBSURF')
    sub.levels = sub.render_levels = 2
    plain_hem(parts['sweater'])
    for key in ('sweater', 'trousers'):
        reshape(parts[key], key, rig)
        rib_coords(parts[key], rig)
    trouser_dir = os.path.join(root, 'clothes', CLOTHES['trousers'])
    normal_map = next((os.path.join(trouser_dir, f) for f in os.listdir(trouser_dir) if 'NRM' in f.upper()), None)
    for key, mat in (('sweater', knit_material()), ('trousers', twill_material(normal_map)),
                     ('shoes', shoe_material(os.path.join(root, 'clothes', CLOTHES['shoes'], 'tennisshoes.png'))),
                     ('glasses', tortoise_material())):
        parts[key].data.materials.clear()
        parts[key].data.materials.append(mat)
    round_glasses(parts['glasses'])
    pose(rig)
    neck, waist = rig.data.bones['neck_01'].head_local.z, rig.data.bones['pelvis'].tail_local.z
    wrist = abs(rig.data.bones['hand_l'].head_local.x)
    drape(rig, body, [
        (parts['sweater'], {'hem': 0.16, 'stretch': 12, 'bend': 1.6, 'loose': 0.015, 'self': True, 'solid': False, 'thick': 0.004,
                            'pin': lambda co: 1.0 if co.z > neck - 0.02 or abs(co.x) > wrist - 0.02 else 0.0}),
        (parts['trousers'], {'stretch': 18, 'bend': 0.6, 'loose': 0.03, 'self': False, 'solid': True, 'thick': 0.0022,
                             'pin': lambda co: 1.0 if co.z > waist - 0.01 else 0.0}),
    ])
    parts['collar'] = collar(rig, parts['sweater'])
    return {'rig': rig, 'body': body, 'hair': scalp_hair(body, rig, hair_count), **parts}


def main():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    parts = build()
    # Freeze everything in world space so scene.py can simply append it.
    graph = bpy.context.evaluated_depsgraph_get()
    for key, obj in parts.items():
        if obj.type == 'MESH':
            mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph), depsgraph=graph)
            mesh.transform(obj.matrix_world)
            obj.modifiers.clear()
            obj.data = mesh
            if key == 'sweater':
                rig = parts['rig']
                knit_sleeves(mesh, {s: [rig.matrix_world @ rig.pose.bones[f'{b}_{s}'].head for b in ('upperarm', 'lowerarm', 'hand')]
                                    for s in 'lr'})
            if key == 'trousers':
                crease_knees(mesh)
        if key != 'rig':
            obj.parent = None
            obj.matrix_world = Matrix()
            obj.name = f'Person {key}'
    bpy.data.objects.remove(parts['rig'])
    keep = {o for o in bpy.data.objects if o.name.startswith('Person ')}
    bpy.data.libraries.write(os.path.join(ASSETS, 'person.blend'), keep, compress=True)


if __name__ == '__main__':
    main()
