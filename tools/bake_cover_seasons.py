"""bake_cover_seasons.py - what covers the land around a place, from a year of Sentinel-2 photos.
Purpose: the one-look map (tools/bake_cover.mjs, ESA WorldCover) takes terraced fields for woods and every bare
  ground for the same sand. Fields turn green and brown with the seasons, woods never do; fresh ash is darker than
  old sand in the infrared. This reads both off the clearest days of every month and writes the same file format.
Usage: python3 tools/bake_cover_seasons.py <name> <lat> <lon>   (after bake_cover.mjs; needs rasterio, numpy)
  --fixes-only: only lay <name>.fixes.json over the file as it is.
Inputs: assets/cover/<name>_<lat>_<lon>.bin from bake_cover.mjs; Sentinel-2 L2A from the public AWS archive.
Output: the same file with better classes; <name>.colours.json, the median colour of each class over the year
  (linear red, green, blue; the source for a habitat's LandColours, config/habitat/regions.ts). Invariants: N, CELL_M, METRES_PER_DEG and the codes are those of
  src/world/earth/cover.ts. How to change safely: draw the file and hold it against a photo."""
import json, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import rasterio
from scipy import ndimage
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject

N, CELL_M, METRES_PER_DEG = 2048, 15.625, 111320
TREES, SCRUB, GRASS, CROPS, BUILT, BARE, ASH, ASH_MID, ASH_THIN, DRY = 1, 2, 3, 4, 5, 6, 10, 11, 12, 13
NAMES = ['unknown', 'trees', 'scrub', 'grass', 'crops', 'built', 'sand', 'snow', 'water', 'wet', 'ash', 'ashMid', 'ashThin', 'savanna', 'vent']
AGENT, BANDS = 'generic-client', ['blue', 'green', 'red', 'nir', 'swir16', 'scl']
SEARCH = 'https://earth-search.aws.element84.com/v1/search'


def days(box):
    """Two clearest days of every month that cover the whole square."""
    q = {'collections': ['sentinel-2-l2a'], 'bbox': box, 'datetime': '2022-06-01T00:00:00Z/..', 'limit': 250,
         'query': {'eo:cloud_cover': {'lt': 25}}}
    r = urllib.request.Request(SEARCH, json.dumps(q).encode(), {'content-type': 'application/json', 'user-agent': AGENT})
    by_day = {}
    for f in json.load(urllib.request.urlopen(r, timeout=40))['features']:
        by_day.setdefault(f['properties']['datetime'][:10], []).append(f)
    most = max(len({f['properties']['grid:code'] for f in v}) for v in by_day.values())
    full = [(np.mean([f['properties']['eo:cloud_cover'] for f in v]), d, v) for d, v in by_day.items()
            if len({f['properties']['grid:code'] for f in v}) == most]
    months = {}
    for c, d, v in sorted(full, key=lambda t: t[0]):
        if len(months.setdefault(d[5:7], [])) < 2:
            months[d[5:7]].append((d, v))
    return [x for m in sorted(months) for x in months[m]][:16]


def band(features, name, to):
    out = np.zeros((N, N), np.float32)
    for f in features:
        with rasterio.Env(GDAL_HTTP_USERAGENT=AGENT, GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_MAX_RETRY=3):
            with rasterio.open(f['assets'][name]['href']) as src:
                t = np.zeros((N, N), np.float32)
                reproject(rasterio.band(src, 1), t, dst_transform=to, dst_crs='EPSG:4326',
                          resampling=Resampling.nearest if name == 'scl' else Resampling.average)
        if name != 'scl' and not f['properties'].get('earthsearch:boa_offset_applied'):
            t = np.where(t > 0, np.maximum(t - 1000, 1), 0)
        out = np.where(out == 0, t, out)
    return out


def share(x, p):
    """The p-th percentile over the days, holes left out."""
    def part(k):
        y = np.sort(x[:, k:k + 128], axis=0)
        i = np.clip(np.round((np.isfinite(y).sum(0) - 1) * p / 100).astype(int), 0, None)
        return np.take_along_axis(y, i[None], 0)[0]
    with ThreadPoolExecutor(8) as pool:
        return np.concatenate(list(pool.map(part, range(0, N, 128))))


def near(x, r):
    """Mean over a square of 2r + 1 cells."""
    c = np.cumsum(np.cumsum(np.pad(x.astype(np.float64), ((r + 1, r), (r + 1, r)), 'edge'), 0), 1)
    k = 2 * r + 1
    return (c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]) / (k * k)


def tended(field, town):
    """Fields without the small patches far from any house: nobody ploughs inside a crater."""
    small, few = 4_000_000 / CELL_M ** 2, 6
    part, n = ndimage.label(near(field, 1) > 0.4)
    size, homes = np.bincount(part.ravel(), minlength=n + 1), np.bincount(part[town], minlength=n + 1)
    keep = (size > small) | (homes >= few)
    keep[0] = False
    return field & keep[part]


