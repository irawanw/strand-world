#!/usr/bin/env python3
"""trail_band_report.py - are the plants `?trail=` removed really INSIDE the band?

Purpose: bench/remote/plant_dump.mjs answers WHICH plants the path arm does not
draw; this answers WHERE. It reads the worn path straight out of
src/config/habitat/compositions/meadowSlope.ts (the trunk `path` plus every
`chain[].path`, the same vertices `trailShapeOf` joins), and for every dropped
plant reports its distance to the nearest polyline segment - plus the slack the
shape itself adds: `wanderM` (the CPU wobble that moves the whole line off its
vertices) and half width + kill ramp + graze width. A plant further out than
that total is a plant the trample had no right to touch.
Inputs: --dump <json from plant_dump.mjs> --species daisy --band <extra metres>.
Outputs: stdout - counts inside/outside, the distance percentiles, the farthest
        offenders, and PASS/FAIL for "every drop is inside the band".
Invariants: read-only; it never imports the app, it parses the config text, so
        it cannot be fooled by a build. Distances are XZ only (the trample is).
How to change safely: if `wanderM` or the band terms move in config, move the
        default here too - the tool must stay the stricter of the two.
"""
import argparse
import json
import re

CFG = 'src/config/habitat/compositions/meadowSlope.ts'


def numbers(text):
    return [float(v) for v in re.findall(r'-?\d+\.?\d*', text)]


def polylines(path):
    """Every `path: [ ... ]` array in the composition, in file order."""
    src = open(path).read()
    out = []
    for m in re.finditer(r'path:\s*\[([^\]]*)\]', src):
        nums = numbers(m.group(1))
        pts = list(zip(nums[0::2], nums[1::2]))
        if len(pts) > 1:
            out.append(pts)
    return out


def number_in(path, key, default):
    m = re.search(rf'\b{key}:\s*(-?\d+\.?\d*)', open(path).read())
    return float(m.group(1)) if m else default


def seg_dist(px, pz, ax, az, bx, bz):
    vx, vz = bx - ax, bz - az
    wx, wz = px - ax, pz - az
    len2 = vx * vx + vz * vz
    t = 0.0 if len2 == 0 else max(0.0, min(1.0, (wx * vx + wz * vz) / len2))
    dx, dz = wx - t * vx, wz - t * vz
    return (dx * dx + dz * dz) ** 0.5


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dump', required=True)
    ap.add_argument('--species', default='daisy')
    ap.add_argument('--band', type=float, default=0.0, help='extra metres on top of the config terms')
    ap.add_argument('--worst', type=int, default=6)
    a = ap.parse_args()

    lines = [json.loads(l) for l in open(a.dump) if l.startswith('{')]
    rows = [l for l in lines if 'dropped_xy' in l]
    if not rows:
        raise SystemExit('no dropped_xy in the dump - rerun plant_dump.mjs')
    by_sp = [l for l in rows if l.get('species') == a.species]
    if not by_sp:
        raise SystemExit(f'no row for {a.species}')
    row = by_sp[-1]
    pts = [p for poly in polylines(CFG) for p in poly]
    wander = number_in(CFG, 'wanderM', 0.0)
    half = number_in(CFG, 'halfWidthM', number_in(CFG, 'widthMaxM', 0.0)) * 0.5
    wobble = number_in(CFG, 'wobbleM', 0.0) * 0.5
    ramp = number_in(CFG, 'rampM', 0.0)
    graze = number_in(CFG, 'widthM', 0.0)
    limit = wander + half + wobble + ramp + graze + a.band
    ds = sorted(
        min(seg_dist(x, z, *pts[i], *pts[i + 1]) for i in range(len(pts) - 1))
        for x, z in row['dropped_xy']
    )
    outside = [d for d in ds if d > limit]
    pct = lambda q: ds[min(len(ds) - 1, int(q * len(ds)))] if ds else 0.0
    print(f'species {row["species"]} dropped {len(ds)} (reported {row["dropped"]})')
    print(f'band limit {limit:.2f} m = wander {wander} + half {half:.2f} + wobble {wobble} '
          f'+ ramp {ramp} + graze {graze} + arg {a.band}')
    print(f'distance p50 {pct(0.5):.2f} p90 {pct(0.9):.2f} p99 {pct(0.99):.2f} max {ds[-1]:.2f} m')
    print(f'outside the band: {len(outside)} -> {"FAIL" if outside else "PASS"}')
    print(f'farthest: {[round(d, 2) for d in ds[-a.worst:]]}')


if __name__ == '__main__':
    main()
