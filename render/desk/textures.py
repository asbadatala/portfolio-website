"""Makes the generated textures: the cable-knit height map, the monitor's code editor and the marble floor.

Run: uv run --with numpy --with pillow python render/desk/textures.py [typing]
'typing' makes only the screens for the typing loop, one per keystroke.
"""
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

import typing_plan

HERE = Path(__file__).parent
ROOT = HERE.parent.parent
OUT = HERE / 'assets' / 'generated'

# One repeat of the sweater, in metres. scene materials read the same numbers.
KNIT_W, KNIT_H = 0.176, 0.108
PX = 8000  # pixels per metre


def strand(x, centre, width):
    return np.sqrt(np.clip(1 - ((x - centre) / width) ** 2, 0, 1))


def rope(x, y, centre, amp, width, pitch, mirror=1):
    """Two strands crossing over each other; the one in front is raised."""
    h = np.zeros_like(x)
    for k in (0, np.pi):
        phase = np.pi * y / pitch * mirror + k
        lift = 0.5 + 0.5 * np.sin(phase)
        body = strand(x, centre + amp * np.cos(phase), width)
        h = np.maximum(h, body * (0.45 + 0.55 * lift))
    return h


def cable_knit():
    w, h = round(KNIT_W * PX), round(KNIT_H * PX)
    y, x = np.mgrid[0:h, 0:w] / PX
    height = np.full((h, w), 0.10)
    # Rope cable (2 strands) near the left, braid (mirrored ropes) near the middle.
    height = np.maximum(height, rope(x, y, 0.030, 0.0055, 0.0062, 0.036))
    for side in (-1, 1):
        height = np.maximum(height, rope(x, y, 0.118 + side * 0.0088, 0.0048, 0.0060, 0.027, side))
    # Plain ribs and small ladder stitches between the cables.
    for c in (0.004, 0.009, 0.049, 0.054, 0.084, 0.089, 0.148, 0.153, 0.168, 0.173):
        height = np.maximum(height, 0.42 * strand(x, c, 0.0022))
    for c in (0.0145, 0.0445, 0.0945, 0.1415):
        bead = 0.5 + 0.5 * np.cos(2 * np.pi * y / 0.0045)
        height = np.maximum(height, 0.36 * strand(x, c, 0.0022) * bead)
    for c in (0.062, 0.069, 0.076, 0.1605):
        height = np.maximum(height, 0.26 * strand(x, c, 0.0030))
    # Individual V stitches everywhere.
    col = 0.0032
    u = (x % col) / col - 0.5
    v = y / 0.0024 + np.abs(u) * 1.5
    stitch = (0.5 + 0.5 * np.cos(2 * np.pi * v)) * (1 - (2 * np.abs(np.abs(u) - 0.25) * 2) ** 2)
    height = np.clip(height * 0.86 + 0.14 * np.clip(stitch, 0, 1), 0, 1)
    Image.fromarray((height * 65535).astype(np.uint16)).save(OUT / 'cable_knit.png')


KEYWORDS = re.compile(r'\b(import|from|as|def|return|if|elif|else|for|in|not|and|or|is|with|while|try|except|lambda|class|None|True|False)\b')
TOKENS = re.compile(r'(?P<comment>#.*)|(?P<string>\"\"\"[^\"]*\"\"\"|\'[^\']*\'|`[^`]*`|"[^"]*")|(?P<number>\b\d[\d.]*\b)|(?P<call>\b\w+(?=\())|(?P<word>\w+)|(?P<other>\W)')
# The usual dark-theme hues, muted so the screen does not draw the eye.
COLOURS = {'comment': '#5f6f55', 'string': '#a98a7b', 'number': '#a3ad9a', 'call': '#b8b69c', 'word': '#9db3bf', 'other': '#b4b2ae'}
KEYWORD, STATUS_BAR = '#a48ba2', '#6b7c55'


