# bake_ground_stones.py <scan dir> <out dir> - ground tiles with REAL small stones (user 12-31: "improve small
# stone use texture quality like boulder rock"). The game's scanned rocks, scaled to 1-25 cm, lie half buried in a
# true-size earth scan and are baked from straight above: colour, relief and height in metres, 1024 px, seamless.
# Inputs: <scan dir>/{brown_mud_rocks_01,rocks_ground_02}/{Diffuse,nor_gl,Displacement}.jpg (Poly Haven, CC0, 2K),
#   <scan dir>/moss/Moss002_2K-JPG_*.jpg (ambientCG, CC0), public/models/rocks (after bake_rock_moist.py).
# Outputs: <layer>_albedo.webp (sRGB; moss = grey tone) and <layer>_detail.webp (r = slope to +u, g = slope to -v,
#   b = height, 0..1 = HEIGHT_M metres). Mean colour equals the earth scan's, so distant ground keeps its tint.
import sys, os, json, numpy as np; sys.path.insert(0, os.path.dirname(__file__))
from multiprocessing import Pool
from PIL import Image
from scipy.ndimage import gaussian_filter
from rock_lib import read, raster, unit
SRC, OUT = sys.argv[1:3]; R = 2048; HEIGHT_M = 0.08; DIR = 'public/models/rocks'; lum = np.array([.2126, .7152, .0722])
img = lambda f, r=None: np.asarray(Image.open(f).convert('RGB').resize((r, r), 3) if r else Image.open(f).convert('RGB'), 'f4') / 255
blur = lambda a, s: gaussian_filter(a, s, mode='wrap')
def sprite(job):  # one rock from above, 256 px wide: height and normal in units of its own width
    name, asset, files, seed = job; rng = np.random.default_rng(seed); m = read(f'{DIR}/rocks_lod0.glb')[name]; Q = 256
    a, b, c = rng.uniform(0, 6.283), *rng.normal(0, .3, 2); cs = lambda t: (np.cos(t), np.sin(t)); (ca, sa), (cb, sb), (cc, sc) = cs(a), cs(b), cs(c)
    M = np.array([[ca, 0, sa], [0, 1, 0], [-sa, 0, ca]]) @ np.array([[1, 0, 0], [0, cb, -sb], [0, sb, cb]]) @ np.array([[cc, -sc, 0], [sc, cc, 0], [0, 0, 1]])
    p, n, f = m['p'] @ M.T, m['n'] @ M.T, m['f']; w = max(np.ptp(p[:, 0]), np.ptp(p[:, 2])); p = (p - [p[:, 0].min(), p[:, 1].min(), p[:, 2].min()]) / w
    q = p[f][..., [0, 2]] * (Q - 4) + 2; ids, bc = raster(q, Q, p[f][..., 1]); k = ids >= 0; i = ids[k]; at = lambda v: np.einsum('ij,ijk->ik', bc[k], v[f][i]); uv = at(m['t']); N = unit(at(n))
    def tap(file): I = img(f'{DIR}/{file}', 1024); return I[(uv[:, 1] % 1 * 1024).astype(int) % 1024, (uv[:, 0] % 1 * 1024).astype(int) % 1024]
    e1, e2 = (p[f[:, 1]] - p[f[:, 0]])[i], (p[f[:, 2]] - p[f[:, 0]])[i]; d1, d2 = (m['t'][f[:, 1]] - m['t'][f[:, 0]])[i], (m['t'][f[:, 2]] - m['t'][f[:, 0]])[i]
    A, B = np.cross(e2, N), np.cross(N, e1); s = np.sign(np.einsum('ij,ij->i', np.cross(e1, e2), N))[:, None]; T, Bt = unit(A * d1[:, :1] + B * d2[:, :1]) * s, unit(A * d1[:, 1:] + B * d2[:, 1:]) * s
    c = tap(files[1]) * 2 - 1; N = unit(T * c[:, :1] - Bt * c[:, 1:2] + N * np.maximum(c[:, 2:], .1)); o = np.zeros((Q, Q, 8), 'f4'); o[k] = np.c_[np.ones(len(i)), at(p)[:, 1], N[:, 0], N[:, 2], tap(files[0]) ** 2.2, tap(files[2])[:, 0]]
    return o
