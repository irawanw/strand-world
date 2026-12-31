#!/usr/bin/env python3
"""trail_plan.py - the plan-view check: draw the trail network on a top-down plate.

R3c (planner 05:10): the review needs to see WHERE the bare soil actually is, not
what the look term says should be there. Shoot a straight-down plate of the plot
(tools/golden_cams_r3plan.json) and this draws the trail polylines from the
composition on top of it, plus the corridor the dirt is supposed to fill, and
prints how much of that corridor is actually bare soil.

Why the projection is exact: with pitch = -pi/2 the ground plane is parallel to
the image plane, so world->screen is a similarity - one scale, no perspective
foreshortening. The scale comes from the vertical fov, and the plate's fov is the
BOOT fov capped so the horizontal fov stays under perfLook's hFovMaxDeg, which at
1920x810 bites hard (70 deg -> about 55.5). Both numbers are read from the source,
so the tool cannot drift from the render.

Usage:
  python3 tools/trail_plan.py --plate bench/golden/r3plan/plan.png \
      --eye -1815.50,-4040.20,100.70 [--out bench/review/R3_plan.png] [--half 0.9]
"""
import argparse
import math
import os
import re

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COMP = os.path.join(ROOT, "src/config/habitat/compositions/meadowSlope.ts")
PERF = os.path.join(ROOT, "src/config/perfLook.ts")
BOOT_FOV_DEG = 70.0  # src/app/App.ts: every golden plate keeps 70


def boot_vfov_deg(w_px, h_px):
    """The vertical fov the plate really has: the boot fov, capped so the
    horizontal fov stays under perfLook's limit (same arithmetic as cappedFovDeg)."""
    src = open(PERF).read()
    m = re.search(r"hFovMaxDeg[^0-9]*([0-9.]+)", src)
    hmax = float(m.group(1))
    aspect = w_px / h_px
    half_h = math.tan(math.radians(hmax) / 2) / aspect
    return min(BOOT_FOV_DEG, math.degrees(2 * math.atan(half_h)))


def trail_polys():
    """Every polyline of the trail network, in file order: the trunk, then each
    chain leg. Returns [(label, [x, z, ...]), ...] with the numbers as written."""
    src = open(COMP).read()
    out = []
    for i, m in enumerate(re.finditer(r"path:\s*\[([^\]]*)\]", src)):
        nums = [float(v) for v in re.findall(r"-?[0-9.]+", m.group(1))]
        if len(nums) >= 4:
            out.append((f"path{i}", nums))
    return out


def project(polys, eye, ground, w_px, h_px):
    """World polyline -> pixel polyline for a straight-down camera. `eye` is
    (x, z, y) as the cam string writes it; the plane the image is parallel to is
    the ground, so the throw is the eye height over it (tools/hab_stand.mjs prints
    it), not the eye altitude."""
    throw = eye[2] - ground
    ppm = (h_px / 2) / (throw * math.tan(math.radians(boot_vfov_deg(w_px, h_px)) / 2))
    # pitch -pi/2, yaw 0: image right is +X, image down is +Z (camera up is -Z).
    return [
        (label, [(w_px / 2 + (pts[k] - eye[0]) * ppm, h_px / 2 + (pts[k + 1] - eye[1]) * ppm)
                 for k in range(0, len(pts), 2)])
        for label, pts in polys
    ], ppm


def corridor_px(poly, half_px):
    """Pixels within half_px of a pixel polyline - the corridor the dirt fills."""
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    x0, x1 = max(0, min(xs) - half_px), min(10**9, max(xs) + half_px)
    y0, y1 = max(0, min(ys) - half_px), min(10**9, max(ys) + half_px)
    return int(x0), int(y0), int(x1), int(y1)


def bare_fraction(im, poly, half_px):
    """Share of the corridor pixels that read as BARE SOIL: warm, so red over
    green. Grass is green-dominant, so g > r is a sward, not dirt."""
    px = im.load()
    x0, y0, x1, y1 = corridor_px(poly, half_px)
    inside = 0
    bare = 0
    segs = [(poly[i], poly[i + 1]) for i in range(len(poly) - 1)]
    for y in range(int(y0), int(y1)):
        for x in range(int(x0), int(x1)):
            d = min(
                math.hypot(
                    x - (a[0] + max(0, min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) /
                                              max(1e-6, (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2))) * (b[0] - a[0])),
                    y - (a[1] + max(0, min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) /
                                              max(1e-6, (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2))) * (b[1] - a[1])),
                )
                for a, b in segs
            )
            if d > half_px:
                continue
            inside += 1
            r, g, _b = px[x, y][:3]
            if r > g:
                bare += 1
    return bare, inside


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--plate", required=True)
    ap.add_argument("--eye", required=True, help="x,z,y of the straight-down camera")
    ap.add_argument("--out", default="bench/review/R3_plan.png")
    ap.add_argument("--half", type=float, default=0.9, help="corridor half width, metres")
    ap.add_argument("--ground", type=float, default=15.67,
                    help="ground height under the eye, from tools/hab_stand.mjs")
    a = ap.parse_args()

    eye = [float(v) for v in a.eye.split(",")]
    im = Image.open(a.plate).convert("RGB")
    w_px, h_px = im.size
    drawn, ppm = project(trail_polys(), eye, a.ground, w_px, h_px)

    soil = Image.open(a.plate).convert("RGB")
    d = ImageDraw.Draw(im)
    tot_bare = 0
    tot_in = 0
    for label, poly in drawn:
        d.line(poly, fill=(0, 255, 255), width=2)
        for p in poly:
            d.ellipse([p[0] - 3, p[1] - 3, p[0] + 3, p[1] + 3], outline=(255, 0, 255))
        bare, inside = bare_fraction(soil, poly, a.half * ppm)
        tot_bare += bare
        tot_in += inside
        print(f"{label}: {inside} px in a {a.half} m corridor, {bare} bare "
              f"({(100.0 * bare / max(1, inside)):.1f} %)")
    d.line([20, h_px - 30, 20 + 10 * ppm, h_px - 30], fill=(255, 255, 0), width=3)
    d.text((24, h_px - 24), "10 m", fill=(255, 255, 0))
    print(f"all legs: {100.0 * tot_bare / max(1, tot_in):.1f} % of the corridor reads as soil")
    print(f"scale {ppm:.2f} px/m (vfov {boot_vfov_deg(w_px, h_px):.1f} deg)")
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    im.save(a.out)
    print("wrote", a.out)


main()
