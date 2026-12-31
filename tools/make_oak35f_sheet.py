#!/usr/bin/env python3
"""make_oak35f_sheet.py - OAK3-5f item 0: build the LOCAL side-by-side sheet of ref12
and our three seed plates at the same tree height in px. Writes only to
~/.strand-team/oak35f_sheet.png (never published). Read-only on the sources.
"""
import os
from PIL import Image, ImageDraw

ITEMS = [
    ('ref1 (target)', '/home/user/voxel_3js/strand_refs/oak_1115/ref1.jpg', (0, 500, 4000, 4400)),
    ('N1 s1', '/var/www/strand/review/oak1/n1_s1_full.png', (350, 80, 1200, 800)),
    ('N1 s2', '/var/www/strand/review/oak1/n1_s2_full.png', (350, 80, 1200, 800)),
    ('N1 s3', '/var/www/strand/review/oak1/n1_s3_full.png', (350, 80, 1200, 800)),
]
H = 560
panels = []
for label, path, box in ITEMS:
    im = Image.open(path).convert('RGB').crop(box)
    w = max(1, round(im.width * H / im.height))
    im = im.resize((w, H), Image.LANCZOS)
    panels.append((label, im))
W = sum(p.width for _, p in panels) + 24 * (len(panels) + 1)
out = Image.new('RGB', (W, H + 60), (245, 245, 245))
d = ImageDraw.Draw(out)
x = 24
for label, im in panels:
    out.paste(im, (x, 40))
    d.text((x, 12), label, fill=(10, 10, 10))
    x += im.width + 24
dest = os.path.expanduser('~/.strand-team/oak35f_sheet.png')
os.makedirs(os.path.dirname(dest), exist_ok=True)
out.save(dest)
print('wrote', dest, out.size)
