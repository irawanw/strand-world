#!/usr/bin/env python3
"""pop_pair.py - cut the pop detector's BEFORE/AFTER pair out of the frames it already
pulled, so the planner reviews the worst region without another boot on the 3060.

Purpose: RL2.9c step 5 wants `/review/rl29c/c1_walk_before.jpg | after` = the frame of
  the WORST pop region, full size. `tools/pop_detect.mjs` already ships every walk frame
  back to `bench/pop/<task>/fNNN.jpg` (960x540 here), so the pair is a file copy plus a
  label - no GPU, no Chrome, no flock.
Usage: python3 tools/pop_pair.py <before-task> <after-task> <frame> [--out DIR]
  e.g. python3 tools/pop_pair.py rl29c_real rl29c_final_real 9
  Reads  bench/pop/<task>.json + bench/pop/<task>/fNNN.jpg
  Writes <out>/c1_walk_before.jpg, <out>/c1_walk_after.jpg (both FULL SIZE, uncropped)
         <out>/c1_walk_pair.jpg (the two side by side, the region box drawn on each)
Invariants: the frames are copied at their native resolution - the review is about a
  1-2 px dash field, so nothing is scaled; the box is drawn on the PAIR sheet only, so
  the before/after files are what the page rendered. The tile index is the detector's
  SCREEN grid (cols x rows over the frame), not a world tile.
How to change safely: if the detector's --res changes, the box math follows meta.res;
  do not hand-crop - the whole point is that both sides are the same camera frame.
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
argv = sys.argv[1:]


def arg(name, dflt=None):
    return argv[argv.index(name) + 1] if name in argv else dflt


if len(argv) < 3 or argv[0].startswith('--'):
    raise SystemExit(__doc__)

before_task, after_task, frame = argv[0], argv[1], int(argv[2])
out = Path(arg('--out', str(ROOT / 'bench' / 'review' / 'rl29c')))
out.mkdir(parents=True, exist_ok=True)


def load(task):
    meta = json.loads((ROOT / 'bench' / 'pop' / f'{task}.json').read_text())
    path = ROOT / 'bench' / 'pop' / task / f'f{frame:03d}.jpg'
    worst = max(meta['pops'], key=lambda p: p['deltaPx'])
    return meta, worst, Image.open(path).convert('RGB')


bm, bw, bimg = load(before_task)
am, aw, aimg = load(after_task)
cols, rows = (int(x) for x in bm['meta']['tiles'].split('x'))


def box(meta, tile):
    w, h = meta['meta']['res'].split('x')
    tw, th = int(w) // cols, int(h) // rows
    tx, ty = tile
    return tx * tw, ty * th, (tx + 1) * tw, (ty + 1) * th


bimg.save(out / 'c1_walk_before.jpg', quality=92)
aimg.save(out / 'c1_walk_after.jpg', quality=92)

pair = Image.new('RGB', (bimg.width + aimg.width + 8, bimg.height + 22), (16, 16, 16))
pair.paste(bimg, (0, 22))
pair.paste(aimg, (bimg.width + 8, 22))
d = ImageDraw.Draw(pair)
d.text((6, 6), f'BEFORE {before_task}: tile {bw["tileXY"]} +{bw["deltaPx"]} px '
               f'(+{bw["deltaPct"] * 100:.1f} %) frame {frame}', fill=(255, 200, 120))
d.text((bimg.width + 14, 6), f'AFTER {after_task}: tile {aw["tileXY"]} +{aw["deltaPx"]} px '
                             f'(+{aw["deltaPct"] * 100:.1f} %) frame {frame}', fill=(160, 255, 160))
for img, off, meta, worst in ((bimg, 22, bm, bw), (aimg, bimg.width + 8, am, aw)):
    x0, y0, x1, y1 = box(meta, worst['tileXY'])
    ImageDraw.Draw(pair).rectangle((off + x0, 22 + y0, off + x1, 22 + y1), outline=(255, 60, 60))
pair.save(out / 'c1_walk_pair.jpg', quality=92)
print(f'{out}/c1_walk_before.jpg | _after.jpg | _pair.jpg  '
      f'before tile {bw["tileXY"]} +{bw["deltaPx"]} px, after tile {aw["tileXY"]} +{aw["deltaPx"]} px')
