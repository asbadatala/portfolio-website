"""Blend the high-quality head pass from `animate.py --hair` into its frames, fading out at the edges.

  uv run --with numpy --with pillow python render/desk/blend_head.py FRAMES_DIR   (writes FRAMES_DIR/final)

The site's loop, about three hours on an M-series Mac:
  blender -b -P render/desk/animate.py -- --width 3840 --samples 32 --hair 512 --out FRAMES_DIR
  (blend, as above)
  ffmpeg -framerate 24 -i FRAMES_DIR/final/%04d.png -vf scale=out_color_matrix=bt709:out_range=tv -c:v libx264 -preset slow \\
    -crf 19 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc iec61966-2-1 -movflags +faststart -an typing.mp4
The sRGB transfer tag matters: tagged bt709, Macs play it lighter than the still it sits on.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HEAD = (0.4375, 0.25, 0.5125, 0.375)         # as in animate.py


def main():
    folder = Path(sys.argv[1])
    (folder / 'final').mkdir(exist_ok=True)
    for path in sorted(folder.glob('[0-9]*.png')):
        full = np.asarray(Image.open(path).convert('RGB')).astype(float)
        head = np.asarray(Image.open(folder / 'head' / path.name).convert('RGB')).astype(float)
        h, w = head.shape[:2]
        x, y = round(HEAD[0] * full.shape[1]), round(HEAD[1] * full.shape[0])
        edge = [np.minimum(np.arange(n), np.arange(n)[::-1]) / (n * 0.08) for n in (h, w)]
        mask = np.clip(np.minimum.outer(*edge), 0, 1)[..., None]
        full[y:y + h, x:x + w] += (head - full[y:y + h, x:x + w]) * mask
        Image.fromarray(full.round().astype(np.uint8)).save(folder / 'final' / path.name)


if __name__ == '__main__':
    main()
