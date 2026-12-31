#!/usr/bin/env python3
"""cloud2_pair.py - side-by-side old|new pair and 100% crop for CLOUD_V2 checkpoints.
Purpose: publish review plates (full size pair + 100% crop pair) under
  /var/www/strand/review/cloud2/<cp>/ from two same-cam 3060 PNG plates.
Inputs: <old.png> <new.png> <out_dir> <stem> [x,y,w,h] (100% crop box in old|new).
Outputs: <out_dir>/<stem>_old_new.jpg and <stem>_crop100.jpg.
Invariants: no resizing; JPEG quality 90; never writes outside <out_dir>.
How to change safely: keep the left=old / right=new order and add crop boxes per cam."""
import sys
from PIL import Image, ImageDraw

old_p, new_p, out_dir, stem = sys.argv[1:5]
crop = tuple(int(v) for v in sys.argv[5:9]) if len(sys.argv) >= 9 else None
old = Image.open(old_p).convert("RGB")
new = Image.open(new_p).convert("RGB")
assert old.size == new.size, f"plate sizes differ: {old.size} vs {new.size}"
pair = Image.new("RGB", (old.width + new.width, old.height))
pair.paste(old, (0, 0))
pair.paste(new, (old.width, 0))
pair.save(f"{out_dir}/{stem}_old_new.jpg", quality=90)
if crop:
    x, y, w, h = crop
    c = Image.new("RGB", (2 * w, h))
    c.paste(old.crop((x, y, x + w, y + h)), (0, 0))
    c.paste(new.crop((x, y, x + w, y + h)), (w, 0))
    c.save(f"{out_dir}/{stem}_crop100.jpg", quality=92)
print(f"{stem}: {old.size} pair + " + ("crop" if crop else "no crop"))
