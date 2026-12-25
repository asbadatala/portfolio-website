"""Solve MPFB's face-shape controls to proportions measured from reference photos.

Prints a FACE dictionary for person.py. Only the ratios below are stored; no photo is used here.
Units: 1.0 = distance between the pupils. x is from the face's centre line, v is below the pupils.
Run: blender -b -P render/desk/fit_face.py
"""
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from person import BY_EYE, MACRO, mpfb  # noqa: E402

CAMERA = 5.0  # selfie distance in pupil distances; near cameras enlarge the nose and mouth
FRONT = {  # name: (target, weight)
    'mouth_half': (0.456, 3), 'mouth_v': (0.975, 2), 'lip_top': (0.828, 3), 'lip_bottom': (1.203, 3),
    'nose_half': (0.316, 3), 'nose_base': (0.62, 2), 'chin_v': (1.747, 2),
    'jaw_mouth': (0.88, 1.5), 'jaw_low': (0.67, 1), 'cheek': (0.95, 1.5),
}
# From a photo square to his right side: how far each part sits behind the tip of the nose, and the heights of the
# nose tip, the fold under the lower lip and the throat, a chin's length behind the chin.
PROFILE = {
    'depth_forehead': (0.13, 2), 'depth_brow': (0.18, 2), 'depth_nose_base': (0.27, 2), 'depth_upper_lip': (0.247, 4),
    'depth_lower_lip': (0.332, 4), 'depth_fold': (0.47, 4), 'depth_chin': (0.484, 4), 'nose_v': (0.45, 2), 'throat_v': (1.68, 1.5),
}
# The same photo's outline, front to back and top to bottom, as (vertex of the base mesh, depth behind the nose tip, height
# below the pupils). The second block is off the centre line, on both sides, and also gives the distance from it.
OUTLINE = {
    'hairline': (251, 0.275, -0.82), 'forehead': (3750, 0.195, -0.60), 'brow': (234, 0.18, -0.36), 'bridge': (169, 0.235, -0.12),
    'nose_mid': (135, 0.155, 0.11),
    'nose_low': (131, 0.10, 0.20), 'nose_front': (164, 0.035, 0.31), 'tip': (5054, 0.0, 0.47), 'nose_under': (302, 0.035, 0.57),
    'septum': (307, 0.10, 0.61), 'nose_base': (343, 0.27, 0.68), 'lip_top': (362, 0.245, 0.85), 'upper_lip': (467, 0.265, 0.95),
    'lips_meet': (493, 0.365, 1.01), 'lower_lip': (495, 0.325, 1.09), 'lip_bottom': (492, 0.365, 1.20), 'fold': (724, 0.47, 1.30),
    'chin': (733, 0.482, 1.45), 'chin_low': (5162, 0.485, 1.53), 'chin_turn': (5171, 0.57, 1.69), 'under_chin': (747, 0.80, 1.775),
    'under_jaw': (783, 0.98, 1.75), 'throat': (787, 1.23, 1.70), 'neck': (791, 1.30, 2.02),
}
SIDES = {
    'nostril_wing': (11673, 0.325, 0.42, 0.57), 'nostril_edge': (7145, 0.155, 0.21, 0.625), 'nose_side': (7049, 0.215, 0.16, 0.45),
    'lip_side': (7211, 0.195, 0.285, 0.92), 'mouth_corner': (7162, 0.430, 0.51, 1.03),
}
TIP = -0.70                                 # where the nose tip sits, in front of the pupils' centres
PAIRS = [  # (negative, positive)
    *((f'{a}-decr', f'{a}-incr') for a in (
        'head/head-scale-horiz', 'head/head-fat', 'chin/chin-height', 'chin/chin-width',
        'chin/chin-prominent', 'chin/chin-prognathism', 'chin/chin-bones', 'nose/nose-scale-vert',
        'nose/nose-scale-horiz', 'nose/nose-width2', 'nose/nose-width3', 'nose/nose-scale-depth',
        'nose/nose-point-width', 'mouth/mouth-scale-horiz', 'mouth/mouth-scale-depth',
        'mouth/mouth-lowerlip-height', 'mouth/mouth-upperlip-height', 'mouth/mouth-lowerlip-volume',
        'mouth/mouth-upperlip-volume', 'chin/chin-jaw-drop', 'nose/nose-hump', 'nose/nose-septumangle',
        'neck/neck-double', 'cheek/x-cheek-volume', 'cheek/x-cheek-bones')),
    ('mouth/mouth-trans-up', 'mouth/mouth-trans-down'), ('mouth/mouth-trans-backward', 'mouth/mouth-trans-forward'),
    ('nose/nose-trans-up', 'nose/nose-trans-down'), ('nose/nose-trans-backward', 'nose/nose-trans-forward'),
    ('forehead/forehead-trans-backward', 'forehead/forehead-trans-forward'),
]


