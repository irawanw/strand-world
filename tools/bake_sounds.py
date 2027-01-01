#!/usr/bin/env python3
"""bake_sounds.py <raw dir> - cuts field recordings into the game's sounds (assets/sound/*.ogg).
<raw dir> holds <freesound id>.mp3 of the ids below (all CC0, listed in assets/LICENSES.md).
Every file is a row of equal slots, one take in each (config/sound.ts says how many and how long); a bed is one
seamless loop. Background noise is taken down per frequency. Needs numpy and ffmpeg."""
import subprocess, sys
from pathlib import Path
import numpy as np

SR = 48000
OUT = Path(__file__).resolve().parent.parent / 'assets' / 'sound'
# name: (id, seconds used, band Hz, takes, slot s)
STEPS = {
    'sand': (705743, (0, 60), (70, 15000), 12, 0.5), 'grass': (764531, (0, 15.3), (140, 15000), 12, 0.5),
    'gravel': (556002, (0, 12.4), (70, 15000), 10, 0.5), 'rock': (677069, (0, 17), (60, 13000), 12, 0.45),
    'soil': (389454, (0.6, 7.7), (60, 14000), 9, 0.5), 'water': (861369, (0.5, 8), (90, 15000), 8, 0.6)}
# name: (id, band Hz, slot s, takes as (from, to))
BIRDS = {
    'blackbird': (811988, (1100, 11000), 4.2, [(4.6, 8.5), (14.1, 17.7), (27.1, 29.3), (32.9, 36.1), (40.4, 44), (46.6, 49.2), (55.3, 57.8)]),
    'robin': (671058, (1700, 11500), 3.6, [(2.3, 4.8), (7.5, 9.8), (14.4, 16.4), (19.3, 22.8), (26.5, 28.4), (29.7, 31.3), (32.2, 34.6), (40.3, 42.5)]),
    'wren': (734533, (2400, 11500), 8.4, [(2.2, 10.5), (26.4, 33.4)]),
    'chaffinch': (725195, (1500, 9000), 3, [(2.2, 4.9), (9.5, 12.4), (20.2, 22.7), (28.5, 30.4)]),
    'greatTit': (849566, (2800, 8500), 4.4, [(13, 17.2), (23.8, 25.9), (26.8, 31.1), (33.5, 37.4), (43.2, 46.8), (49.2, 51.6), (54.5, 57.4)]),
    'gull': (738675, (380, 7000), 1.3, [(0.4, 1.5), (2.25, 3.2), (3.95, 4.95), (7.35, 8.45), (11, 12), (12.7, 13.7)]),
    'buzzard': (828438, (1000, 3500), 1, [(2.4, 3.1), (3.65, 4.4), (4.7, 5.6), (5.75, 6.5), (6.65, 7.4), (7.65, 8.3)]),
    'whistler': (608772, (2250, 4700), 2, [(2.15, 3.75), (5.55, 7.05), (10.75, 12.3), (16.5, 18.35), (28.8, 30.4)])}
# name: (id, from, seconds, band Hz, seconds of overlap at the seam)
BEDS = {'surf': (583836, 6, 30, (50, 14000), 4), 'crickets': (477863, 0.5, 9, (3200, 12000), 1.5), 'frogs': (868742, 4, 24, (700, 11000), 3)}


def load(raw, i):
    b = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(raw / f'{i}.mp3'), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                       capture_output=True, check=True).stdout
    return np.frombuffer(b, np.float32).astype(np.float64)


def clean(x, band, gate=True, steep=12):
    """Band limits and a soft noise gate per frequency."""
    n, h = 2048, 512
    w = np.sqrt(np.hanning(n + 1)[:n])
    p = np.pad(x, (n, n + h))
    F = np.fft.rfft(np.lib.stride_tricks.sliding_window_view(p, n)[::h] * w, axis=1)
    f = np.fft.rfftfreq(n, 1 / SR)
    keep = 1 / (1 + (band[0] / np.maximum(f, 1)) ** 8) / (1 + (f / band[1]) ** steep)
    if gate:
        P = np.abs(F) ** 2
        P = (P + np.roll(P, 1, 0) + np.roll(P, -1, 0)) / 3
        P = (P + np.roll(P, 1, 1) + np.roll(P, -1, 1)) / 3
        keep = keep * np.clip(1 - 3.2 * np.percentile(P, 25, axis=0) / np.maximum(P, 1e-20), 0.06, 1)
    Y = np.fft.irfft(F * keep, n, axis=1) * w
    out = np.zeros(len(p) + n)
    for k, row in enumerate(Y):
        out[k * h:k * h + n] += row
    return out[n:n + len(x)] * (h * 2 / n)


def level(x, ms=8):
    n = int(SR * ms / 1000)
    return np.sqrt(np.convolve(x * x, np.ones(n) / n, 'same') + 1e-16)


def steps(x, takes, slot):
    """The `takes` steps nearest the usual loudness, each from just before its first touch."""
    e, found, rest = level(x, 40), [], None
    rest = e.copy()
    while len(found) < 200:
        k = int(rest.argmax())
        if rest[k] < 0.25 * np.percentile(e, 98):
            break
        found.append(k)
        rest[max(0, k - int(0.3 * SR)):k + int(0.3 * SR)] = 0
    fine, size = level(x), int(slot * SR)
    found = sorted((k for k in found if 0.2 * SR < k < len(x) - size), key=lambda k: abs(np.log(e[k] / np.median(e[found]))))[:takes]
    out = []
    for k in sorted(found):
        a = k
        while a > k - 0.16 * SR and fine[a] > 0.12 * fine[k - 400:k + 400].max():
            a -= 1
        out.append(x[a - int(0.006 * SR):][:size])
    return out


def slots(takes, slot, rms, tail):
    size, rows = int(slot * SR), []
    for t in takes:
        t, n = t[:size].copy(), int(tail * SR)
        t[:200] *= np.linspace(0, 1, 200)
        t[-n:] *= np.cos(np.linspace(0, np.pi / 2, n)) ** 2
        loud = level(t, 60).max()
        t *= rms / loud
        t = np.tanh(t / 0.8) * 0.8
        rows.append(np.pad(t, (0, size - len(t))))
    return np.concatenate(rows)


def loop(x, a, s, seam):
    a, n, k = int(a * SR), int(s * SR), int(seam * SR)
    y, u = x[a:a + n].copy(), np.linspace(0, np.pi / 2, k)
    y[:k] = y[:k] * np.sin(u) + x[a + n:a + n + k] * np.cos(u)
    return y * 0.1 / np.sqrt(np.mean(y * y))


def write(name, x, rate):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', rate,
                    '-map_metadata', '-1', '-bitexact', str(OUT / f'{name}.ogg')], input=x.astype('<f4').tobytes(), check=True)


def main():
    raw = Path(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (i, (a, b), band, takes, slot) in STEPS.items():
        got = steps(clean(load(raw, i)[int(a * SR):int(b * SR)], band), takes, slot)
        print(name, 'takes', len(got))
        write(f'step_{name}', slots(got, slot, 0.16, 0.12), '72k')
    for name, (i, band, slot, cuts) in BIRDS.items():
        x = clean(load(raw, i), band, steep=40)
        write(f'bird_{name}', slots([x[int(a * SR):int(b * SR)] for a, b in cuts], slot, 0.16, 0.15), '56k')
        print(name, 'takes', len(cuts))
    for name, (i, a, s, band, seam) in BEDS.items():
        write(f'bed_{name}', loop(clean(load(raw, i), band, False), a, s, seam), '56k')


if __name__ == '__main__':
    main()
