"""The typing loop: the still's figure, given a skeleton in the pose it already sits in, so it starts from the still.

Run from the repo root (person.blend must exist, and the screens from `textures.py typing`):
  blender -b -P render/desk/animate.py -- [--width 960] [--samples 32] [--frames 1-288] [--hair 1024] [--crop x0,y0,x1,y1] [--out DIR]

joints.json holds every bone's head and tail in the seated pose. If the pose in person.py changes, rewrite it with
  BLENDER_USER_RESOURCES="$PWD/render/desk/assets/blender_user" blender -b --addons bl_ext.blender_org.mpfb \\
    -P render/desk/animate.py -- --joints
"""
import argparse
import json
import math
import os
import sys
import time

import bpy
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import scene  # noqa: E402
from typing_plan import FINGERS, FPS, HOME, LENGTH, keystrokes, screen_at  # noqa: E402

JOINTS = os.path.join(HERE, 'joints.json')
# Around a keystroke, by frames from the hit: how high the fingertip is over the key, in metres, and how far it has
# gone from its resting place towards the key.
LIFT = {-3: 0.004, -2: 0.009, -1: 0.007, 0: -0.0020, 1: -0.0014, 2: 0.002, 3: 0.001}
AIM = {-4: 0.15, -3: 0.5, -2: 0.85, -1: 1, 0: 1, 1: 1, 2: 0.7, 3: 0.3, 4: 0.1}
STRETCH = 0.012                             # the most a finger reaches by itself; the hand travels the rest
# Glances: (middle frame, frames either side, degrees down, degrees to his left). Down to the keys as he starts a burst,
# and along the line he is reading in the pauses.
GLANCES = ((14, 16, 6.0, -1.0), (69, 14, -2.0, 2.5), (142, 18, 6.5, 1.0), (196, 14, -1.5, -3.0), (268, 16, 4.0, -2.5))
HEAD = (0.4375, 0.25, 0.5125, 0.375)         # the part of the frame the head stays in: left, top, right, bottom
KEY_DIP = {0: 0.0026, 1: 0.0022, 2: 0.0006}  # metres a pressed key goes down


def turn(axis, degrees):
    return Quaternion(Vector(axis), math.radians(degrees))


# ---------- skeleton ----------
def save_joints():
    """Pose the figure as person.py does and write down where its bones end up."""
    import person

    class Posed(Exception):
        pass

    def stop(rig, *_, **__):
        world = rig.matrix_world
        bones = {b.name: {'parent': b.parent.name if b.parent else None, 'head': list(world @ b.head), 'tail': list(world @ b.tail),
                          'z': list((world @ b.matrix).to_3x3().normalized().col[2])} for b in rig.pose.bones}
        with open(JOINTS, 'w') as out:
            json.dump(bones, out, indent=1)
        raise Posed
    person.drape = stop
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    try:
        person.build(hair_count=100)
    except Posed:
        print('Wrote', JOINTS)


