#!/usr/bin/env python3
"""hab_sheet.py - the G13 H0 comparison sheet (docs/G13_HABITAT.md 4).

Lab view beside its reference, stacked: meadow1 over hab_m1, meadow2 over hab_m2,
meadow3 over hab_m3, so the "before" state of the habitat plot is one image the
user can judge. The references are LOCAL only (reference/, never committed, never
deployed); the sheet goes to bench/review/, which is gitignored too.

Usage:
  python3 tools/hab_sheet.py [--plates bench/review/plates4] [--out bench/review/h0_sheet.png]
  (--pairs lab=ref pairs are the default three; pass --pairs m9=x.jpg to add one)
"""
import argparse
import os
import sys

from PIL import Image, ImageDraw

PAIRS = [("m1", "meadow1.jpg"), ("m2", "meadow2.jpg"), ("m3", "meadow3.jpg")]
W, H = 720, 405  # 16:9 tile; both sides are resized to the same box


def tile(path, label):
    im = Image.open(path).convert("RGB")
    im.thumbnail((W, H))
    out = Image.new("RGB", (W, H), (12, 12, 12))
    out.paste(im, ((W - im.width) // 2, (H - im.height) // 2))
    d = ImageDraw.Draw(out)
    d.rectangle([0, 0, W - 1, H - 1], outline=(70, 70, 70))
    d.text((8, 8), label, fill=(240, 240, 240))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--plates", default="bench/review/plates4")
    ap.add_argument("--out", default="bench/review/h0_sheet.png")
    ap.add_argument("--pairs", nargs="*", default=[])
    a = ap.parse_args()
    pairs = PAIRS + [tuple(p.split("=", 1)) for p in a.pairs]
    rows = []
    missing = []
    for lab, ref in pairs:
        lp = os.path.join(a.plates, f"hab_{lab}.png")
        rp = os.path.join("reference", ref) if not os.path.isabs(ref) else ref
        if not os.path.exists(lp):
            missing.append(lp)
            continue
        if not os.path.exists(rp):
            missing.append(rp)
            continue
        rows.append((tile(rp, f"REFERENCE {ref}"), tile(lp, f"LAB {lab}  ({lp})")))
    if missing:
        print("missing: " + " ".join(missing), file=sys.stderr)
    if not rows:
        print("nothing to compose", file=sys.stderr)
        return 1
    gap, head = 12, 34
    out = Image.new("RGB", (W * 2 + gap, len(rows) * (H + gap) + head), (24, 24, 24))
    d = ImageDraw.Draw(out)
    d.text((8, 10), "G13 H0 habitat lab plot (-1821,-4037) 10 m  vs  references", fill=(235, 235, 235))
    for i, (l, r) in enumerate(rows):
        y = head + i * (H + gap)
        out.paste(l, (0, y))
        out.paste(r, (W + gap, y))
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    out.save(a.out)
    print(f"wrote {a.out} ({out.width}x{out.height}, {len(rows)} rows)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
