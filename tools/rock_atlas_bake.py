# rock_atlas_bake.py <mesh.json> <dir with diff/nor_gl/arm.jpg> <out dir> <name> [size]: step 2 of tools/bake_rock_atlas.sh.
# Gives both low meshes a new uv layout in ONE square atlas (LOD1 at a third of the scale) and bakes the scan's
# colour, relief and shading onto it: every texel takes the closest point of the full scan, so nothing stretches.
# Relief is stored in the frame shaders/scatter.frag.glsl stoneNormal() builds (gradients of u and v around the
# smooth normal), green up. Needs numpy, scipy, Pillow, xatlas.
import sys, json, numpy as np, xatlas
from PIL import Image
from scipy.spatial import cKDTree
from scipy.ndimage import distance_transform_edt
src, maps, out, name = sys.argv[1:5]; R = int(sys.argv[5]) if len(sys.argv) > 5 else 2048
Image.MAX_IMAGE_PIXELS = None
M = json.load(open(src)); H = M['hi']
P, N, T = (np.array(H[k], 'f8').reshape(-1, d) for k, d in (('p', 3), ('n', 3), ('t', 2))); F = np.array(H['i']).reshape(-1, 3)
W = np.array(M['wp'], 'f8').reshape(-1, 3)
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)
at = xatlas.Atlas(); lows = []
for lod, idx in enumerate(M['low']):
    f = np.array(idx).reshape(-1, 3); used, f = np.unique(f, return_inverse=True); f = f.reshape(-1, 3); v = W[used]
    g = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]); n = np.zeros_like(v)
    for k in range(3): np.add.at(n, f[:, k], g)
    n = unit(n); lows.append((v, n)); at.add_mesh((v * (1 if lod == 0 else 0.33)).astype('f4'), f.astype('u4'), n.astype('f4'))
co = xatlas.ChartOptions(); co.max_iterations = 4; co.normal_deviation_weight = 1.0; co.max_cost = 4.0
po = xatlas.PackOptions(); po.resolution = R; po.padding = 5; po.bilinear = True; po.rotate_charts = True
at.generate(chart_options=co, pack_options=po)
print('atlases', at.atlas_count, 'size', at.width, at.height, 'charts', at.chart_count, 'fill', at.utilization)
assert at.atlas_count == 1
S = max(at.width, at.height)
def grads(e1, e2, d1, d2, n):  # the shader's T and B for edges e1, e2 with uv steps d1, d2
    a, b = np.cross(e2, n), np.cross(n, e1)
    return unit(a * d1[:, :1] + b * d2[:, :1]), unit(a * d1[:, 1:] + b * d2[:, 1:])
pos = np.zeros((R * R, 3)); nor = np.zeros((R * R, 3)); tri = np.full(R * R, -1); geo = []; E1, E2, D1, D2 = [], [], [], []; base = 0; stretch = []
for (v, n), m in zip(lows, range(2)):
    vm, f, uv = at[m]; uv = uv.astype('f8') * [at.width / S, at.height / S]; v, n = v[vm], n[vm]
    geo.append(dict(p=v.ravel().tolist(), n=n.ravel().tolist(), t=uv.ravel().tolist(), i=f.ravel().tolist()))
    E1.append(v[f[:, 1]] - v[f[:, 0]]); E2.append(v[f[:, 2]] - v[f[:, 0]]); D1.append(uv[f[:, 1]] - uv[f[:, 0]]); D2.append(uv[f[:, 2]] - uv[f[:, 0]])
    for t, (a, b, c) in enumerate(f):
        q = uv[[a, b, c]] * R; d = (q[1, 0] - q[0, 0]) * (q[2, 1] - q[0, 1]) - (q[2, 0] - q[0, 0]) * (q[1, 1] - q[0, 1])
        J = np.linalg.lstsq(np.stack([q[1] - q[0], q[2] - q[0]]), np.stack([v[b] - v[a], v[c] - v[a]]), rcond=None)[0]; s = np.linalg.svd(J, compute_uv=False)
        if m == 0: stretch.append((s[0] / max(s[1], 1e-9), abs(d), s[0]))
        x0, y0 = np.maximum(np.floor(q.min(0) - 1), 0).astype(int); x1, y1 = np.minimum(np.ceil(q.max(0) + 1), R).astype(int)
        X, Y = np.meshgrid(np.arange(x0, x1) + .5, np.arange(y0, y1) + .5)
        w1 = ((X - q[0, 0]) * (q[2, 1] - q[0, 1]) - (q[2, 0] - q[0, 0]) * (Y - q[0, 1])) / d; w2 = ((q[1, 0] - q[0, 0]) * (Y - q[0, 1]) - (X - q[0, 0]) * (q[1, 1] - q[0, 1])) / d
        k = (w1 >= -1e-6) & (w2 >= -1e-6) & (w1 + w2 <= 1 + 1e-6); o = ((Y - .5).astype(int) * R + (X - .5).astype(int))[k]; w = np.stack([1 - w1 - w2, w1, w2], -1)[k]
        pos[o] = w @ v[[a, b, c]]; nor[o] = w @ n[[a, b, c]]; tri[o] = base + t
    base += len(f)