def skeleton():
    """An armature whose rest pose is the seated pose, driving the frozen body, sweater, face parts and hair."""
    with open(JOINTS) as src:
        joints = json.load(src)
    data = bpy.data.armatures.new('Rig')
    rig = bpy.data.objects.new('Rig', data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name, joint in joints.items():
        bone = data.edit_bones.new(name)
        bone.head, bone.tail = joint['head'], joint['tail']
        bone.align_roll(Vector(joint['z']))
    for name, joint in joints.items():
        if joint['parent']:
            data.edit_bones[name].parent = data.edit_bones[joint['parent']]
    bpy.ops.object.mode_set(mode='OBJECT')
    for bone in rig.pose.bones:
        bone.rotation_mode = 'QUATERNION'
    for obj in bpy.data.objects:
        if obj.name in ('Person body', 'Person sweater', 'Person eyes', 'Person eyebrows', 'Person glasses'):
            mod = obj.modifiers.new('Rig', 'ARMATURE')
            mod.object, mod.use_deform_preserve_volume = rig, True
    bpy.context.view_layer.update()
    hair = bpy.data.objects['Person hair']
    hair.parent, hair.parent_type, hair.parent_bone = rig, 'BONE', 'head'
    bpy.context.view_layer.update()
    hair.matrix_world = Matrix()
    return rig


# ---------- timing ----------
def wave(frame, *parts):
    """A smooth drift that repeats with the loop; parts are (cycles per loop, size, phase)."""
    return sum(size * math.sin(2 * math.pi * (cycles * frame / LENGTH + phase)) for cycles, size, phase in parts)


def ease(t):
    t = min(max(t, 0), 1)
    return t * t * (3 - 2 * t)


# ---------- motion ----------
def around(frame, hit):
    """Frames from a hit, the short way round the loop."""
    return (frame - hit + LENGTH // 2) % LENGTH - LENGTH // 2


class Hands:
    """Where the wrists and fingertips are at each frame, in the keyboard's own frame."""

    def __init__(self, tips):
        """tips: the fingertips in the still, by (side, finger)."""
        self.tips, self.keys = tips, key_places()
        self.home, self.curl = {}, {}
        for side in 'lr':
            gaps = {f: self.keys[HOME[side, f]][0] - tips[side, f] for f in FINGERS}
            for gap in gaps.values():
                gap.z = 0
            self.home[side] = sum(gaps.values(), Vector()) / 4
            # The fingers curl part of the way to a straight line along the home row.
            for f in FINGERS:
                self.curl[side, f] = (gaps[f] - self.home[side]) * 0.5
            # Real thumbs tuck in; these would cross in the middle, so they and the hands are kept a little apart.
            out = -1 if side == 'l' else 1
            self.home[side].x += out * 0.005
            self.curl[side, 'thumb'] = Vector((out * 0.010, 0, 0))
        self.hits = {side: [] for side in 'lr'}
        for hit, side, finger, key in keystrokes():
            full = self.target(side, finger, key) - tips[side, finger] - self.home[side] - self.curl[side, finger]
            full.z = 0
            own = full * min(0.45, STRETCH / max(full.length, 1e-6))
            self.hits[side].append((hit, finger, key, self.home[side] + full - own))
        self.path = {side: self.smooth([self.wander(side, f) for f in range(LENGTH)]) for side in 'lr'}

    def target(self, side, finger, key):
        """Where the fingertip bone ends when it rests on a key."""
        place, top = self.keys[key]
        tip = self.tips[side, finger]
        if finger == 'thumb':
            return Vector((tip.x + self.home[side].x + self.curl[side, finger].x, place.y, tip.z - 0.003))
        under = min(self.keys.values(), key=lambda k: (k[0] - tip).xy.length)
        return Vector((place.x, place.y - 0.002, tip.z + top - under[1]))

    @staticmethod
    def smooth(path, width=1.6):
        """Round off a looping path, so a hand glides between keys and the fingers make up the difference."""
        weights = {k: math.exp(-0.5 * (k / width) ** 2) for k in range(-5, 6)}
        total = sum(weights.values())
        return [sum((path[(i + k) % LENGTH] * w for k, w in weights.items()), Vector()) / total for i in range(LENGTH)]

    def wrist(self, side, frame):
        """How far the hand is from where it is in the still."""
        return self.path[side][frame % LENGTH]

    def wander(self, side, frame):
        """The same before it is smoothed: over each key in turn, and back to the home row in the pauses."""
        stops = self.hits[side]
        after = min(stops, key=lambda h: (h[0] - frame) % LENGTH)
        before = min(stops, key=lambda h: (frame - h[0]) % LENGTH)
        since, until = (frame - before[0]) % LENGTH, (after[0] - frame) % LENGTH
        home = self.home[side]
        if since + until > 16:              # a pause: back to the home row and out again
            out = before[3].lerp(home, ease(since / 8)) if since < until else after[3].lerp(home, ease(until / 8))
        else:
            out = before[3].lerp(after[3], ease((since - 0.5) / max(since + until - 1.5, 1)))
        p = 0.0 if side == 'l' else 0.37
        near = ease(min(since, until) / 3)  # a slight drift, which stops while a key is down
        return out + near * Vector((wave(frame, (5, 0.0015, p)), wave(frame, (4, 0.0015, p + 0.4)), 0.0008))

    def tip(self, side, finger, frame):
        """The fingertip's place."""
        base = self.tips[side, finger] + self.wrist(side, frame) + self.curl[side, finger]
        rest = base.copy()
        for hit, f, key, _ in self.hits[side]:
            off = around(frame, hit)
            if f == finger:
                base += (self.target(side, finger, key) - rest) * AIM.get(off, 0)
                base.z += LIFT.get(off, 0)
            elif 'thumb' not in (f, finger) and abs(FINGERS.index(f) - FINGERS.index(finger)) == 1:
                base.z += 0.18 * max(LIFT.get(off, 0), 0)       # neighbouring fingers are carried along a little
        return base


def key_places():
    """The middle and the height of each key in the keyboard's own frame, by legend; the first of any pair."""
    width, depth = 0.350, 0.152             # as in scene.keyboard
    unit, pitch, out = (width - 0.020) / 15, (depth - 0.020) / 6, {}
    for row, keys in enumerate(scene.ROWS):
        x = 0.010 - width / 2
        for label, size in keys:
            if size > 0:
                out.setdefault(label, (Vector((x + size * unit / 2, depth - 0.010 - pitch * (row + 0.5), 0)), scene.key_height(row)))
            x += abs(size) * unit
    return out


def glance(frame):
    """Degrees (down, left) that the head is turned by glances at a frame."""
    down = left = 0.0
    for middle, reach_, nod, look in GLANCES:
        near = max(0.0, 1 - abs(around(frame, middle)) / reach_)
        near = near * near * (3 - 2 * near)
        down, left = down + nod * near, left + look * near
    return down, left


def show_screens():
    """Load the loop's screens and return a function that puts the right one on the monitor."""
    folder = os.path.join(scene.ASSETS, 'generated', 'typing')
    images = {}
    node = next(n for n in bpy.data.materials['Screen'].node_tree.nodes if n.type == 'TEX_IMAGE')

    def show(frame):
        name = str(screen_at(frame))
        if name not in images:
            images[name] = bpy.data.images.load(os.path.join(folder, name + '.png'))
        node.image = images[name]
    return show


def animate(rig):
    bones = rig.data.bones
    rest = {b.name: b.matrix_local.to_quaternion() for b in bones}
    head = {b.name: b.head_local.copy() for b in bones}
    tail = {b.name: b.tail_local.copy() for b in bones}
    up = Vector((0, 0, 1))
    board = bpy.data.objects['Keyboard'].matrix_world.copy()
    tilt = board.to_3x3()
    hands = Hands({(s, f): board.inverted() @ tail[f'{f}_03_{s}'] for s in 'lr' for f in (*FINGERS, 'thumb')})

    def key(name, world, frame):
        """Turn a bone by a world-space rotation given on top of its parent's."""
        bone = rig.pose.bones[name]
        bone.rotation_quaternion = rest[name].inverted() @ world @ rest[name]
        bone.keyframe_insert('rotation_quaternion', frame=frame)

    def limb(a, e, w, target):
        """World rotations of a two-part limb a-e-w that carry w to target, bending in its usual plane."""
        l1, l2 = (e - a).length, (w - e).length
        d = target - a
        dist = min(d.length, (l1 + l2) * 0.999)
        d.normalize()
        along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
        out = e - a
        out = (out - d * out.dot(d)).normalized()
        elbow = a + d * along + out * math.sqrt(max(l1 * l1 - along * along, 0))
        return (e - a).rotation_difference(elbow - a), (w - e).rotation_difference(target - elbow)

    for frame in range(1, LENGTH + 1):
        for side in 'lr':
            wrist = head[f'hand_{side}'] + tilt @ hands.wrist(side, frame)
            upper, lower = limb(head[f'upperarm_{side}'], head[f'lowerarm_{side}'], head[f'hand_{side}'], wrist)
            key(f'upperarm_{side}', upper, frame)
            key(f'lowerarm_{side}', upper.inverted() @ lower, frame)
            key(f'hand_{side}', lower.inverted(), frame)        # the hand itself stays level
            for finger in (*FINGERS, 'thumb'):
                first, second = f'{finger}_01_{side}', f'{finger}_02_{side}'
                target = board @ hands.tip(side, finger, frame) - wrist + head[f'hand_{side}']
                one, two = limb(head[first], head[second], tail[f'{finger}_03_{side}'], target)
                key(first, one, frame)
                key(second, one.inverted() @ two, frame)
        down, left = glance(frame)
        nod = wave(frame, (2, 1.6, 0.0), (5, 0.8, 0.3)) - down
        look = wave(frame, (2, 2.6, 0.6), (3, 1.6, 0.1)) + left
        key('neck_01', turn(up, look * 0.35) @ turn((1, 0, 0), nod * 0.35), frame)
        key('head', turn(up, look * 0.65) @ turn((1, 0, 0), nod * 0.65), frame)
    press_keys(rig, keystrokes())


def press_keys(rig, hits):
    """Dip whichever key is under the fingertip at each hit, with its legend."""
    keys = [o for o in bpy.data.objects if o.name.split('.')[0] == 'Key']
    marks = [o for o in bpy.data.objects if o.name.split('.')[0] == 'Legend']
    board = bpy.data.objects['Keyboard'].matrix_world.inverted()

    def bounds(obj):
        xs, ys = [v.co.x for v in obj.data.vertices], [v.co.y for v in obj.data.vertices]
        return min(xs), max(xs), min(ys), max(ys)
    area = {k: bounds(k) for k in keys}
    dips = {}
    for hit, side, finger, wanted in hits:
        bpy.context.scene.frame_set(hit)
        bone = rig.pose.bones[f'{finger}_03_{side}']
        tip = board @ bone.tail

        def miss(k):
            x0, x1, y0, y1 = area[k]
            return math.hypot(max(x0 - tip.x, 0, tip.x - x1), max(y0 - tip.y, 0, tip.y - y1))
        struck = min(keys, key=miss)
        print('HIT', hit, side, finger, wanted, 'off by mm', round(miss(struck) * 1000, 1), 'height', round(tip.z, 4))
        dips.setdefault(struck.name, []).append(hit)
    for name, frames in dips.items():
        x0, x1, y0, y1 = area[bpy.data.objects[name]]
        group = [bpy.data.objects[name]] + [m for m in marks if x0 <= m.location.x <= x1 and y0 <= m.location.y <= y1]
        for obj in group:
            base = obj.location.z
            for frame in range(1, LENGTH + 1):
                obj.location.z = base - max((KEY_DIP.get(around(frame, h), 0) for h in frames), default=0)
                obj.keyframe_insert('location', index=2, frame=frame)


def head_pass(args, frame):
    """Render the head again with far more samples. With few, the denoiser guesses at the hair afresh each frame and it shimmers."""
    r, cy = bpy.context.scene.render, bpy.context.scene.cycles
    before = r.use_border, r.use_crop_to_border, cy.samples, cy.adaptive_threshold
    r.use_border = r.use_crop_to_border = True
    x0, y0, x1, y1 = HEAD
    r.border_min_x, r.border_max_x, r.border_min_y, r.border_max_y = x0, x1, 1 - y1, 1 - y0
    cy.samples, cy.adaptive_threshold = args.hair, 0.002
    r.filepath = os.path.join(os.path.abspath(args.out), 'head', f'{frame:04d}.png')
    bpy.ops.render.render(write_still=True)
    r.use_border, r.use_crop_to_border, cy.samples, cy.adaptive_threshold = before


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--joints', action='store_true', help='rewrite joints.json and stop')
    parser.add_argument('--out', default=os.path.join(HERE, 'out', 'typing'))
    parser.add_argument('--width', type=int, default=960)
    parser.add_argument('--samples', type=int, default=32)
    parser.add_argument('--frames', default=f'1-{LENGTH}')
    parser.add_argument('--crop')
    parser.add_argument('--hair', type=int, default=0, help='samples for a second pass over the head, blended in by blend_head.py')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    if args.joints:
        save_joints()
        return
    scene.build()
    scene.settings(args)
    view = bpy.context.scene
    view.render.fps, view.frame_start, view.frame_end = FPS, 1, LENGTH
    view.render.use_persistent_data = True       # keeps the still parts of the scene loaded between frames
    animate(skeleton())
    show = show_screens()
    os.makedirs(args.out, exist_ok=True)
    first, last = (int(n) for n in (args.frames.split('-') * 2)[:2])
    # The first frame Blender draws comes out slightly different from the rest, so draw it twice.
    for frame in (first, *range(first, last + 1)):
        started = time.time()
        show(frame)
        view.frame_set(frame)
        view.render.filepath = os.path.join(os.path.abspath(args.out), f'{frame:04d}.png')
        bpy.ops.render.render(write_still=True)
        if args.hair:
            head_pass(args, frame)
        print(f'FRAME {frame} {time.time() - started:.1f}s', flush=True)


if __name__ == '__main__':
    main()
