"""Solve MPFB's face-shape controls to proportions measured from reference photos.

Prints a FACE dictionary for person.py. Only the ratios below are stored; no photo is used here.
Units: 1.0 = distance between the pupils. x is from the face's centre line, v is below the pupils.
Run: blender -b -P render/desk/fit_face.py
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from person import MACRO, mpfb  # noqa: E402

CAMERA = 5.0  # selfie distance in pupil distances; near cameras enlarge the nose and mouth
FRONT = {  # name: (target, weight)
    'mouth_half': (0.456, 3), 'mouth_v': (0.975, 2), 'lip_top': (0.828, 3), 'lip_bottom': (1.203, 3),
    'nose_half': (0.316, 3), 'nose_base': (0.62, 2), 'chin_v': (1.747, 2),
    'jaw_mouth': (0.88, 1.5), 'jaw_low': (0.67, 1), 'cheek': (0.95, 1.5),
}
PROFILE = {'nose_over_lip': (0.14, 2), 'nose_over_chin': (0.18, 2), 'nose_over_brow': (0.34, 1.5)}
PAIRS = [  # (negative, positive)
    *((f'{a}-decr', f'{a}-incr') for a in (
        'head/head-scale-horiz', 'head/head-scale-vert', 'head/head-fat', 'chin/chin-height', 'chin/chin-width',
        'chin/chin-prominent', 'chin/chin-prognathism', 'chin/chin-bones', 'nose/nose-scale-vert',
        'nose/nose-scale-horiz', 'nose/nose-width2', 'nose/nose-width3', 'nose/nose-scale-depth',
        'nose/nose-point-width', 'nose/nose-volume', 'mouth/mouth-scale-horiz', 'mouth/mouth-scale-depth',
        'mouth/mouth-lowerlip-height', 'mouth/mouth-upperlip-height', 'mouth/mouth-lowerlip-volume',
        'mouth/mouth-upperlip-volume', 'cheek/x-cheek-volume', 'cheek/x-cheek-bones')),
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
    base = read(body.shape_key_add(name='mix', from_mix=True))
    basis = read(body.data.shape_keys.key_blocks[0])

    def delta(name):
        total = np.zeros((n, 3))
        for full in ([name.replace('/x-', f'/{s}-') for s in 'lr'] if '/x-' in name else [name]):
            key = targets.load_target(body, os.path.join(root, full + '.target.gz'), weight=0.0, name=full.replace('/', '_'))
            key = key or body.data.shape_keys.key_blocks[-1]
            total += read(key) - basis
        return total

    deltas = [(delta(a), delta(b)) for a, b in PAIRS]
    groups = {g.name: g.index for g in body.vertex_groups}

    def member(name):
        return np.array([any(g.group == groups[name] and g.weight > 0.5 for g in v.groups) for v in body.data.vertices])

    skin, lips, ears = member('body'), member('lips'), member('ears')
    left, right = member('helper-l-eye'), member('helper-r-eye')

    def measure(w):
        co = base.copy()
        for x, (neg, pos) in zip(w, deltas):
            co += -x * neg if x < 0 else x * pos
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

        def width(level):
            return np.sort(u[face & (np.abs(v - level) < 0.09)])[-3:].mean()

        return np.array([u[corner], v[corner], top, bottom, np.sort(u[wing])[-3:].mean(), v[under].max(), v[chin].max(),
                         width(0.975), width(1.35), width(0.0),
                         y[lip_mid].min() - y[tip], y[chin].min() - y[tip],
                         y[mid & (v < -0.25) & (v > -0.5)].min() - y[tip]])

    goals = {**FRONT, **PROFILE}
    want, weight = (np.array([g[i] for g in goals.values()]) for i in (0, 1))
    w = np.zeros(len(PAIRS))
    start = measure(w)
    for _ in range(12):
        m = measure(w)
        jac = np.stack([(measure(w + 0.08 * e) - measure(w - 0.08 * e)) / 0.16 for e in np.eye(len(w))], 1)
        a, b = jac * weight[:, None], (want - m) * weight
        ridge = 0.10
        step = np.linalg.solve(a.T @ a + ridge ** 2 * np.eye(len(w)), a.T @ b - ridge ** 2 * w)
        w = np.clip(w + 0.6 * step, -0.7, 0.7)
    end = measure(w)
    for name, t, s, e in zip(goals, want, start, end):
        print(f'FIT {name:15s} photo {t:.3f}  generic {s:.3f}  fitted {e:.3f}')
    print('FACE', {PAIRS[i][int(x > 0)]: round(abs(float(x)), 2) for i, x in enumerate(w) if abs(x) > 0.03})


if __name__ == '__main__':
    main()