def code_editor(out='screen.png', new=None, selected=False):
    """A dark editor window showing this render's own scene.py, from the camera down.

    With new, the file stops where the typing loop starts and new is what has been written since.
    """
    w, h = 2560, 1500
    font_path = '/System/Library/Fonts/Menlo.ttc'
    mono, small = ImageFont.truetype(font_path, 27), ImageFont.truetype(font_path, 23)
    img = Image.new('RGB', (w, h), '#1e1e1e')
    d = ImageDraw.Draw(img)
    d.rectangle((0, 0, w, 52), fill='#323233')
    for i, c in enumerate(('#c0776f', '#c2a566', '#7a9b71')):
        d.ellipse((24 + i * 38, 16, 44 + i * 38, 36), fill=c)
    d.rectangle((0, 52, 84, h), fill='#333333')
    for i in range(6):
        d.rounded_rectangle((24, 84 + i * 84, 60, 120 + i * 84), 7, outline='#858585' if i else '#ffffff', width=4)
    d.rectangle((84, 52, 520, h), fill='#252526')
    d.text((112, 72), 'EXPLORER', font=small, fill='#bbbbbb')
    names = sorted(p.name for p in HERE.iterdir() if p.suffix in ('.py', '.md'))
    for i, name in enumerate(['portfolio', '  render', '    desk', *('      ' + n for n in names)]):
        y = 118 + i * 40
        if name.strip() == 'scene.py':
            d.rectangle((84, y - 5, 520, y + 34), fill='#37373d')
        d.text((112, y), name, font=small, fill='#cccccc')
    d.rectangle((520, 52, w, 104), fill='#252526')
    d.rectangle((520, 52, 790, 104), fill='#1e1e1e')
    d.text((556, 64), 'scene.py', font=small, fill='#ffffff')
    d.text((826, 64), 'person.py', font=small, fill='#969696')
    lines = (HERE / 'scene.py').read_text().splitlines()
    first = lines.index('def camera():')
    added = new.split('\n') if new else []
    if new is not None:
        lines = lines[:first + typing_plan.KEPT] + added
    advance = mono.getlength('m')
    for row, line in enumerate(lines[first:first + 34]):
        y = 124 + row * 38
        if selected and row >= typing_plan.KEPT:
            d.rectangle((650, y - 3, 650 + advance * len(line), y + 35), fill='#3f4a38')
        d.text((544, y), f'{first + row + 1:>4}', font=mono, fill='#858585')
        x = 650
        for m in TOKENS.finditer(line):
            text = m.group()
            colour = KEYWORD if KEYWORDS.fullmatch(text) else COLOURS[m.lastgroup]
            d.text((x, y), text, font=mono, fill=colour)
            x += advance * len(text)
    for row, line in enumerate(lines[first - 60:first + 110]):
        ink = len(line.strip())
        x0 = 2360 + (len(line) - ink) * 2
        if ink:
            d.line((x0, 124 + row * 6, min(x0 + ink * 2, 2540), 124 + row * 6), fill='#6b7480', width=3)
    d.rectangle((0, h - 44, w, h), fill=STATUS_BAR)
    d.text((24, h - 37), 'main', font=small, fill='#ffffff')
    d.text((w - 620, h - 37), f'Ln {first + 13 if new is None else len(lines)}, Col {18 if new is None else len(lines[-1]) + 1}   UTF-8   Python', font=small, fill='#ffffff')
    img.save(OUT / out)


def typing_screens():
    """Every screen the typing loop shows, named as typing_plan.screen_at names them."""
    folder = OUT / 'typing'
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob('*.png'):
        old.unlink()
    bits = typing_plan.pieces()
    for name in {typing_plan.screen_at(frame) for frame in range(1, typing_plan.LENGTH + 1)}:
        chosen = name == 'selected'
        code_editor(f'typing/{name}.png', ''.join(bits if chosen else bits[:name]), selected=chosen)


VEINS, PATCHES = 0.9, 0.35     # how much of the marble's veining, and of its yellow and green patches, to keep


def soften(img):
    """Fade the veins towards the stone around them, and the stone's own yellow and green patches towards its average hue."""
    small = img.resize((img.width // 8, img.height // 8), Image.Resampling.BOX)
    base = small.filter(ImageFilter.GaussianBlur(28)).resize(img.size, Image.Resampling.BICUBIC)
    photo, base = np.asarray(img).astype(np.float32), np.asarray(base).astype(np.float32)
    out = base + (photo - base) * VEINS
    grey = out.mean(axis=2, keepdims=True)
    hue = out / grey
    average = hue.mean(axis=(0, 1), keepdims=True)
    return Image.fromarray(np.clip(grey * (average + (hue - average) * PATCHES), 0, 255).astype(np.uint8))


def marble():
    """The site's own marble floor, with softened veins, and the sparkle near its bottom-right corner filled from the plain stone around it."""
    img = Image.open(ROOT / 'public' / 'objects' / 'marble-floor.png').convert('RGB')
    x0, y0, x1, y1 = box = (4176, 3024, 4736, 3584)
    patch = np.asarray(img.crop(box)).astype(float)
    yy, xx = np.mgrid[0:y1 - y0, 0:x1 - x0]
    far = np.hypot((xx - 365) / 1.05, yy - 325)
    hole = np.clip((205 - far) / 50, 0, 1)            # 1 over the sparkle, fading out around it

    steps = np.arange(x1 - x0)
    kernel = np.exp(-0.5 * ((steps[:, None] - steps) / 90) ** 2)

    def blur(a):
        return kernel @ a @ kernel
    keep = (hole == 0).astype(float)
    weight = blur(keep)
    fill = np.stack([blur(patch[..., c] * keep) / weight for c in range(3)], axis=2)
    grain = np.random.default_rng(2).normal(0, 1.0, patch.shape)
    patch += (fill + grain - patch) * hole[..., None]
    img.paste(Image.fromarray(np.clip(patch, 0, 255).astype(np.uint8)), (x0, y0))
    soften(img).save(OUT / 'marble.png')


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    if 'typing' in sys.argv:
        typing_screens()
    else:
        cable_knit()
        code_editor()
        marble()