def tile(base, metres, cover, dmax, amp, seed, sprites):
    rng = np.random.default_rng(seed); col = img(f'{SRC}/{base}/Diffuse.jpg', R) ** 2.2; mean = col.mean((0, 1)); nm = img(f'{SRC}/{base}/nor_gl.jpg', R) * 2 - 1
    sl = np.stack([nm[..., 0], -nm[..., 1]], -1) / np.maximum(nm[..., 2:], .3); H0 = img(f'{SRC}/{base}/Displacement.jpg', R)[..., 0]; H0 = (H0 - H0.mean()) * amp; H = H0.copy(); on = np.zeros((R, R), 'f4'); done = 0; todo = []
    while done < cover: # many small, few big
        d = .014 * (1 - rng.random() * (1 - (.014 / dmax) ** 1.35)) ** (-1 / 1.35); todo.append(d); done += .45 * d * d / metres ** 2
    for d in sorted(todo, reverse=True):
        w = max(int(d / metres * R), 6); sp = sprites[rng.integers(len(sprites))]; t = np.stack([np.asarray(Image.fromarray(sp[..., c]).resize((w, w), Image.BOX if w < 256 else Image.BICUBIC)) for c in range(8)], -1)
        m = t[..., 0]; ok = m > .5; t = t / np.maximum(m, 1e-3)[..., None]; x, y = rng.integers(0, R, 2); ix = np.ix_((y + np.arange(w)) % R, (x + np.arange(w)) % R)
        z = t[..., 1] * d; flat = min(1, .05 / max(z[ok].max(), 1e-4)) if ok.any() else 1; z = z * flat; top = z[ok].max() if ok.any() else 0; g = H0[ix]; z = z - top * rng.uniform(.3, .55) + np.median(g); k = ok & (z > H[ix])
        if not k.any(): continue
        rock = t[..., 4:7]; rock = (rock @ lum)[..., None] * .6 + rock * .4; rock = rock * .17 * np.exp(rng.normal(0, .3)) / max((rock[ok] @ lum).mean(), .02) * (.45 + .55 * t[..., 7:]) * np.array([1.04, 1., .93])
        dirt = np.exp(-np.maximum(z - g, 0) / .004)[..., None] * .7; a = col[ix]; a[k] = (rock * (1 - dirt) + a * dirt)[k]; col[ix] = a
        ny = np.sqrt(np.maximum(1 - t[..., 2] ** 2 - t[..., 3] ** 2, .06)); s = sl[ix]; s[k] = (np.stack([t[..., 2], t[..., 3]], -1) / ny[..., None] * flat)[k]; sl[ix] = s; h = H[ix]; h[k] = z[k]; H[ix] = h; o = on[ix]; o[k] = 1; on[ix] = o
    px = metres / R; ao = 1
    for s in (.003, .009, .025): ao = ao * np.exp(-np.maximum(blur(H, s / px) - H, 0) / s * 1.5)
    col = col * (.35 + .65 * ao)[..., None]; col *= mean / col.mean((0, 1)); half = lambda a: a.reshape(1024, 2, 1024, 2, -1).mean((1, 3)); n = unit(np.concatenate([half(np.clip(sl, -2.5, 2.5)), np.ones((1024, 1024, 1))], -1))
    H = half(H)[..., 0]; H = np.clip((H - np.percentile(H, .5)) / HEIGHT_M, 0, 1); print(base, len(todo), 'stones, cover %.2f' % on.mean(), 'height mean %.3f std %.3f, p90 %.3f' % (H.mean(), H.std(), np.percentile(H, 90))); return half(col), n, H
def save(name, col, n, H):
    w = lambda a, f, q: Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype('u1')).save(f'{OUT}/{name}_{f}.webp', quality=q, method=6)
    w(np.clip(col, 0, 1) ** (1 / 2.2), 'albedo', 88); w(np.stack([n[..., 0] * .5 + .5, .5 - n[..., 1] * .5, H], -1), 'detail', 90)
def layer(j):
    if j == 'moss':
        g = lambda f: img(f'{SRC}/moss/Moss002_2K-JPG_{f}.jpg', 1024); l = (g('Color') ** 2.2) @ lum * (.4 + .6 * g('AmbientOcclusion')[..., 0]); t = np.clip(l / np.maximum(blur(l, 120), 1e-3) * .5, 0, 1); n = unit(g('NormalGL') * 2 - 1); h = g('Displacement')[..., 0]
        return save('g_moss', np.repeat(t[..., None], 3, 2), np.stack([n[..., 0], -n[..., 1], n[..., 2]], -1), np.clip((h - h.mean()) / h.std() * .16 + .5, 0, 1))
    save(j[0], *tile(*j[1:], SPR))
if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True); man = json.load(open(f'{DIR}/manifest.json'))['models']; jobs = [(m['name'], m['asset'], (m['albedo'], m['normal'], m['arm']), 97 * i + s) for i, m in enumerate(man) for s in range(4)]
    with Pool(6) as p: SPR = p.map(sprite, jobs)
    with Pool(3) as p: p.map(layer, [('g_earth', 'brown_mud_rocks_01', 1.3, .16, .12, .03, 5), ('g_stones', 'rocks_ground_02', 2.0, .62, .26, .045, 9), 'moss'])
