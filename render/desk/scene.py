"""The whole desk scene, built from code and rendered with Cycles.

Run from the repo root (person.blend must exist, see person.py):
  blender -b -P render/desk/scene.py -- [--out FILE] [--width 3840] [--samples 256] [--crop x0,y0,x1,y1] [--part NAME]

World: metres, origin at the desk's front-right corner on the floor, X right along the desk, Y towards
the back, Z up. The camera is solved from the current homepage video, so the two line up.
"""
import argparse
import math
import os
import random
import sys
import time

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from common import Nodes, bevel, box, lathe, link, mesh_object, slab, srgb, surface, tube  # noqa: E402

ASSETS = os.path.join(HERE, 'assets')

# ---------- settings ----------
CAMERA = {'yaw': -0.80359, 'elevation': 0.573202, 'distance': 15.3914,
          'target': (-1.17918, 0.187413, 0.4), 'focal_px': 14071.21, 'width_px': 3840}
SUN = {'travel': (-1.1, -0.5, -1.15), 'strength': 5.2, 'colour': '#ffebc0', 'softness': 2.0}
FLOOR_SUN = {'strength': 4.9, 'colour': '#faedb4'}   # a second sun, same direction, that lights only the marble
SKY = {'colour': '#dde6e6', 'strength': 0.51}
FILL = {'colour': '#e9e8e4', 'watts': 2.9, 'from': (-0.30, -1.35, 0.62), 'to': (-0.50, 0.40, 0.12), 'size': (1.0, 0.6), 'spread': 95}   # lifts the shade under the desk
CHAIR_FILL = {'colour': '#fbeee6', 'watts': 14.5, 'from': (0.15, -2.1, 0.45), 'to': (-0.85, -0.40, 0.60), 'size': (1.6, 1.0),
              'lights': ('White leather', 'Cable knit', 'Rib knit', 'Olive twill', 'Sneaker')}   # evens out the chair's back; only these materials get it
MARBLE = {'contrast': 1.2, 'tint': (1.16, 1.035, 0.99), 'span': 0.7437,
          'bounce': (1.5, (1.0, 0.98, 0.92))}   # tint: linear multiplier; bounce: contrast and tint as other objects see it; span: share of the frame's width the marble photo fills
EXPOSURE = -0.22
FACE_TINT = (0.94, 0.88, 1.10)               # linear multiplier that brings the face to the hands' brown
# Paint colours, before light and tone mapping: each is set so that the *rendered* colour lands on the palette
# (sweater #51553F, trousers #4A3F33, chair #D0C3AF, desk and speakers #C0AF95, mat #7B6B54).
PAINT = {
    'desk': '#afa697',
    'speaker': '#a29988',
    'chair': '#bdb7a6',
    'mat': '#635d55',
    'key case': '#ddd5c8',
    'key': '#e9e1d4',
    'key accent': '#d8d0c3',
    'mouse': '#f6efda',
    'shoe': '#fbf5e9',
    'sweater': '#4a5a50',
    'trousers': '#4f4b45',
}
DESK_W, DESK_D, DESK_H = 1.49, 0.563, 0.75
CHAIR = Vector((-0.845, -0.310, 0))


# ---------- floor ----------
def marble_material():
    """The site's marble photo, projected from the camera so its veins fall where they do on the page.

    Past the photo's left and right edges the stone carries on with other parts of the same photo.
    """
    mat = bpy.data.materials.new('Marble')
    n = Nodes(mat)
    cam = n.add('ShaderNodeSeparateXYZ', {0: n.add('ShaderNodeTexCoord').outputs['Camera']})
    zoom = CAMERA['focal_px'] / CAMERA['width_px']
    depth = n.math('ABSOLUTE', cam.outputs[2])
    x = n.math('DIVIDE', n.math('MULTIPLY', n.math('DIVIDE', cam.outputs[0], depth), zoom), MARBLE['span'])       # -0.5..0.5 over the photo
    y = n.math('MULTIPLY', n.math('DIVIDE', cam.outputs[1], depth), zoom * 16 / 9)
    photo = bpy.data.images.load(os.path.join(ASSETS, 'generated', 'marble.png'))

    def look(u, v):
        vec = n.add('ShaderNodeCombineXYZ', {0: u, 1: v}).outputs[0]
        return n.add('ShaderNodeTexImage', {'Vector': vec}, image=photo, interpolation='Cubic', extension='MIRROR').outputs[0]
    main = look(n.math('ADD', x, 0.5), n.math('ADD', y, 0.5))
    # Beyond the edges: other parts of the photo, turned over, and different ones on each side.
    flipped = n.math('SUBTRACT', 0.5, y)
    other = n.mix(n.math('GREATER_THAN', x, 0.0), look(n.math('ADD', x, 1.02), flipped), look(n.math('SUBTRACT', x, 0.35), flipped))
    wobble = n.add('ShaderNodeTexNoise', {'Vector': n.add('ShaderNodeCombineXYZ', {0: x, 1: y}).outputs[0], 'Scale': 7.0, 'Detail': 4.0}).outputs[0]
    edge = n.math('ADD', n.math('ABSOLUTE', x), n.math('MULTIPLY', n.math('SUBTRACT', wobble, 0.5), 0.10))
    outside = n.add('ShaderNodeMapRange', {'Value': edge, 'From Min': 0.40, 'From Max': 0.475}, interpolation_type='SMOOTHSTEP').outputs[0]
    colour = n.mix(outside, main, other)
    # The photo is already softly lit, so deepen it a little before the scene's own light goes on top.
    # Scaling by brightness keeps the veins grey, where a plain gamma would turn them brown.
    light = n.add('ShaderNodeRGBToBW', {0: colour}).outputs[0]

    def grade(contrast, tint):
        deepen = n.math('POWER', light, contrast - 1)
        return n.mix(1.0, n.add('ShaderNodeVectorMath', {0: colour, 'Scale': deepen}, operation='SCALE').outputs[0], (*tint, 1), 'MULTIPLY')
    # The camera sees the pale stone; light bouncing off it sees a deeper one, so the floor does not
    # wash out the desk's side panel, the chair and the screen.
    seen = n.add('ShaderNodeLightPath').outputs['Is Camera Ray']
    colour = n.mix(seen, grade(*MARBLE['bounce']), grade(MARBLE['contrast'], MARBLE['tint']))
    pos = n.add('ShaderNodeTexCoord').outputs['Object']
    smudge = n.add('ShaderNodeTexNoise', {'Vector': pos, 'Scale': 2.6, 'Detail': 6.0}).outputs[0]
    rough = n.math('ADD', 0.10, n.math('MULTIPLY', smudge, 0.18))
    n.output(n.add('ShaderNodeBsdfPrincipled', {
        'Base Color': colour, 'Roughness': rough, 'Specular IOR Level': 0.5,
        'Subsurface Weight': 0.08, 'Subsurface Scale': 0.01, 'Subsurface Radius': (1, 0.9, 0.8)}))
    return mat