st = np.array(stretch); order = np.argsort(st[:, 0]); cum = np.cumsum(st[order, 1]) / st[:, 1].sum()
print('LOD0 stretch: median %.2f, 99%% of the surface under %.2f; %.2f mm per texel' % (st[order, 0][np.searchsorted(cum, .5)], st[order, 0][np.searchsorted(cum, .99)], np.average(st[:, 2], weights=st[:, 1]) * 1000))
o = np.flatnonzero(tri >= 0); p, n, t = pos[o], unit(nor[o]), tri[o]; print('covered', len(o) / R / R)
# dense samples of the scan, then the exact closest point on the triangle of the best one
fa, fb, fc = P[F[:, 0]], P[F[:, 1]], P[F[:, 2]]; fn = np.cross(fb - fa, fc - fa); area = np.linalg.norm(fn, axis=1) / 2; fn = unit(fn)
rng = np.random.default_rng(1); cnt = np.maximum(1, np.ceil(area / area.sum() * 1.5e6)).astype(int); sf = np.repeat(np.arange(len(F)), cnt); r = rng.random((len(sf), 2)); r[r.sum(1) > 1] = 1 - r[r.sum(1) > 1]
sp = fa[sf] + r[:, :1] * (fb - fa)[sf] + r[:, 1:] * (fc - fa)[sf]
dist, near = cKDTree(sp).query(p, k=6, workers=6); cand = sf[near]; ok = np.einsum('ijk,ik->ij', fn[cand], n) > 0.1
f = cand[np.arange(len(o)), np.argmin(np.where(ok, dist, dist + 10), 1)]
e1, e2 = (fb - fa)[f], (fc - fa)[f]; q = p - fa[f]; a11, a12, a22 = (e1 * e1).sum(1), (e1 * e2).sum(1), (e2 * e2).sum(1); b1, b2 = (q * e1).sum(1), (q * e2).sum(1)
det = np.maximum(a11 * a22 - a12 ** 2, 1e-18); u = np.clip((a22 * b1 - a12 * b2) / det, 0, 1); w = np.clip((a11 * b2 - a12 * b1) / det, 0, 1); s = np.maximum(u + w, 1); u, w = u / s, w / s
bc = np.stack([1 - u - w, u, w], 1); uv = np.einsum('ij,ijk->ik', bc, T[F[f]]); hn = unit(np.einsum('ij,ijk->ik', bc, N[F[f]]))
def load(m): return np.asarray(Image.open(f'{maps}/{m}.jpg').convert('RGB'), 'f4') / 255
def tap(I):
    h, k = I.shape[:2]; x, y = uv[:, 0] % 1 * k - .5, uv[:, 1] % 1 * h - .5; x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int); fx, fy = (x - x0)[:, None], (y - y0)[:, None]
    g = lambda i, j: I[np.clip(j, 0, h - 1), np.clip(i, 0, k - 1)]
    return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy
hT, hB = grads(e1, e2, (T[F[:, 1]] - T[F[:, 0]])[f], (T[F[:, 2]] - T[F[:, 0]])[f], hn); c = tap(load('nor_gl')) * 2 - 1
wn = unit(hT * c[:, :1] - hB * c[:, 1:2] + hn * c[:, 2:])
E1, E2, D1, D2 = (np.concatenate(z)[t] for z in (E1, E2, D1, D2)); lT, lB = grads(E1, E2, D1, D2, n)
loc = np.linalg.solve(np.stack([lT, lB, n], -1), wn[..., None])[..., 0]; loc[:, 2] = np.maximum(loc[:, 2], .1); loc = unit(loc); loc[:, 1] *= -1
hole = distance_transform_edt(tri.reshape(R, R) < 0, return_distances=False, return_indices=True)
def save(v, m, q):
    I = np.zeros((R * R, 3), 'f4'); I[o] = v; I = I.reshape(R, R, 3)[hole[0], hole[1]]; Image.fromarray((I * 255 + .5).clip(0, 255).astype('u1')).save(f'{out}/{name}_{m}.webp', quality=q, method=6)
save(tap(load('diff')), 'diff', 88); save(loc * .5 + .5, 'nor_gl', 92); save(tap(load('arm')), 'arm', 85)
json.dump(geo, open(f'{out}/{name}_geo.json', 'w'))
print('mean distance to the scan mm', dist.min(1).mean() * 1000, 'verts', [len(g['p']) // 3 for g in geo])
