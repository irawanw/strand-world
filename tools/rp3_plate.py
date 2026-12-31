#!/usr/bin/env python3
# rp3_plate.py - RP3: stack the a|b|c|d (or any) frameRec strips into one labelled
# eye-review plate. Each input strip is a 12x2 grid of the crop at 3x; we downscale
# each to a fixed width and drop a caption bar naming the arm + its strict dot count.
# Usage: rp3_plate.py OUT.jpg W=2400 "LABEL||path" ["LABEL||path" ...]
import sys
import numpy as np
from PIL import Image, ImageDraw

out = sys.argv[1]
W = int(sys.argv[2])
items = sys.argv[3:]
bar = 46
tiles = []
for it in items:
    label, path = it.rsplit('||', 1)
    im = Image.open(path).convert('RGB')
    w, h = im.size
    im = im.resize((W, int(h * W / w)))
    canvas = Image.new('RGB', (W, im.size[1] + bar), (20, 20, 20))
    d = ImageDraw.Draw(canvas)
    d.rectangle([0, 0, W, bar], fill=(0, 0, 0))
    d.text((10, 12), label, fill=(255, 212, 0))
    canvas.paste(im, (0, bar))
    tiles.append(canvas)
Htot = sum(t.size[1] for t in tiles)
plate = Image.new('RGB', (W, Htot), (0, 0, 0))
y = 0
for t in tiles:
    plate.paste(t, (0, y)); y += t.size[1]
plate.save(out, quality=88)
print('wrote', out, plate.size)