def floor():
    s = 40
    mesh_object('Floor', [(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [(0, 1, 2, 3)], marble_material(), smooth=False)


# ---------- desk ----------
def desk():
    """Waterfall desk: one lacquered shell of top and two legs, with a set-back modesty panel."""
    mat = surface('Desk lacquer', PAINT['desk'], rough=0.36, bump=0.05, bump_scale=260, vary=0.035, Coat_Weight=0.12, Coat_Roughness=0.25)
    t, w, d, h = 0.040, DESK_W, DESK_D, DESK_H
    outline = [(-w, 0), (-w, h), (0, h), (0, 0), (-t, 0), (-t, h - t), (-w + t, h - t), (-w + t, 0)]
    verts = [(x, 0, z) for x, z in outline] + [(x, d, z) for x, z in outline]
    quads = [(0, 1, 6, 7), (1, 2, 5, 6), (2, 3, 4, 5)]
    faces = [tuple(q) for q in quads] + [tuple(8 + i for i in reversed(q)) for q in quads]
    faces += [(i, 8 + i, 8 + (i + 1) % 8, (i + 1) % 8) for i in range(8)]
    obj = mesh_object('Desk', verts, faces, mat)
    bevel(obj, 0.0035, 4)
    box('Desk panel', (-w + t + 0.0005, d - 0.075, 0.0), (-t - 0.0005, d - 0.055, h - t - 0.0005), mat, 0.0015)


# ---------- chair ----------
def leather_material():
    mat = bpy.data.materials.new('White leather')
    n = Nodes(mat)
    pos = n.add('ShaderNodeTexCoord').outputs['Object']
    grain = n.add('ShaderNodeTexVoronoi', {'Vector': pos, 'Scale': 420.0}, feature='SMOOTH_F1').outputs['Distance']
    crease = n.add('ShaderNodeTexNoise', {'Vector': pos, 'Scale': 15.0, 'Detail': 7.0, 'Roughness': 0.6, 'Distortion': 1.8}).outputs[0]
    wear = n.add('ShaderNodeTexNoise', {'Vector': pos, 'Scale': 6.0, 'Detail': 5.0}).outputs[0]
    fine = n.add('ShaderNodeBump', {'Height': grain, 'Strength': 0.30, 'Distance': 0.0008}).outputs[0]
    normal = n.add('ShaderNodeBump', {'Height': crease, 'Strength': 0.28, 'Distance': 0.006, 'Normal': fine}).outputs[0]
    n.output(n.add('ShaderNodeBsdfPrincipled', {
        'Base Color': n.mix(n.math('MULTIPLY', wear, 0.4), srgb(PAINT['chair']), srgb('#c7bfaf')),
        'Roughness': n.math('ADD', 0.36, n.math('MULTIPLY', wear, 0.16)), 'Specular IOR Level': 0.45,
        'Subsurface Weight': 0.06, 'Subsurface Scale': 0.004, 'Normal': normal}))
    return mat


def smooth(x, low, high):
    t = min(max((x - low) / (high - low), 0), 1)
    return t * t * (3 - 2 * t)


def round_corner(x, z, hx, hz, radius):
    """Bend a rectangle's square corner into a quarter circle."""
    dx, dz = (abs(x) - (hx - radius)) / radius, (abs(z) - (hz - radius)) / radius
    if dx > 0 and dz > 0:
        k = max(dx, dz) / math.hypot(dx, dz)
        return math.copysign(hx - radius + dx * k * radius, x), math.copysign(hz - radius + dz * k * radius, z)
    return x, z


def cushion(name, size, mat, puff=0.0, roundness=0.03, location=(0, 0, 0), rotation=(0, 0, 0), shape=None, seam=True, outline=None, parent=None):
    """Upholstered block: rounded edges, crowned faces, and piping around the side seam.

    outline gives (top, bottom) corner radii for a panel seen from the front.

    size is (width, depth, height); shape(x, y, z) may bend the finished form.
    """
    hx, hy, hz = (s / 2 for s in size)
    r = min(roundness, hx, hy, hz)
    nu, nv, nw = 28, 28, 14
    verts, index, faces = [], {}, []

    def place(u, v, w):
        p = Vector((u * hx, v * hy, w * hz))
        core = Vector([max(-lim + r, min(lim - r, c)) for c, lim in zip(p, (hx, hy, hz))])
        if outline:
            big = outline[0] if p.z > 0 else outline[1]
            x, z = round_corner(p.x, p.z, hx, hz, big)
            a, c = max(-(hx - big), min(hx - big, x)), max(-(hz - big), min(hz - big, z))
            away = math.hypot(x - a, z - c)
            k = min(1, (big - r) / away) if away else 1
            p.x, p.z, core.x, core.z = x, z, a + (x - a) * k, c + (z - c) * k
        out = p - core
        if out.length > 1e-9:
            p = core + out.normalized() * r
        if puff:
            p.z += math.copysign(1, w) * puff * abs(w) ** 3 * (1 - u ** 4) * (1 - v ** 4)
            p.y += math.copysign(1, v) * puff * 0.5 * abs(v) ** 3 * (1 - u ** 4) * (1 - w ** 4)
            p.x += math.copysign(1, u) * puff * 0.5 * abs(u) ** 3 * (1 - v ** 4) * (1 - w ** 4)
        return shape(p) if shape else p

    def vertex(u, v, w):
        key = (round(u, 5), round(v, 5), round(w, 5))
        if key not in index:
            index[key] = len(verts)
            verts.append(place(*key))
        return index[key]

    def ease(i, count):
        # Finer steps near the edges, where the rounding is.
        return math.sin((i / count - 0.5) * math.pi)

    for axis, (a, b) in enumerate(((nv, nw), (nu, nw), (nu, nv))):
        for sign in (-1, 1):
            for i in range(a):
                for j in range(b):
                    quad = []
                    for di, dj in ((0, 0), (1, 0), (1, 1), (0, 1)):
                        c = [ease(i + di, a), ease(j + dj, b)]
                        c.insert(axis, sign)
                        quad.append(vertex(*c))
                    flip = (sign > 0) == (axis == 1)
                    faces.append(tuple(reversed(quad)) if flip else tuple(quad))
    obj = mesh_object(name, [tuple(v) for v in verts], faces, mat, parent=parent)
    obj.location, obj.rotation_euler = location, rotation
    sub = obj.modifiers.new('Smooth', 'SUBSURF')
    sub.levels = sub.render_levels = 1
    if seam:
        for w in ((0.62,) if seam is True else seam):
            ring = []
            for u, v in [(ease(i, 20), -1) for i in range(20)] + [(1, ease(i, 20)) for i in range(20)] \
                    + [(-ease(i, 20), 1) for i in range(20)] + [(-1, -ease(i, 20)) for i in range(20)]:
                ring.append(place(u, v, w))
            pipe = tube(name + ' piping', ring, 0.0026, mat, parent=obj)
            pipe.data.splines[0].use_cyclic_u = True
    return obj


def tub(mat, parent):
    """Seat base and both arms as one upholstered U, open at the top. Its back end slides inside the back shell."""
    rear, front, half = -0.195, 0.232, 0.031      # half is half the wall thickness
    corner, top = 0.055, 0.605
    rows = []
    count = 40
    for i in range(count + 1):
        t = i / count
        y = rear + (front - rear) * (0.5 - 0.5 * math.cos(math.pi * t))
        end = min((y - rear) / 0.030, (front - y) / 0.030, 1)
        thick = half * math.sqrt(max(0, 1 - (1 - end) ** 2))
        outer = 0.202 + 0.081 * smooth(y, -0.17, 0.03) - half                 # wall centre line; the back end passes inside the shell
        low = 0.385 + half                                                     # flat underside, so the side panels stay deep to the front
        path = [(outer, top - (top - low - corner) * k / 12) for k in range(13)]
        path += [(outer - corner * (1 - math.cos(a)), low + corner * (1 - math.sin(a))) for a in (math.pi / 2 * k / 10 for k in range(1, 11))]
        path += [((outer - corner) * (1 - k / 8), low) for k in range(1, 9)]
        path += [(-x, z) for x, z in reversed(path[:-1])]
        skins = ([], [])
        for k, (x, z) in enumerate(path):
            (xa, za), (xb, zb) = path[max(k - 1, 0)], path[min(k + 1, len(path) - 1)]
            d = math.hypot(xb - xa, zb - za)
            nx, nz = -(zb - za) / d, (xb - xa) / d
            skins[0].append((x + nx * thick, y, z + nz * thick))
            skins[1].append((x - nx * thick, y, z - nz * thick))
        rows.append(skins[0] + skins[1][::-1])
    m = len(rows[0])
    verts = [v for row in rows for v in row]
    faces = [(j * m + k, j * m + (k + 1) % m, (j + 1) * m + (k + 1) % m, (j + 1) * m + k) for j in range(count) for k in range(m)]
    obj = mesh_object('Seat tub', verts, faces, mat, parent=parent)
    sub = obj.modifiers.new('Smooth', 'SUBSURF')
    sub.levels = sub.render_levels = 1


def bolster(side, mat, parent):
    """Arm pad: one smooth roll with a full round nose at the back and a tighter one at the front."""
    rear, front, wide, high = -0.166, 0.224, 0.049, 0.043
    rows, count, ring = [], 56, 48
    for i in range(1, count):
        y = rear + (front - rear) * (0.5 - 0.5 * math.cos(math.pi * i / count))
        back, tip = min(max((rear + 0.060 - y) / 0.060, 0), 1), min(max((y - front + 0.026) / 0.026, 0), 1)
        sx = math.sqrt(1 - back ** 2) * (1 - 0.45 * (1 - math.sqrt(1 - tip ** 2)))
        sz = (1 - back ** 3) ** (1 / 3) * (1 - 0.60 * (1 - math.sqrt(1 - tip ** 2)))
        middle = side * (0.238 + 0.012 * smooth(y, -0.16, 0.04))
        rows.append([(middle + sx * wide * math.copysign(abs(math.cos(a)) ** 0.78, math.cos(a)), y,
                      0.628 + sz * high * math.copysign(abs(math.sin(a)) ** 0.78, math.sin(a)))
                     for a in (2 * math.pi * k / ring for k in range(ring))])
    verts = [v for row in rows for v in row]
    faces = [(j * ring + k, (j + 1) * ring + k, (j + 1) * ring + (k + 1) % ring, j * ring + (k + 1) % ring)
             for j in range(len(rows) - 1) for k in range(ring)]
    faces += [tuple(range(ring)), tuple(reversed(range(len(verts) - ring, len(verts))))]
    obj = mesh_object('Arm pad', verts, faces, mat, parent=parent)
    sub = obj.modifiers.new('Smooth', 'SUBSURF')
    sub.levels = sub.render_levels = 1


def chair():
    leather = leather_material()
    chrome = surface('Chrome', '#d6d4d0', rough=0.09, metallic=1.0)
    dark = surface('Castor rubber', '#1d1d1e', rough=0.45)
    grey = surface('Castor hub', '#8d8c89', rough=0.3, metallic=0.9)
    root = bpy.data.objects.new('Chair', None)
    bpy.context.scene.collection.objects.link(root)
    root.location = CHAIR

    # Seat, thick and slightly dished; its top sits just under the figure.
    def dish(p):
        if p.z > 0:
            p.z -= 0.014 * max(0, 1 - (p.x / 0.20) ** 2) * max(0, 1 - (p.y / 0.24) ** 2)
        p.z -= 0.020 * max(0, (p.y - 0.12) / 0.12) ** 2
        return p
    cushion('Seat', (0.360, 0.400, 0.056), leather, 0.006, 0.026, (0, 0.030, 0.430), shape=dish, parent=root)

    # High back, measured from the video: upright at the base, a gentle S-bend back through the middle, upright again
    # at the head. Its lower edges wrap forwards around the arms, and the seat bucket shows as a rim below it.
    back = bpy.data.objects.new('Chair back', None)
    bpy.context.scene.collection.objects.link(back)
    back.parent, back.location, back.rotation_euler = root, (0, -0.150, 0.440), (0, 0, 0)
    tall, wide, base = 0.372, 0.234, -0.010       # half height, half width, and the shell's lower edge

    def bend(z):
        """How far the back is pushed forwards (+) or backwards (-) at height z."""
        t = (z - base) / (2 * tall)
        return -0.066 * smooth(t, 0.28, 0.85)

    shell_at = Vector((0, -0.080, base + tall))

    def back_shape(p):
        t = (p.z + tall) / (2 * tall)                 # 0 at the seat, 1 at the top
        wing = max(0, abs(p.x) / wide - 0.25) ** 2 * (1 - smooth(t, 0.15, 0.55))
        p.x *= 1.0 - 0.21 * smooth(t, 0.12, 0.62)
        p.y += 0.45 * p.x * p.x + 0.075 * wing + bend(p.z + shell_at.z)
        return p

    def pad_shape(height, wrap, narrow=0.0):
        def shape(p):
            p.x *= 1 - narrow * smooth(p.z, -0.12, 0.16)
            p.y += wrap * p.x * p.x + bend(p.z + height)
            return p
        return shape
    corners = (0.070, 0.085)

    def on_shell(u, w, y, inset):
        """A point on the shell's outline, moved inwards; u and w run -1..1."""
        hx, hz = wide - inset, tall - inset
        x, z = round_corner(u * hx, w * hz, hx, hz, max(corners[0] if w > 0 else corners[1], 0.02) - inset * 0.6)
        return back_shape(Vector((x, y, z))) + shell_at
    cushion('Back shell', (2 * wide, 0.066, 2 * tall), leather, 0.004, 0.032, shell_at, shape=back_shape, seam=False, outline=corners, parent=back)
    cushion('Back pad', (0.325, 0.062, 0.320), leather, 0.010, 0.028, (0, -0.042, 0.420), seam=False, parent=back, shape=pad_shape(0.420, 0.45))
    cushion('Lumbar pad', (0.430, 0.100, 0.250), leather, 0.012, 0.044, (0, -0.028, 0.160), seam=False, parent=back, shape=pad_shape(0.160, 0.45, 0.16))
    cushion('Head pad', (0.335, 0.095, 0.195), leather, 0.012, 0.044, (0, -0.026, 0.660), seam=False, parent=back, shape=pad_shape(0.660, 0.36))
    # Piping round the outside edge of the shell.
    square = [(-1 + i / 14, 1) for i in range(28)] + [(1, 1 - i / 20) for i in range(40)] \
        + [(1 - i / 14, -1) for i in range(28)] + [(-1, -1 + i / 20) for i in range(40)]
    ring = [on_shell(u, w, -0.004, -0.0015) for u, w in square]
    tube('Back piping', ring, 0.0032, leather, parent=back).data.splines[0].use_cyclic_u = True

    for side in (-1, 1):
        bolster(side, leather, root)
    tub(leather, root)

    # Column, five-star base and castors.
    lathe('Column', [(0.0, 0.410), (0.05, 0.400), (0.05, 0.360), (0.030, 0.318), (0.030, 0.19), (0.026, 0.188), (0.026, 0.12)],
          chrome, parent=root)
    lathe('Hub', [(0.0, 0.130), (0.036, 0.130), (0.043, 0.122), (0.043, 0.082), (0.036, 0.070), (0.0, 0.070)], chrome, parent=root)
    for k in range(5):
        a = math.radians(-59 + 72 * k)
        d = Vector((math.cos(a), math.sin(a), 0))
        tip = d * 0.300
        tube('Spoke', [d * 0.03 + Vector((0, 0, 0.108)), d * 0.16 + Vector((0, 0, 0.099)), tip + Vector((0, 0, 0.082))],
             0.0125, chrome, radii=[1.25, 1.05, 0.85], parent=root)
        tube('Castor stem', [tip + Vector((0, 0, 0.088)), tip + Vector((0, 0, 0.050))], 0.0075, chrome, parent=root)
        roll = a + 0.7 + 1.9 * math.sin(k * 2.3)
        axle = Vector((math.cos(roll), math.sin(roll), 0))
        for side in (-1, 1):
            wheel = lathe('Castor', [(0.0, -0.009), (0.019, -0.009), (0.026, -0.0075), (0.0275, -0.004), (0.0275, 0.004),
                                     (0.026, 0.0075), (0.021, 0.009), (0.019, 0.0075), (0.0, 0.0075)], dark, 64, parent=root)
            wheel.location = tip + axle * side * 0.0135 + Vector((0, 0, 0.0275))
            wheel.rotation_euler = (axle * side).to_track_quat('Z', 'Y').to_euler()
            cap = lathe('Castor cap', [(0.0, 0.0092), (0.012, 0.0090), (0.0145, 0.0076)], grey, 48, parent=root)
            cap.location, cap.rotation_euler = wheel.location, wheel.rotation_euler
        hood = lathe('Castor hood', [(0.0, 0.0125), (0.010, 0.012), (0.0125, 0.006), (0.0125, -0.006), (0.010, -0.012)], grey, 32, parent=root)
        hood.location = tip + Vector((0, 0, 0.046))


# ---------- things on the desk ----------
def image_material(name, path, strength):
    mat = bpy.data.materials.new(name)
    n = Nodes(mat)
    img = n.add('ShaderNodeTexImage', image=bpy.data.images.load(path), interpolation='Cubic')
    n.output(n.add('ShaderNodeBsdfPrincipled', {
        'Base Color': (0.004, 0.004, 0.005, 1), 'Roughness': 0.30, 'Specular IOR Level': 0.07,
        'Emission Color': img.outputs['Color'], 'Emission Strength': strength}))
    return mat


def monitor():
    shell = surface('Aluminium', '#b9b5ae', rough=0.32, metallic=0.9, bump=0.03, bump_scale=900)
    black = surface('Bezel', '#0a0a0b', rough=0.12)
    root = bpy.data.objects.new('Monitor', None)
    bpy.context.scene.collection.objects.link(root)
    root.location = (-0.8425, 0.430, 1.085)
    w, h = 0.622, 0.372
    body = slab('Monitor body', (w, h), 0.010, 0.020, shell, 0.0022, parent=root)
    body.rotation_euler, body.location = (math.radians(90), 0, 0), (0, 0.021, 0)
    glass = slab('Monitor glass', (w - 0.004, h - 0.004), 0.0085, 0.0012, black, 0.0004, parent=root)
    glass.rotation_euler, glass.location = (math.radians(90), 0, 0), (0, 0.0009, 0)
    sw, sh = (w - 0.020) / 2, (h - 0.020) / 2
    screen = mesh_object('Screen', [(-sw, 0, -sh), (sw, 0, -sh), (sw, 0, sh), (-sw, 0, sh)], [(0, 1, 2, 3)],
                         image_material('Screen', os.path.join(ASSETS, 'generated', 'screen.png'), 1.15), smooth=False, parent=root)
    uv = screen.data.uv_layers.new()
    for loop, co in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop.uv = co
    screen.location.y = -0.0005
    # One folded plate: foot, bend, upright.
    path, half, thick = [], 0.090, 0.007
    for y, z in ((-0.100, 0.0035), (0.040, 0.0035)):
        path.append((y, z))
    for i in range(1, 9):
        a = math.radians(90 * i / 8)
        path.append((0.040 + 0.022 * math.sin(a), 0.0035 + 0.022 * (1 - math.cos(a))))
    path.append((0.062, 0.300))
    verts, faces = [], []
    for y, z in path:
        verts += [(-half, y, z), (half, y, z)]
    for i in range(len(path) - 1):
        faces.append((2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2))
    stand = mesh_object('Monitor stand', verts, faces, shell)
    stand.location = (-0.8425, 0.415, DESK_H)
    solid = stand.modifiers.new('Thickness', 'SOLIDIFY')
    solid.thickness, solid.offset = thick, 0
    bevel(stand, 0.0012, 3)
    lathe('Hinge', [(0.0, -0.05), (0.016, -0.05), (0.016, 0.05), (0.0, 0.05)], shell, 48, (-0.8425, 0.468, 1.045), (0, math.radians(90), 0))
    tube('Monitor cable', [(-0.845, 0.490, 0.96), (-0.845, 0.500, 0.86), (-0.850, 0.525, 0.765), (-0.850, 0.572, 0.735), (-0.850, 0.575, 0.45)],
         0.0026, surface('Cable', '#d8d2c6', rough=0.5))


def speaker(name, x, y, turn):
    white = surface('Speaker cabinet', PAINT['speaker'], rough=0.42, bump=0.05, bump_scale=700, vary=0.02)
    cone = surface('Speaker cone', '#161617', rough=0.62, bump=0.10, bump_scale=900)
    rubber = surface('Speaker surround', '#0c0c0d', rough=0.34)
    trim = surface('Speaker trim', '#2b2b2c', rough=0.28, metallic=0.6)
    w, d, h = 0.142, 0.165, 0.250
    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    root.location, root.rotation_euler = (x, y, DESK_H + 0.004), (0, 0, turn)
    # Openings are cut into the cabinet, so the drivers really sit inside it.
    cabinet = box(f'{name} cabinet', (-w / 2, 0, 0), (w / 2, d, h), white, 0.007, 5, root)
    for cz, r in ((0.082, 0.0515), (0.190, 0.0275)):
        cut = lathe(f'{name} cutter', [(0.0, -0.03), (r, -0.03), (r, 0.03), (0.0, 0.03)], white, 96, (0, 0, cz), (math.radians(90), 0, 0), root)
        cut.hide_render = True
        mod = cabinet.modifiers.new('Cut', 'BOOLEAN')
        mod.object, mod.operation, mod.solver = cut, 'DIFFERENCE', 'EXACT'
        s = r / 0.0515
        face = (0, 0, cz), (math.radians(90), 0, 0)
        lathe(f'{name} trim', [(r + 0.0002, -0.010), (r + 0.0002, 0.0008), (r - 0.0012, 0.0016), (r - 0.0032, 0.0010), (r - 0.0036, -0.006)], trim, 96, *face, root)
        lathe(f'{name} surround', [(r - 0.003, -0.004), (r - 0.0045, -0.0015), (r - 0.0075 * s - 0.002, 0.0008),
                                   (r - 0.0115 * s - 0.002, -0.0015), (r - 0.0125 * s - 0.002, -0.0045)], rubber, 96, *face, root)
        lathe(f'{name} cone', [(r - 0.0120 * s - 0.002, -0.004), (0.020 * s, -0.018 * s - 0.002), (0.0175 * s, -0.0185 * s - 0.002),
                               (0.0165 * s, -0.013 * s - 0.002), (0.010 * s, -0.0088 * s - 0.002), (0.0, -0.0075 * s - 0.002)], cone, 96, *face, root)
    cabinet.modifiers.new('Shading', 'WEIGHTED_NORMAL').keep_sharp = True
    for fx in (-0.05, 0.05):
        for fy in (0.02, 0.145):
            lathe(f'{name} foot', [(0.0, 0.001), (0.008, 0.001), (0.008, -0.004), (0.0, -0.004)], rubber, 32, (fx, fy, 0), parent=root)


# Key widths in units, row by row from the back; a negative entry is a gap.
# The main block of a standard ANSI board, 15 units wide: (label, width in units); no label and a negative width is a gap.
ROWS = [
    [('esc', 1), ('mute', 1), ('F1', 1), ('F2', 1), ('F3', 1), ('F4', 1), ('', -0.5), ('F5', 1), ('F6', 1), ('F7', 1), ('F8', 1),
     ('', -0.5), ('F9', 1), ('F10', 1), ('F11', 1), ('F12', 1)],
    [(c, 1) for c in '`1234567890-='] + [('delete', 2)],
    [('tab', 1.5)] + [(c, 1) for c in 'QWERTYUIOP[]'] + [('\\', 1.5)],
    [('caps', 1.75)] + [(c, 1) for c in "ASDFGHJKL;'"] + [('return', 2.25)],
    [('shift', 2.25)] + [(c, 1) for c in 'ZXCVBNM,./'] + [('shift', 2.75)],
    [('fn', 1), ('ctrl', 1), ('opt', 1), ('cmd', 1.25), ('space', 5.5), ('cmd', 1.25), ('opt', 1),
     ('left', 1), ('updown', 1), ('right', 1)],
]
ACCENT = {'esc', 'F5', 'F6', 'F7', 'F8', 'delete', 'tab', 'caps', 'return', 'shift', 'fn', 'ctrl', 'opt', 'cmd'}


def keyboard():
    """Compact warm white mechanical board with sculpted caps and legends."""
    case = surface('Keyboard case', PAINT['key case'], rough=0.42, bump=0.05, bump_scale=900)
    plate = surface('Keyboard plate', '#8f8474', rough=0.6)
    light = surface('Keycap white', PAINT['key'], rough=0.50, bump=0.07, bump_scale=1400)
    accent = surface('Keycap accent', PAINT['key accent'], rough=0.50, bump=0.07, bump_scale=1400)
    ink = surface('Keycap ink', '#4a4238', rough=0.6)
    span = 15
    x0, x1, y0, y1 = -1.033, -0.683, 0.078, 0.230
    unit = (x1 - x0 - 0.020) / span
    root = bpy.data.objects.new('Keyboard', None)
    bpy.context.scene.collection.objects.link(root)
    root.location, root.rotation_euler = ((x0 + x1) / 2, y0, DESK_H + 0.0045), (math.radians(3.6), 0, 0)
    w, d = x1 - x0, y1 - y0
    slab('Keyboard base', (w, d), 0.008, 0.020, case, 0.003, (0, d / 2, 0), parent=root)
    # Raised rim with a sunken plate between the caps.
    frame('Keyboard rim', (w - 0.0016, d - 0.0016), 0.0072, 0.0072, 0.017, 0.0262, case, (0, d / 2, 0), root)
    box('Keyboard plate', (-w / 2 + 0.006, 0.006, 0.018), (w / 2 - 0.006, d - 0.006, 0.0205), plate, 0, parent=root)
    pitch = (d - 0.020) / 6
    for r, keys in enumerate(ROWS):
        x = -w / 2 + 0.010
        y = d - 0.010 - pitch * (r + 0.5)
        for label, size in keys:
            kw = abs(size) * unit
            mid = x + kw / 2
            x += kw
            if size < 0:
                continue
            tone = accent if label in ACCENT else light
            if label in ('left', 'right', 'updown'):
                # Half-height arrows in an inverted T, as on a laptop.
                for name, off in {'left': (('left', -1),), 'right': (('right', -1),), 'updown': (('up', 1), ('down', -1))}[label]:
                    keycap(mid, y + off * pitch / 4, kw - 0.0012, pitch / 2 - 0.0008, r, light, root)
                    arrow(name, mid, y + off * pitch / 4 + 0.0008, r, ink, root)
                continue
            keycap(mid, y, kw - 0.0012, pitch - 0.0012, r, tone, root)
            if len(label) == 1:
                legend(label, mid - unit * 0.17, y + pitch * 0.13, r, ink, root)
            elif label != 'space':
                legend(label, mid - kw / 2 + 0.0042, y - pitch * 0.10, r, ink, root, 0.0036, 'LEFT')


def frame(name, size, corner, wall, low, high, mat, location, parent):
    """Rounded rectangular rim, open in the middle."""
    def ring(w, d, r):
        pts = []
        for cx, cy, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
            for i in range(9):
                a = math.radians(start + i * 11.25)
                pts.append((cx * (w / 2 - r) + r * math.cos(a), cy * (d / 2 - r) + r * math.sin(a)))
        return pts
    outer, inner = ring(*size, corner), ring(size[0] - 2 * wall, size[1] - 2 * wall, 0.0015)
    n = len(outer)
    verts = [(x, y, z) for pts, z in ((outer, low), (outer, high), (inner, high), (inner, low)) for x, y in pts]
    faces = [(j * n + i, j * n + (i + 1) % n, (j + 1) % 4 * n + (i + 1) % n, (j + 1) % 4 * n + i) for j in range(4) for i in range(n)]
    obj = mesh_object(name, verts, faces, mat, parent=parent)
    obj.location = location
    return bevel(obj, 0.0018, 3)


def key_height(row):
    return (0.0345, 0.0345, 0.0332, 0.0325, 0.0330, 0.0335)[row]


def keycap(x, y, w, d, row, mat, parent):
    top, base = key_height(row), 0.0222
    inset = 0.0030
    verts, faces = [], []
    n = 6

    def ring(hw, hd, r, z, oy=0.0):
        pts = []
        for cx, cy, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
            for i in range(n):
                a = math.radians(start + 90 * i / (n - 1))
                pts.append((x + cx * (hw - r) + r * math.cos(a), y + oy + cy * (hd - r) + r * math.sin(a), z))
        return pts
    hw, hd = w / 2, d / 2
    layers = [ring(hw, hd, 0.0012, base), ring(hw - 0.0004, hd - 0.0004, 0.0016, base + 0.003),
              ring(hw - inset + 0.0009, hd - inset + 0.0009, 0.0028, top - 0.0010, 0.0008),
              ring(hw - inset + 0.0002, hd - inset + 0.0002, 0.0027, top - 0.0002, 0.0008),
              ring(hw - inset - 0.0008, hd - inset - 0.0008, 0.0024, top - 0.0001, 0.0008),
              ring((hw - inset) * 0.5, (hd - inset) * 0.5, 0.0014, top - 0.0008, 0.0008)]
    m = len(layers[0])
    for layer in layers:
        verts += layer
    for j in range(len(layers) - 1):
        faces += [(j * m + i, j * m + (i + 1) % m, (j + 1) * m + (i + 1) % m, (j + 1) * m + i) for i in range(m)]
    faces.append(tuple(range((len(layers) - 1) * m, len(layers) * m)))
    mesh_object('Key', verts, faces, mat, parent=parent)


def legend(char, x, y, row, mat, parent, size=0.0052, align='CENTER'):
    curve = bpy.data.curves.new('Legend', 'FONT')
    curve.body, curve.size, curve.align_x, curve.align_y = char, size, align, 'CENTER'
    curve.extrude = 0.00012
    obj = link(bpy.data.objects.new('Legend', curve), mat, parent=parent)
    obj.location = (x, y, key_height(row) - 0.00015)


def arrow(way, x, y, row, mat, parent):
    a = {'right': 0, 'up': 90, 'left': 180, 'down': 270}[way]
    z = key_height(row) + 0.00005
    points = [(x + 0.0014 * math.cos(math.radians(a + t)), y + 0.0014 * math.sin(math.radians(a + t)), z) for t in (0, 120, 240)]
    mesh_object('Arrow', points, [(0, 1, 2)], mat, parent=parent)


def mouse():
    white = surface('Mouse shell', PAINT['mouse'], rough=0.22, Coat_Weight=0.3, Coat_Roughness=0.08)
    seam = surface('Mouse seam', '#a7a39b', rough=0.5)
    verts, faces, nu, nv = [], [], 48, 20
    for j in range(nv + 1):
        t = j / nv
        for i in range(nu):
            a = 2 * math.pi * i / nu
            c, s = math.cos(a), math.sin(a)
            r = math.cos(t * math.pi / 2) ** 0.55
            px = math.copysign(abs(c) ** 0.82, c) * 0.0290 * r
            py = math.copysign(abs(s) ** 0.80, s) * 0.0565 * r
            z = 0.0225 * math.sin(t * math.pi / 2) ** 0.9 * (1 - 0.22 * (py / 0.0565 + 0.25) ** 2)
            verts.append((px, py, 0.0025 + z))
    for j in range(nv):
        faces += [(j * nu + i, j * nu + (i + 1) % nu, (j + 1) * nu + (i + 1) % nu, (j + 1) * nu + i) for i in range(nu)]
    root = mesh_object('Mouse', verts, faces, white)
    root.location, root.rotation_euler = (-0.540, 0.155, DESK_H + 0.0042), (0, 0, math.radians(-6))
    base = slab('Mouse base', (0.053, 0.105), 0.024, 0.003, seam, 0.0006, parent=root)
    base.location.z = 0.0002


def phone():
    body = surface('Phone frame', '#232427', rough=0.28, metallic=0.85)
    back = surface('Phone glass', '#0b0c0e', rough=0.13, Coat_Weight=0.4, Coat_Roughness=0.04)
    root = bpy.data.objects.new('Phone', None)
    bpy.context.scene.collection.objects.link(root)
    root.location, root.rotation_euler = (-0.228, 0.160, DESK_H + 0.0004), (0, 0, math.radians(1))
    root.scale = (1.12, 1.12, 1.12)
    slab('Phone frame', (0.0765, 0.158), 0.0125, 0.0080, body, 0.0016, parent=root)
    slab('Phone front', (0.0735, 0.155), 0.0112, 0.0006, back, 0.0003, (0, 0, 0.0078), parent=root)
    island = slab('Phone notch', (0.0205, 0.0058), 0.0028, 0.0002, surface('Phone sensor', '#020203', rough=0.05), 0.0001, (0, 0.069, 0.00835), parent=root)
    island.name = 'Phone island'


def desk_mat():
    felt = surface('Desk mat', PAINT['mat'], rough=0.86, bump=0.22, bump_scale=1500, vary=0.04, Sheen_Weight=0.25)
    slab('Desk mat', (0.790, 0.336), 0.012, 0.0036, felt, 0.0011, (-0.805, 0.2005, DESK_H + 0.0002))


def leaf_material():
    mat = bpy.data.materials.new('Leaf')
    n = Nodes(mat)
    uv = n.add('ShaderNodeUVMap').outputs[0]
    sep = n.add('ShaderNodeSeparateXYZ', {0: uv})
    across = n.math('ABSOLUTE', n.math('SUBTRACT', sep.outputs[0], 0.5))
    rib = n.add('ShaderNodeMapRange', {'Value': across, 'From Min': 0.008, 'From Max': 0.035, 'To Min': 1.0, 'To Max': 0.0}).outputs[0]
    lateral = n.math('SINE', n.math('MULTIPLY', n.math('SUBTRACT', sep.outputs[1], n.math('MULTIPLY', across, 0.7)), 75.0))
    lateral = n.math('POWER', n.math('MAXIMUM', lateral, 0.0), 10.0)
    tone = n.add('ShaderNodeObjectInfo').outputs['Random']
    blotch = n.add('ShaderNodeTexNoise', {'Vector': n.add('ShaderNodeTexCoord').outputs['Object'], 'Scale': 45.0, 'Detail': 4.0}).outputs[0]
    colour = n.mix(tone, srgb('#23421f'), srgb('#41682c'))
    colour = n.mix(n.math('MULTIPLY', blotch, 0.4), colour, srgb('#1a3317'))
    colour = n.mix(n.math('MULTIPLY', lateral, 0.16), colour, srgb('#7c9a55'))
    colour = n.mix(n.math('MULTIPLY', rib, 0.7), colour, srgb('#93aa68'))
    height = n.math('ADD', n.math('MULTIPLY', rib, 0.6), n.math('MULTIPLY', lateral, 0.35))
    bump = n.add('ShaderNodeBump', {'Height': height, 'Strength': 0.25, 'Distance': 0.0008}).outputs[0]
    glossy = n.add('ShaderNodeBsdfPrincipled', {'Base Color': colour, 'Roughness': 0.27, 'Specular IOR Level': 0.5, 'Normal': bump})
    glow = n.add('ShaderNodeBsdfTranslucent', {'Color': n.mix(0.5, colour, srgb('#8fb040'))})
    n.output(n.add('ShaderNodeMixShader', {0: 0.16, 1: glossy.outputs[0], 2: glow.outputs[0]}))
    return mat


def leaf(start, direction, length, width, droop, mat, twist, rng):
    """Obovate glossy leaf: folded along its midrib, curling down towards the tip."""
    d = direction.normalized()
    side = d.cross(Vector((0, 0, 1)))
    side = (side if side.length > 0.05 else Vector((1, 0, 0))).normalized()
    side = Matrix.Rotation(twist, 3, d) @ side
    nu, nv = 10, 22
    verts, faces, uvs = [], [], []
    pos, step = Vector(start), length / nv
    ripple = rng.uniform(0, 6)
    for j in range(nv + 1):
        t = j / nv
        # Narrow petiole, widest at two thirds, blunt tip.
        half = width / 2 * max(math.sin(math.pi * min(max((t - 0.10) / 0.90, 0), 1) ** 1.25) ** 0.72, 0.045 if t < 0.97 else 0.0)
        up = side.cross(d).normalized()
        for i in range(nu + 1):
            u = i / nu * 2 - 1
            lift = 0.20 * abs(u) * half + 0.035 * half * math.sin(9 * t + ripple + 2 * u)
            verts.append(pos + side * u * half + up * lift)
            uvs.append((i / nu, t))
        pos = pos + d * step
        d = (d + Vector((0, 0, -1)) * droop / nv).normalized()
        side = (side - d * side.dot(d)).normalized()
    for j in range(nv):
        for i in range(nu):
            a = j * (nu + 1) + i
            faces.append((a, a + 1, a + nu + 2, a + nu + 1))
    obj = mesh_object('Leaf', [tuple(v) for v in verts], faces, mat)
    layer = obj.data.uv_layers.new()
    for loop in obj.data.loops:
        layer.data[loop.index].uv = uvs[loop.vertex_index]
    solid = obj.modifiers.new('Thickness', 'SOLIDIFY')
    solid.thickness = 0.0006
    sub = obj.modifiers.new('Smooth', 'SUBSURF')
    sub.levels = sub.render_levels = 1


def plant():
    rng = random.Random(11)
    before = set(bpy.data.objects)
    x, y, z = -0.128, 0.420, DESK_H
    glaze = surface('Pot glaze', '#3d3a35', rough=0.20, vary=0.25, bump=0.04, bump_scale=60, Coat_Weight=0.5, Coat_Roughness=0.08)
    lathe('Pot', [(0.0, 0.0), (0.040, 0.0), (0.047, 0.003), (0.0515, 0.012), (0.0525, 0.030), (0.0525, 0.098), (0.0535, 0.104),
                  (0.0530, 0.1085), (0.0505, 0.1095), (0.0480, 0.107), (0.0475, 0.090), (0.0, 0.088)], glaze, 128, (x, y, z))
    soil = surface('Soil', '#3a281c', rough=0.95, bump=0.9, bump_scale=350, vary=0.5)
    for _ in range(420):
        a, r = rng.uniform(0, 2 * math.pi), 0.046 * math.sqrt(rng.random())
        s = rng.uniform(0.0018, 0.0048)
        bump = lathe('Soil grain', [(0.0, s * 0.8), (s * 0.7, s * 0.5), (s, 0), (s * 0.6, -s * 0.5), (0.0, -s * 0.6)], soil, 7,
                     (x + r * math.cos(a), y + r * math.sin(a), z + 0.092 + rng.uniform(0, 0.004)))
        bump.rotation_euler = [rng.uniform(0, 3) for _ in range(3)]
        bump.scale = (1, rng.uniform(0.6, 1.4), 1)
    stem_mat = surface('Stem', '#6a6b3e', rough=0.6, bump=0.3, bump_scale=300, vary=0.3)
    green = leaf_material()
    for k, (a0, tilt, height, count) in enumerate(((0.4, 0.18, 0.150, 11), (2.4, 0.42, 0.115, 9), (4.3, 0.36, 0.125, 10), (5.5, 0.55, 0.090, 8))):
        out = Vector((math.cos(a0), math.sin(a0), 0))
        base = Vector((x, y, z + 0.088)) + out * 0.012
        top = base + out * height * tilt + Vector((0, 0, height))
        mid = (base + top) / 2 + out * 0.006
        tube('Stem', [base, mid, top], 0.0032, stem_mat, radii=[1.25, 1.0, 0.65])
        for i in range(count):
            t = 0.25 + 0.75 * i / (count - 1)
            p = base.lerp(mid, t * 2) if t < 0.5 else mid.lerp(top, t * 2 - 1)
            a = a0 + i * 2.399 + rng.uniform(-0.25, 0.25)
            rise = 0.25 + 1.15 * t ** 2 + rng.uniform(-0.1, 0.15)
            d = Vector((math.cos(a), math.sin(a), rise)) + out * 0.25
            size = rng.uniform(0.066, 0.086) * (1.0 - 0.25 * max(0, t - 0.8) / 0.2)
            leaf(p, d, size, size * rng.uniform(0.40, 0.48), rng.uniform(0.35, 0.95), green, rng.uniform(-0.35, 0.35), rng)
    # Drawn at a small nursery size, then scaled about the pot's foot to match the video.
    grow = Matrix.Translation((x, y, z)) @ Matrix.Scale(1.24, 4) @ Matrix.Translation((-x, -y, -z))
    bpy.context.view_layer.update()
    for obj in set(bpy.data.objects) - before:
        obj.matrix_world = grow @ obj.matrix_world


# ---------- person, light, camera ----------
def calm(tree, saturation, value):
    shader = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    ease = tree.nodes.new('ShaderNodeHueSaturation')
    ease.inputs['Saturation'].default_value, ease.inputs['Value'].default_value = saturation, value
    tree.links.new(shader.inputs['Base Color'].links[0].from_socket, ease.inputs['Color'])
    tree.links.new(ease.outputs[0], shader.inputs['Base Color'])


def sneaker(name, heel, heading, length):
    """A clean white low-top: rubber cup sole, smooth leather upper, tongue, laces and stitched seams.

    Built along local +Y from the heel, then placed on the floor.
    """
    leather = surface('Sneaker leather', PAINT['shoe'], rough=0.40, bump=0.05, bump_scale=900)
    rubber = surface('Sneaker sole', PAINT['shoe'], rough=0.52)
    lace = surface('Sneaker lace', PAINT['shoe'], rough=0.8, bump=0.3, bump_scale=2500)
    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    root.location, root.rotation_euler = (heel.x, heel.y, 0), (0, 0, heading)

    def curve(points, t):
        """Smooth interpolation through (t, value) pairs."""
        for (t0, v0), (t1, v1) in zip(points, points[1:]):
            if t <= t1:
                k = (t - t0) / (t1 - t0)
                return v0 + (v1 - v0) * k * k * (3 - 2 * k)
        return points[-1][1]
    half_width = ((0, 0.031), (0.18, 0.036), (0.40, 0.035), (0.70, 0.049), (1.0, 0.042))
    height = ((0, 0.092), (0.16, 0.086), (0.34, 0.098), (0.46, 0.091), (0.74, 0.056), (0.90, 0.047), (1.0, 0.043))

    def outline(t):
        """Half width at t, closing in a round heel and toe."""
        close = min(1, t / 0.13, (1 - t) / 0.20)
        return curve(half_width, t) * math.sqrt(max(0, 1 - (1 - close) ** 2))
    stations = [0.5 - 0.5 * math.cos(math.pi * i / 48) for i in range(49)]
    n = 24

    def loft(label, rows, mat, close_ends=True):
        verts, faces, m = [v for row in rows for v in row], [], len(rows[0])
        for j in range(len(rows) - 1):
            faces += [(j * m + i, j * m + i + 1, (j + 1) * m + i + 1, (j + 1) * m + i) for i in range(m - 1)]
        obj = mesh_object(label, verts, faces, mat, parent=root)
        sub = obj.modifiers.new('Smooth', 'SUBSURF')
        sub.levels = sub.render_levels = 1
        return obj

    def spring(t):
        return 0.007 * max(0, (t - 0.72) / 0.28) ** 2   # the toe lifts a little

    def upper(t, u, lift=0.0):
        """Point on the upper; u runs 0..1 from the outside edge, over the top, to the inside."""
        a = math.pi * u
        w = max(outline(t) - 0.0025, 0) + lift
        end = min(1, t / 0.05, (1 - t) / 0.13)
        top = 0.020 + (curve(height, t) - 0.020) * math.sqrt(max(0, 1 - (1 - end) ** 2)) + lift
        c, si = math.cos(a), math.sin(a)
        return Vector((math.copysign(abs(c) ** 0.72, c) * w, t * length, 0.018 + (top - 0.018) * si ** 0.80 + spring(t)))
    loft('Sneaker upper', [[upper(t, i / n) for i in range(n + 1)] for t in stations], leather)

    rows = []
    for t in stations:
        w, z, row = outline(t), spring(t), []
        edge = 0.0035 * min(1, t / 0.02, (1 - t) / 0.02)
        for x, h in ((w - 0.006, 0.0), (w + edge * 0.3, 0.0015), (w + edge, 0.006), (w + edge, 0.022), (w + edge * 0.4, 0.0265), (w - 0.004, 0.0265)):
            row.append(Vector((max(x, 0), t * length, h + z)))
        rows.append(row + [Vector((-v.x, v.y, v.z)) for v in reversed(row)])
    loft('Sneaker sole', [row + [row[0]] for row in rows], rubber)

    def seam(points, radius=0.0007, mat=leather):
        tube('Sneaker seam', points, radius, mat, parent=root)
    # Toe cap, eyestay on both sides, and heel counter.
    seam([upper(0.76 + 0.05 * math.sin(math.pi * i / 16), i / 16, 0.0003) for i in range(17)])
    for flip in (0, 1):
        side = (lambda u: 1 - u) if flip else (lambda u: u)
        seam([upper(0.36 + 0.37 * k / 12, side(0.33 + 0.04 * k / 12), 0.0003) for k in range(13)])
        seam([upper(0.20 - 0.05 * k / 8, side(0.03 + 0.30 * k / 8), 0.0003) for k in range(9)])
    for k in range(6):
        t = 0.43 + 0.052 * k
        row = [upper(t + 0.012 * math.sin(math.pi * i / 10) * (1 if k % 2 else -1) * 0.4, 0.385 + 0.23 * i / 10, 0.0020) for i in range(11)]
        band = tube('Sneaker lace', row, 0.0021, lace, parent=root)
        band.data.bevel_resolution = 4
    bow = upper(0.42, 0.5, 0.004)
    for side in (-1, 1):
        tube('Sneaker lace', [bow, bow + Vector((side * 0.014, -0.004, 0.004)), bow + Vector((side * 0.026, 0.004, -0.004)),
                              bow + Vector((side * 0.018, 0.012, -0.004)), bow + Vector((0, 0.002, 0.001))], 0.0017, lace, parent=root)


def sneakers(old):
    """Stand a new sneaker exactly where each of the figure's stock shoes was, then drop the stock ones."""
    points = [old.matrix_world @ v.co for v in old.data.vertices]
    middle = (min(p.x for p in points) + max(p.x for p in points)) / 2
    for name, foot in (('Left sneaker', [p for p in points if p.x < middle]), ('Right sneaker', [p for p in points if p.x >= middle])):
        cx, cy = sum(p.x for p in foot) / len(foot), sum(p.y for p in foot) / len(foot)
        sxx, syy, sxy = (sum(f(p) for p in foot) for f in (lambda p: (p.x - cx) ** 2, lambda p: (p.y - cy) ** 2, lambda p: (p.x - cx) * (p.y - cy)))
        angle = 0.5 * math.atan2(2 * sxy, sxx - syy)
        d = Vector((math.cos(angle), math.sin(angle)))
        d = d if d.y > 0 else -d
        reach = [(p.x - cx) * d.x + (p.y - cy) * d.y for p in foot]
        start, end = min(reach), max(reach)
        print('SHOE', name, 'length', round(end - start, 3), 'z', round(min(p.z for p in foot), 3), round(max(p.z for p in foot), 3))
        sneaker(name, Vector((cx + d.x * start, cy + d.y * start, 0)), math.atan2(d.y, d.x) - math.pi / 2, end - start)
    bpy.data.objects.remove(old)


def calm(tree, saturation, value):
    shader = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    ease = tree.nodes.new('ShaderNodeHueSaturation')
    ease.inputs['Saturation'].default_value, ease.inputs['Value'].default_value = saturation, value
    tree.links.new(shader.inputs['Base Color'].links[0].from_socket, ease.inputs['Color'])
    tree.links.new(ease.outputs[0], shader.inputs['Base Color'])


def match_face_to_hands():
    """Tint everything but the hands so that, in this light, the face and neck render the same brown as the hands."""
    tree = bpy.data.materials['Skin'].node_tree
    n = Nodes.__new__(Nodes)
    n.tree = tree
    hands = n.add('ShaderNodeAttribute', attribute_name='hand_mask').outputs['Fac']
    tone = n.mix(hands, (*FACE_TINT, 1), (1, 1, 1, 1))
    shader = next(node for node in tree.nodes if node.type == 'BSDF_PRINCIPLED')
    old = shader.inputs['Base Color'].links[0].from_socket
    tree.links.new(n.mix(1.0, old, tone, 'MULTIPLY'), shader.inputs['Base Color'])


def shoe_material():
    """Clean white leather upper on a white rubber sole, split by height above the floor."""
    mat = bpy.data.materials.new('Shoe')
    n = Nodes(mat)
    pos = n.add('ShaderNodeTexCoord').outputs['Object']
    z = n.add('ShaderNodeSeparateXYZ', {0: pos}).outputs[2]
    upper = n.add('ShaderNodeMapRange', {'Value': z, 'From Min': 0.0265, 'From Max': 0.0275}).outputs[0]
    welt = n.math('MULTIPLY', n.math('LESS_THAN', n.math('ABSOLUTE', n.math('SUBTRACT', z, 0.027)), 0.0012), 0.55)
    colour = n.mix(welt, n.mix(upper, srgb('#fbf9f4'), srgb('#f6f3ec')), srgb('#b9b3a7'))
    grain = n.add('ShaderNodeTexVoronoi', {'Vector': pos, 'Scale': 650.0}).outputs[0]
    ridges = n.math('SINE', n.math('MULTIPLY', z, 1400.0))
    height = n.math('ADD', n.math('MULTIPLY', grain, upper), n.math('MULTIPLY', ridges, n.math('MULTIPLY', n.math('SUBTRACT', 1.0, upper), 0.35)))
    bump = n.add('ShaderNodeBump', {'Height': height, 'Strength': 0.12, 'Distance': 0.0008}).outputs[0]
    n.output(n.add('ShaderNodeBsdfPrincipled', {'Base Color': colour, 'Roughness': 0.45, 'Normal': bump}))
    return mat


def shade(hex_colour, k):
    """A paint colour, k times as bright."""
    return (*(c * k for c in srgb(hex_colour)[:3]), 1)


def dye():
    """Recolour the clothes saved in person.blend, keeping the knit's light and dark yarn and the twill's blotches."""
    def colour_node(name):
        shader = next(n for n in bpy.data.materials[name].node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        return shader.inputs['Base Color'].links[0].from_node
    for name in ('Cable knit', 'Rib knit'):
        shader = next(n for n in bpy.data.materials[name].node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        shader.inputs['Sheen Weight'].default_value = 0.06    # pale fuzz greys a dark yarn
        heather = colour_node(name)
        heather.inputs[7].default_value = shade(PAINT['sweater'], 0.72)
        ramp = heather.inputs[6].links[0].from_node.color_ramp
        for stop, k in zip(ramp.elements, (0.6, 1.0, 1.15)):
            stop.color = shade(PAINT['sweater'], k)
    twill = colour_node('Olive twill')
    twill.inputs[6].default_value, twill.inputs[7].default_value = shade(PAINT['trousers'], 0.8), shade(PAINT['trousers'], 1.2)


def person():
    with bpy.data.libraries.load(os.path.join(ASSETS, 'person.blend')) as (src, dst):
        dst.objects = [n for n in src.objects if n.startswith('Person ')]
    for obj in list(dst.objects):
        bpy.context.scene.collection.objects.link(obj)
        if obj.name.startswith('Person shoes'):
            sneakers(obj)
    match_face_to_hands()
    dye()
    # The strong warm sun bleaches the skin and pushes it towards orange; ease it back.
    calm(bpy.data.materials['Skin'].node_tree, 0.80, 0.92)


def light():
    sun = bpy.data.lights.new('Sun', 'SUN')
    sun.energy, sun.color, sun.angle = SUN['strength'], srgb(SUN['colour'])[:3], math.radians(SUN['softness'])
    obj = bpy.data.objects.new('Sun', sun)
    bpy.context.scene.collection.objects.link(obj)
    obj.rotation_euler = Vector(SUN['travel']).to_track_quat('-Z', 'Y').to_euler()
    lift = sun.copy()
    lift.name, lift.energy, lift.color = 'Floor sun', FLOOR_SUN['strength'], srgb(FLOOR_SUN['colour'])[:3]
    lift.cycles.max_bounces = 0        # brightens the floor itself, but does not bounce onto anything else
    obj = bpy.data.objects.new('Floor sun', lift)
    bpy.context.scene.collection.objects.link(obj)
    obj.rotation_euler = Vector(SUN['travel']).to_track_quat('-Z', 'Y').to_euler()
    only_floor = bpy.data.collections.new('Lit by the floor sun')
    if 'Floor' in bpy.data.objects:
        only_floor.objects.link(bpy.data.objects['Floor'])
    obj.light_linking.receiver_collection = only_floor
    # A large soft panel on the camera's side, seen by nothing but the surfaces it lights.
    fill = bpy.data.lights.new('Fill', 'AREA')
    fill.shape, fill.size, fill.size_y = 'RECTANGLE', *FILL['size']
    fill.spread = math.radians(FILL['spread'])
    fill.energy, fill.color = FILL['watts'], srgb(FILL['colour'])[:3]
    obj = bpy.data.objects.new('Fill', fill)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = FILL['from']
    obj.rotation_euler = (Vector(FILL['to']) - Vector(FILL['from'])).to_track_quat('-Z', 'Y').to_euler()
    obj.visible_camera = obj.visible_glossy = False
    # The same kind of panel behind the chair, for the chair and clothes alone.
    soft = bpy.data.lights.new('Chair fill', 'AREA')
    soft.shape, soft.size, soft.size_y = 'RECTANGLE', *CHAIR_FILL['size']
    soft.energy, soft.color = CHAIR_FILL['watts'], srgb(CHAIR_FILL['colour'])[:3]
    soft.cycles.max_bounces = 0
    obj = bpy.data.objects.new('Chair fill', soft)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = CHAIR_FILL['from']
    obj.rotation_euler = (Vector(CHAIR_FILL['to']) - Vector(CHAIR_FILL['from'])).to_track_quat('-Z', 'Y').to_euler()
    obj.visible_camera = obj.visible_glossy = False
    chosen = bpy.data.collections.new('Lit by the chair fill')
    for other in bpy.context.scene.collection.objects:
        if any(slot.material and slot.material.name.startswith(CHAIR_FILL['lights']) for slot in other.material_slots):
            chosen.objects.link(other)
    obj.light_linking.receiver_collection = chosen
    world = bpy.data.worlds.new('Sky')
    bpy.context.scene.world = world
    world.use_nodes = True
    tree = world.node_tree
    tree.nodes.clear()

    def add(kind, inputs=None, **props):
        node = tree.nodes.new(kind)
        for k, v in props.items():
            setattr(node, k, v)
        for k, v in (inputs or {}).items():
            if isinstance(v, bpy.types.NodeSocket):
                tree.links.new(v, node.inputs[k])
            else:
                node.inputs[k].default_value = v
        return node
    # A bright room: soft window bands in an otherwise even dome, so chrome and glass have something to reflect.
    gen = add('ShaderNodeTexCoord').outputs['Generated']
    sep = add('ShaderNodeSeparateXYZ', {0: gen})
    height = add('ShaderNodeMapRange', {'Value': sep.outputs[2], 'From Min': -0.1, 'From Max': 0.9, 'To Min': 0.35, 'To Max': 1.15}).outputs[0]
    bands = add('ShaderNodeTexWave', {'Vector': gen, 'Scale': 0.9, 'Distortion': 0.6}, bands_direction='X').outputs['Fac']
    bands = add('ShaderNodeMapRange', {'Value': bands, 'From Min': 0.55, 'From Max': 0.75, 'To Min': 0.45, 'To Max': 1.7},
                interpolation_type='SMOOTHSTEP').outputs[0]
    glow = add('ShaderNodeMath', {0: height, 1: bands}, operation='MULTIPLY').outputs[0]
    strength = add('ShaderNodeMath', {0: glow, 1: SKY['strength']}, operation='MULTIPLY').outputs[0]
    bg = add('ShaderNodeBackground', {'Color': srgb(SKY['colour']), 'Strength': strength})
    out = add('ShaderNodeOutputWorld')
    tree.links.new(bg.outputs[0], out.inputs[0])


def clear_left_speaker():
    """Keep the monitor's shadow off the left speaker: it stops partway down the front corner, which makes a straight edge look bent."""
    def group(name, objects, state):
        made = bpy.data.collections.new(name)
        for obj in objects:
            made.objects.link(obj)
        for item in made.collection_objects:
            item.light_linking.link_state = state
        return made
    everything = bpy.context.scene.collection.objects
    left = [obj for obj in everything if obj.name.startswith('Speaker left') and obj.type == 'MESH']
    screen = [obj for obj in everything if obj.name.startswith(('Monitor', 'Screen', 'Hinge')) and obj.type == 'MESH']
    sun = bpy.data.objects['Sun']
    own = sun.copy()                   # the same sun, for the left speaker alone, with the monitor out of its way
    own.name = 'Sun on left speaker'
    everything.link(own)
    sun.light_linking.receiver_collection = group('Not the left speaker', left, 'EXCLUDE')
    own.light_linking.receiver_collection = group('Left speaker', left, 'INCLUDE')
    own.light_linking.blocker_collection = group('Not the monitor', screen, 'EXCLUDE')


def camera():
    c = CAMERA
    yaw, el = c['yaw'], c['elevation']
    fw = Vector((math.sin(yaw) * math.cos(el), math.cos(yaw) * math.cos(el), -math.sin(el)))
    cam = bpy.data.cameras.new('Camera')
    cam.sensor_width, cam.lens = 36, c['focal_px'] / c['width_px'] * 36
    cam.clip_end = 200
    obj = bpy.data.objects.new('Camera', cam)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = Vector(c['target']) - fw * c['distance']
    obj.rotation_euler = fw.to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.camera = obj


def settings(args):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.refresh_devices()
    for device in prefs.devices:
        device.use = device.type == 'METAL'
    cy = scene.cycles
    cy.device, cy.samples, cy.use_denoising = 'GPU', args.samples, True
    cy.use_adaptive_sampling, cy.adaptive_threshold = True, 0.012
    cy.max_bounces, cy.diffuse_bounces, cy.glossy_bounces, cy.transmission_bounces = 10, 5, 5, 8
    cy.sample_clamp_indirect = 8
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.view_settings.exposure = EXPOSURE
    r = scene.render
    r.resolution_x, r.resolution_y = args.width, round(args.width * 9 / 16)
    r.film_transparent = False
    r.image_settings.file_format = 'PNG'
    if args.crop:
        x0, y0, x1, y1 = (float(v) for v in args.crop.split(','))
        r.use_border = r.use_crop_to_border = True
        r.border_min_x, r.border_max_x, r.border_min_y, r.border_max_y = x0, x1, 1 - y1, 1 - y0


def build(skip=()):
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    for part in (floor, desk, chair, desk_mat, monitor, keyboard, mouse, phone, plant, person, light, camera):
        if part.__name__ not in skip:
            part()
    speaker('Speaker right', -0.419, 0.384, math.radians(-3))
    speaker('Speaker left', -1.266, 0.384, math.radians(3))      # mirrors the right one about the monitor
    if 'light' not in skip:
        clear_left_speaker()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', default=os.path.join(HERE, 'out', 'still.png'))
    parser.add_argument('--width', type=int, default=3840)
    parser.add_argument('--samples', type=int, default=256)
    parser.add_argument('--crop', help='x0,y0,x1,y1 as fractions of the frame, top-left origin')
    parser.add_argument('--skip', default='', help='comma-separated parts to leave out, e.g. person')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    started = time.time()
    build(args.skip.split(','))
    settings(args)
    print(f'BUILD {time.time() - started:.1f}s')
    bpy.context.scene.render.filepath = os.path.abspath(args.out)
    started = time.time()
    bpy.ops.render.render(write_still=True)
    print(f'RENDER {time.time() - started:.1f}s')


if __name__ == '__main__':
    main()