def classes(a, seen):
    clear = np.isin(a[:, 5], [4, 5, 6, 7]) & (a[:, 3] > 0) & (a[:, 0] < 1600)  # plants, soil, water; no smoke
    _, _, red, nir, swir = [np.where(clear, a[:, i] / 10000, np.nan) for i in range(5)]
    green = (nir - red) / (nir + red)
    lo, mid, hi = (share(green, p) for p in (12, 50, 88))
    red, swir = share(red, 50), share(swir, 50)
    known = clear.sum(0) >= 4
    out = seen.copy()
    land = known & ~np.isin(seen, [8, 9])
    grassy = near(np.isin(seen, [GRASS, BARE]), 8) > 0.5
    # ploughed and planted by turns, among many others like it; slopes in shade for half a year stand alone
    turns = land & (hi - lo > 0.17) & (lo < 0.68) & ~grassy | (seen == CROPS)
    farmed = near(turns, 20) > 0.3
    field = farmed & (near(turns, 5) > 0.42) & (lo < 0.72)
    town = (seen == BUILT) & (red > 0.105) & farmed
    field = tended(field, town) & ~((seen == TREES) & (lo > 0.58))
    bare = land & (mid < 0.33) & ~town & ~field
    out[bare | (seen == BUILT) & ~farmed] = BARE
    # fresh ash thins out into old sand over a hundred metres and more
    dark = near(np.where(bare, np.clip((0.2 - swir) / 0.09, 0, 1) * (mid < 0.24), 0), 3) / np.maximum(near(bare, 3), 0.01)
    for code, least in ((ASH_THIN, 0.17), (ASH_MID, 0.5), (ASH, 0.83)):
        out[bare & (dark > least)] = code
    out[land & field & ~town] = CROPS
    # savanna: gold for months, bright in the infrared, green only after rain
    dry = land & ~bare & ~town & ~field & (lo < 0.42) & (mid < 0.55) & (swir > 0.2)
    rest = land & ~bare & ~dry & (out != CROPS) & (out != BUILT)
    wood = (lo > 0.6) & (seen == TREES)
    out[dry] = DRY
    out[land & ~field & (out == CROPS)] = GRASS
    out[rest & wood] = TREES
    out[rest & ~wood & (seen == TREES)] = SCRUB
    return out


def colours(a, c):
    """Median red, green, blue of every class, from a sample of its cells on their clear days."""
    rng, out = np.random.default_rng(1), {}
    for k in np.unique(c):
        j, i = np.nonzero(c == k)
        pick = rng.choice(len(j), min(len(j), 4000), replace=False)
        b = a[:, :, j[pick], i[pick]]
        ok = np.isin(b[:, 5], [4, 5, 6, 7]) & (b[:, 3] > 0) & (b[:, 0] < 1600)
        if ok.any():
            out[NAMES[k]] = [round(float(np.median(b[:, n][ok])) / 10000, 4) for n in (2, 1, 0)]
    return out


def corrected(c, name):
    """What photos from the ground show better than a year from space: circles of <name>.fixes.json, metres from the place."""
    path = f'assets/cover/{name}.fixes.json'
    if not os.path.exists(path):
        return c
    east, south = np.meshgrid(*[(np.arange(N) + 0.5 - N / 2) * CELL_M] * 2)
    for f in json.load(open(path)):
        inside = np.hypot(east - f['x'], south - f['z']) < f['r']
        c[inside & np.isin(c, [NAMES.index(k) for k in f['from'] if k in NAMES])] = NAMES.index(f['to'])
    return c


def write(path, c):
    c = c.ravel()
    cut = np.flatnonzero(np.diff(c)) + 1
    out = bytearray()
    for s, e in zip(np.r_[0, cut], np.r_[cut, c.size]):
        for k in range(s, e, 256):
            out += bytes((int(c[s]), min(256, e - k) - 1))
    open(path, 'wb').write(out)
    print(path, len(out), 'bytes', {int(k): round(float((c == k).mean()), 3) for k in np.unique(c)})


def main():
    name, lat, lon = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
    path = f'assets/cover/{name}_{sys.argv[2]}_{sys.argv[3]}.bin'
    pairs = np.fromfile(path, np.uint8).reshape(-1, 2)
    seen = np.repeat(pairs[:, 0], pairs[:, 1].astype(int) + 1).reshape(N, N)
    half = N * CELL_M / 2 / METRES_PER_DEG
    wide = half / np.cos(np.radians(lat))
    box = [lon - wide, lat - half, lon + wide, lat + half]
    if '--fixes-only' in sys.argv:
        return write(path, corrected(seen, name))
    if '--bands' in sys.argv:
        a = np.load(sys.argv[sys.argv.index('--bands') + 1]).astype(np.float32)
    else:
        picked, to = days(box), from_bounds(*box, N, N)
        jobs = [(v, b) for _, v in picked for b in BANDS]
        with ThreadPoolExecutor(16) as pool:
            a = np.stack(list(pool.map(lambda j: band(*j, to), jobs))).reshape(len(picked), len(BANDS), N, N)
    c = classes(a, seen)
    with open(f'assets/cover/{name}.colours.json', 'w') as f:
        json.dump(colours(a, c), f, indent=1)
    write(path, corrected(c, name))


main()
