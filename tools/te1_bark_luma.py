#!/usr/bin/env python3
"""te1_bark_luma.py - the TRUNK/BRANCH brightness metric (TE2, planner 13:26 fix b:
"measure trunk luma ez vs v1 trunk").

The two PNGs are the SAME kind shot by the sheet rig in both arms (`--kinds oak_large
--arms v1,ez`): the rig fits the camera to the nearest instance of that kind, so the
trunk stands in the middle of the frame, running from under the crown to the ground.
This tool reads a strip there - a crop, not a colour mask, because bark and leaf are
distinguished by WHERE they are, not by what colour they happen to be - and prints the
mean Rec.709 luma, the mean saturation and the mean RGB of both arms.

Usage: tools/te1_bark_luma.py <v1.png> <ez.png> [--crop 0.46,0.54,0.60,0.90]
The default crop is the trunk strip of a fitted sheet: x 46-54 % of the width, y 60-90 %
of the height (below the crown, above the grass line).
"""
import sys

import numpy as np
from PIL import Image


def stats(img: np.ndarray) -> tuple[float, float, tuple[float, float, float]]:
    """Mean luma, mean saturation (max-min over max) and mean RGB of a pixel set."""
    mx = img.max(axis=-1)
    mn = img.min(axis=-1)
    luma = (0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2])
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0.0)
    return float(luma.mean()), float(sat.mean()), tuple(round(float(c), 1) for c in img.reshape(-1, 3).mean(axis=0))


def main() -> int:
    args = [a for a in sys.argv[1:]]
    crop = (0.46, 0.54, 0.60, 0.90)
    if '--crop' in args:
        i = args.index('--crop')
        crop = tuple(float(v) for v in args[i + 1].split(','))
        args = args[:i] + args[i + 2:]
    if len(args) != 2:
        print(__doc__)
        return 2
    out = []
    for p in args:
        a = np.asarray(Image.open(p).convert('RGB'), dtype=np.float32) / 255.0
        h, w, _ = a.shape
        x0, x1, y0, y1 = (int(crop[0] * w), int(crop[1] * w), int(crop[2] * h), int(crop[3] * h))
        out.append((p, stats(a[y0:y1, x0:x1]), stats(a)))
    (n1, s1, f1), (n2, s2, f2) = out[0], out[1]
    print(f"crop {crop[0]:.2f}-{crop[1]:.2f} x {crop[2]:.2f}-{crop[3]:.2f}  (trunk strip)")
    print(f"{'trunk mean luma':<22} {s1[0] * 255:6.1f}   {s2[0] * 255:6.1f}   ez/v1 {s2[0] / max(s1[0], 1e-6) * 100:5.1f} %")
    print(f"{'trunk mean sat':<22} {s1[1] * 100:6.1f} %  {s2[1] * 100:6.1f} %   ez/v1 {s2[1] / max(s1[1], 1e-6) * 100:5.1f} %")
    print(f"{'trunk mean RGB':<22} {str(s1[2]):<18}{str(s2[2])}")
    print(f"{'whole frame luma':<22} {f1[0] * 255:6.1f}   {f2[0] * 255:6.1f}   ez/v1 {f2[0] / max(f1[0], 1e-6) * 100:5.1f} %")
    print(f'files: {n1}  |  {n2}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