def main():
    human, targets = mpfb('HumanService'), mpfb('TargetService')
    macro = targets.get_default_macro_info_dict()
    macro.update(MACRO)
    body = human.create_human(macro_detail_dict=macro)
    n = len(body.data.vertices)

    def read(key):
        out = np.empty(n * 3)
        key.data.foreach_get('co', out)
        return out.reshape(-1, 3)

    root = mpfb('LocationService').get_mpfb_data('targets')
    basis = read(body.data.shape_keys.key_blocks[0])

    def delta(name):
        total = np.zeros((n, 3))
        for full in ([name.replace('/x-', f'/{s}-') for s in 'lr'] if '/x-' in name else [name]):
            key = targets.load_target(body, os.path.join(root, full + '.target.gz'), weight=0.0, name=full.replace('/', '_'))
            key = key or body.data.shape_keys.key_blocks[-1]
            total += read(key) - basis
        return total

    base = read(body.shape_key_add(name='mix', from_mix=True)) + sum(w * delta(name) for name, w in BY_EYE.items())
    deltas = [(delta(a), delta(b)) for a, b in PAIRS]
    groups = {g.name: g.index for g in body.vertex_groups}

    def member(name):
        return np.array([any(g.group == groups[name] and g.weight > 0.5 for g in v.groups) for v in body.data.vertices])

    skin, lips, ears = member('body'), member('lips'), member('ears')
    left, right = member('helper-l-eye'), member('helper-r-eye')

    def shaped(w):
        co = base.copy()
        for x, (neg, pos) in zip(w, deltas):
            co += -x * neg if x < 0 else x * pos
        return co

    def measure(w):
        co = shaped(w)
        el, er = co[left].mean(0), co[right].mean(0)
        unit = np.linalg.norm(el - er)
        p = (co - (el + er) / 2) / unit
        x, y, z = p.T
        near = CAMERA / (CAMERA + y - p[left | right, 1].min())  # the face looks towards -y
        u, v = x * near, -z * near
        face = skin & ~ears & (y < 0.75) & (v > -0.8) & (v < 2.2)
        mid = face & (np.abs(x) < 0.06)
        lip_mid = lips & (np.abs(x) < 0.1)
        top, bottom = v[lip_mid].min(), v[lip_mid].max()
        corner = np.argmax(np.where(lips, u, -9))
        nose = mid & (v > 0.1) & (v < top - 0.05)
        tip = np.argmin(np.where(nose, y, 9))
        wing = face & (y < y[tip] + 0.42) & (np.abs(v - v[tip]) < 0.14) & (np.abs(u) < 0.45)
        under = mid & (v > v[tip]) & (v < top) & (y < y[tip] + 0.30)
        chin = mid & (v > bottom + 0.15) & (y < y[tip] + 0.65)

        split = (top + bottom) / 2
        throat = skin & (np.abs(x) < 0.12) & (np.abs(y - y[tip] - 1.28) < 0.10) & (v > 0.9) & (v < 2.4)

        line = np.flatnonzero(mid & (y < y[tip] + 0.8))
        line = np.array([i for i in line if y[i] < y[line][np.abs(v[line] - v[i]) < 0.08].min() + 0.03])  # not inside the mouth
        line = line[np.argsort(v[line])]

        def front(low, high):
            return np.interp(np.linspace(low, high, 5), v[line], y[line]).mean()

        def width(level):
            return np.sort(u[face & (np.abs(v - level) < 0.09)])[-3:].mean()

        return np.array([u[corner], v[corner], top, bottom, np.sort(u[wing])[-3:].mean(), v[under].max(), v[chin].max(),
                         width(0.975), width(1.35), width(0.0),
                         *(front(a, b) - y[tip] for a, b in ((-0.70, -0.50), (-0.42, -0.30))), y[under].max() - y[tip],
                         y[lip_mid & (v < split)].min() - y[tip], y[lip_mid & (v > split)].min() - y[tip],
                         front(bottom + 0.05, bottom + 0.15) - y[tip], front(1.42, 1.58) - y[tip], v[tip], v[throat].max()])

    goals = {**FRONT, **PROFILE}
    want, weight = (np.array([g[i] for g in goals.values()]) for i in (0, 1))
    w = np.zeros(len(PAIRS))
    start = measure(w)
    for _ in range(12):
        m = measure(w)
        jac = np.stack([(measure(w + 0.08 * e) - measure(w - 0.08 * e)) / 0.16 for e in np.eye(len(w))], 1)
        a, b = jac * weight[:, None], (want - m) * weight
        ridge = 0.45
        step = np.linalg.solve(a.T @ a + ridge ** 2 * np.eye(len(w)), a.T @ b - ridge ** 2 * w)
        w = np.clip(w + 0.6 * step, -0.7, 0.7)
    end = measure(w)
    for name, t, s, e in zip(goals, want, start, end):
        print(f'FIT {name:15s} photo {t:.3f}  generic {s:.3f}  fitted {e:.3f}')
    print('FACE', {PAIRS[i][int(x > 0)]: round(abs(float(x)), 2) for i, x in enumerate(w) if abs(x) > 0.03})

    outline(shaped(w), left, right)


def outline(co, left, right):
    """Print SCULPT: what is left between the fitted head and the photo's outline, as moves of points on the skin."""
    el, er = co[left].mean(0), co[right].mean(0)
    unit, eyes = np.linalg.norm(el - er), (el + er) / 2
    at = (co - eyes) / unit
    print('SCULPT_EYES', [round(float(c), 4) for c in eyes], round(float(unit), 4))
    for name, (vertex, *goal) in {**OUTLINE, **SIDES}.items():
        out, depth, height = goal if len(goal) == 3 else (0, *goal)
        here = at[vertex]
        move = np.array([math.copysign(out, here[0]) if out else here[0], TIP + depth, -height]) - here
        print(f"    '{name}': ({', '.join(f'{c:.3f}' for c in (*here, *move))}),")


if __name__ == '__main__':
    main()
