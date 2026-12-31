#!/usr/bin/env python3
"""tools/trail_strip_check.py - the GPU check for the walked strip (planner 00:55 order (1)).

Why this exists: every other test in the repo proves the CPU twin (trailGrid.test.ts,
trail.test.ts) and every one of them passed on 2a8c9ab while the strip was NOT DRAWN at
c1. The only proof that counts is a real GPU frame: the same cam, the same seed, twice -
once with the path and once with `?tk=TRAIL`, which compiles the path out of the terrain
program - and the dirt band must actually differ. A plate diff at c1 is noisy because the
scene animates between loads (the same arm twice moves ~25 % of pixels by more than 8
levels), so the measure is a blurred crop (Gaussian sigma 12): the same arm twice then
answers ~0.1-0.4 mean |delta|, while a drawn strip answers several times that.

Usage (from the repo root, on the executor laptop, with the build deployed to the box):
    python3 tools/trail_strip_check.py [--host H] [--dir D] [--min-drop N]
Exit 0 = the strip is drawn on the GPU; exit 1 = it is not (or the plates failed).
The numbers printed are the acceptance record for a path commit.
"""
import argparse
import subprocess
import sys
from PIL import Image, ImageFilter

import numpy as np

# The c1 the planner reviews: the pose claude_shot.mjs uses, NOT the named `c1` preset
# (that one is a high wide view with no grass in frame - the mistake that cost 51d1153).
CAM = '-1813.72,-4050.18,19.25,2.878,-0.28,8.40'
# The URL the user opens: default quality, no &quality= (planner 02:00 - the gates run
# on the page the user sees, not on a preset that hides the cost).
# The URL the user opens: the deployed page, default quality, no &quality= (planner
# 02:35 - measure and shoot ONLY https://strand.example.com/preview/ after deploying HEAD).
BASE = 'https://strand.example.com/preview/?seed=7&cam={cam}'
# the strip as it lands in a 1920x810 c1 frame: from the bottom centre up to the post
BAND = (940, 500, 280, 300)
# a control crop with no path in it, for the wind floor
CONTROL = (200, 500, 240, 240)
BLUR = 12


def shoot(host: str, remote_dir: str, urls: list[str], outs: list[str]) -> None:
    """One shot2 run, both arms, on the 3060 under the golden lock (never in parallel)."""
    pairs = ' '.join(f'/tmp/{o} {u!r}' for o, u in zip(outs, urls))
    cmd = (
        f"cd {remote_dir} && nice -n 10 flock -n /home/user/strand-golden.lock "
        f"node shot2.mjs 1920 810 {pairs}"
    )
    r = subprocess.run(['ssh', '-o', 'BatchMode=yes', host, cmd], capture_output=True, text=True, timeout=240)
    print(r.stdout.strip()[-400:] or r.stderr.strip()[-400:])
    if 'errs 0' not in r.stdout:
        sys.exit('shot2 did not report errs 0 - the page is broken, not just the path')
    for o in outs:
        subprocess.run(['scp', '-q', '-o', 'BatchMode=yes', f'{host}:/tmp/{o}', f'/tmp/{o}'], timeout=120, check=True)


def soft_delta(a: str, b: str, box: tuple[int, int, int, int]) -> float:
    """mean |delta| of a blurred crop - the wind-proof ground measure."""
    x, y, w, h = box
    ca = Image.open(a).convert('RGB').crop((x, y, x + w, y + h)).filter(ImageFilter.GaussianBlur(BLUR))
    cb = Image.open(b).convert('RGB').crop((x, y, x + w, y + h)).filter(ImageFilter.GaussianBlur(BLUR))
    return float(np.abs(np.asarray(ca).astype(int) - np.asarray(cb).astype(int)).mean())


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--host', default='user@gpu-box.local')
    ap.add_argument('--dir', default='~/strand-bench-rf')
    ap.add_argument('--min-drop', type=float, default=2.0, help='mean |delta| the strip must move in the band')
    ap.add_argument('--mode', default='trail', choices=['trail', 'lab'],
                    help='trail = the path-only arm ?trail=liveTrail (P3e, the default); '
                         'lab = the old ?habitatLab=1&comp=liveTrail, which also arms the plot')
    a = ap.parse_args()
    base = BASE.format(cam=CAM)
    armed = f'{base}&trail=liveTrail' if a.mode == 'trail' else f'{base}&habitatLab=1&comp=liveTrail'
    off = f'{armed}&tk=TRAIL'
    outs = ['tsc_a.png', 'tsc_b.png', 'tsc_a2.png']
    shoot(a.host, a.dir, [armed, off, armed], outs)
    band = soft_delta('/tmp/tsc_a.png', '/tmp/tsc_b.png', BAND)
    floor = soft_delta('/tmp/tsc_a.png', '/tmp/tsc_a2.png', BAND)
    ctl = soft_delta('/tmp/tsc_a.png', '/tmp/tsc_b.png', CONTROL)
    print(f'strip band {BAND}: armed vs ?tk=TRAIL meanAbs {band:.3f}')
    print(f'strip band same arm twice (wind floor): {floor:.3f}')
    print(f'control crop (no path) armed vs off: {ctl:.3f}')
    ok = band >= max(a.min_drop, floor * 4)
    print('PASS - the strip is drawn by the GPU' if ok else 'FAIL - no strip on the GPU at c1')
    sys.exit(0 if ok else 1)


main()
