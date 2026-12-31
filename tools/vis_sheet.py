#!/usr/bin/env python3
"""vis_sheet.py - the visibility sheet: one row per camera, three tiles each.

    REFERENCE | BEFORE (composition off) | NOW (composition on)

The middle column is the shipped world at the SAME cam string - golden.mjs with no
--query, so the habitat lab never arms and the composition is off. The right column
is the same cam with ?habitatLab=1&plot=<name>. Same cam, same seed, same hour, so
the only difference between the two is the composition, which is the thing under
review. The references are LOCAL only (reference/, never committed); the sheet goes
to bench/review/, which is gitignored too.

Usage:
  python3 tools/vis_sheet.py [--out bench/review/vis_sheet.png]
  (--rows m4=reference/meadow4.jpg:vs4b:vs4n:m4.png adds or replaces a row)
"""
import argparse
import os

from PIL import Image, ImageDraw

# (row label, reference file, BEFORE plate label, NOW plate label, plate file)
ROWS = [
    ("m1  1 m in the worn strip, along its own tangent", "reference/meadow1.jpg",
     "wind1b", "wind1", "m1.png"),
    ("m2  8 m mid-plot at the rock/shrub shoulder", "reference/meadow2.jpg",
     "wind2b", "wind2", "m2.png"),
    ("m3  1.7 m on the contour", "reference/meadow3.jpg", "wind3b", "wind3", "m3.png"),
]
W, H = 720, 405  # 16:9 tile; every source is resized into this box
GAP, HEAD, CAP = 8, 46, 22
# R2b (planner 01:17): a row may name a SIXTH field, "x,y,w,h", and gets a zoom of
# that box pasted under its NOW tile - the rock-ground contact at four times, so
# the reviewer can see whether the foot of the stone reads or the seam is still a
# hard line. The box is in TILE pixels (the 720x405 box above).
ZOOM = 4


def tile(path, label, sub=None):
    im = Image.open(path).convert("RGB")
    im.thumbnail((W, H))
    out = Image.new("RGB", (W, H), (12, 12, 12))
    out.paste(im, ((W - im.width) // 2, (H - im.height) // 2))
    d = ImageDraw.Draw(out)
    d.rectangle([0, 0, W - 1, H - 1], outline=(70, 70, 70))
    d.rectangle([0, 0, 7 + 6 * len(label), 19], fill=(0, 0, 0))
    d.text((8, 8), label, fill=(240, 240, 240))
    if sub:
        # the count that decides the row (visible flower heads), bottom-left
        d.rectangle([0, H - 20, 7 + 6 * len(sub), H - 1], fill=(0, 0, 0))
        d.text((8, H - 13), sub, fill=(240, 240, 240))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--plates", default="bench/golden")
    ap.add_argument("--out", default="bench/review/vis_sheet.png")
    ap.add_argument("--fresh", action="store_true")
    ap.add_argument("--counts", nargs="*", default=[])
    ap.add_argument("--rows", nargs="*", default=[])
    a = ap.parse_args()
    # --fresh: a sheet of ONLY the --rows given (a one-item review sheet like
    # bench/review/R1_sheet.png, where the standing meadow rows are noise)
    rows = [] if a.fresh else ROWS[:]
    for spec in a.rows:
        parts = spec.split(":")
        name, ref, before, now, plate = parts[:5]
        box = tuple(int(v) for v in parts[5].split(",")) if len(parts) > 5 else None
        # FX (planner 06:10): a row may name a SEVENTH field, the crop's zoom, so a
        # sheet can ask for a 2x contact instead of the standing 4x.
        zoom = int(parts[6]) if len(parts) > 6 else ZOOM
        # a --rows spec replaces the built-in row with the SAME leading key ("m1"),
        # in place, so the sheet neither grows a row nor re-orders the cameras
        key = name.split()[0]
        hit = [(name, ref, before, now, plate, box, zoom) if r[0].split()[0] == key else r for r in rows]
        # --fresh sheets have no built-in row to replace, so an unknown key APPENDS
        rows = hit if any(r[0].split()[0] == key for r in rows) else rows + [
            (name, ref, before, now, plate, box, zoom)
        ]
    rows = [tuple(r) + (None, ZOOM)[: 7 - len(r)] for r in rows]
    cols = 3
    # a row with a contact crop is taller than one without, so the offsets are
    # cumulative rather than r * (H + CAP + GAP)
    heights = [H + CAP + (b[3] * z + CAP if b else 0) for (_, _, _, _, _, b, z) in rows]
    ys, acc = [], HEAD
    for h in heights:
        ys.append(acc)
        acc += h + GAP
    sheet = Image.new("RGB", (cols * W + (cols + 1) * GAP, acc + GAP), (26, 26, 26))
    d = ImageDraw.Draw(sheet)
    for c, title in enumerate(("REFERENCE", "BEFORE - composition off", "NOW - composition on")):
        d.text((GAP + c * (W + GAP) + 8, 24), title, fill=(230, 230, 230))
    for r, (label, ref, before, now, plate, box, zoom) in enumerate(rows):
        y = ys[r]
        d.text((GAP + 2, y + 4), label, fill=(210, 210, 210))
        files = (ref, os.path.join(a.plates, before, plate), os.path.join(a.plates, now, plate))
        # --counts "12/8" puts 12 under the BEFORE tile and 8 under the NOW tile
        subs = [None] * len(files)
        if r < len(a.counts) and "/" in a.counts[r]:
            b, n = a.counts[r].split("/")[:2]
            subs[1], subs[2] = f"{b} flower heads", f"{n} flower heads"
        tiles = [tile(f, ["reference", "before", "now"][c], subs[c]) for c, f in enumerate(files)]
        for c in range(cols):
            sheet.paste(tiles[c], (GAP + c * (W + GAP), y + CAP))
        if box:
            z = tiles[2].crop((box[0], box[1], box[0] + box[2], box[1] + box[3])).resize(
                (box[2] * zoom, box[3] * zoom), Image.NEAREST
            )
            zy = y + CAP + H + CAP
            sheet.paste(z, (GAP + 2 * (W + GAP), zy))
            dd = ImageDraw.Draw(z)
            dd.rectangle([0, 0, z.width - 1, z.height - 1], outline=(70, 70, 70))
            tag = f"{zoom}x contact"
            dd.rectangle([0, 0, 9 + 6 * len(tag), 19], fill=(0, 0, 0))
            dd.text((8, 8), tag, fill=(240, 240, 240))
            sheet.paste(z, (GAP + 2 * (W + GAP), zy))
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    sheet.save(a.out)
    print(f"wrote {a.out} {sheet.width}x{sheet.height}")


main()
