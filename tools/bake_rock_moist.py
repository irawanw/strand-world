# bake_rock_moist.py <raw models dir> [asset ...] - where rain water runs and stays on each scanned rock.
# Purpose (user 12-31: "moss must lay in waterway and moist part"): lets rain fall on the FULL scan, sends it
# downhill from corner to corner, adds hollows, and stores the result in the free blue channel of the set's arm
# map as a RANK: 0.9 = wetter than 90 % of this rock's surface. The shader then picks how much of a rock is mossy.
# Inputs: <raw>/<asset>/<asset>_1k_geom.gltf, public/models/rocks (run last, after fetch_models, bake_rock_atlas,
# rock_maps_2k). Output: <asset>_arm_moist.jpg and the manifest's arm rows. Needs numpy, scipy, Pillow.
import sys, os, json, numpy as np; sys.path.insert(0, os.path.dirname(__file__))
from multiprocessing import Pool
from PIL import Image
from scipy.sparse import coo_matrix
from scipy.spatial import cKDTree
from scipy.ndimage import distance_transform_edt, gaussian_filter
from rock_lib import read, raster
RAW = sys.argv[1]; DIR = 'public/models/rocks'; z = lambda v: (v - v.mean()) / (v.std() + 1e-9)
def wet(m):
    k, inv = np.unique(np.round(m['p'] * 1e5).astype('i8'), axis=0, return_inverse=True); inv = inv.ravel(); p = k / 1e5; f = inv[m['f']]
    g = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]]); n = np.zeros_like(p); a = np.zeros(len(p)); A = np.linalg.norm(g, axis=1) / 6
    for c in range(3): np.add.at(n, f[:, c], g); np.add.at(a, f[:, c], A)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12); i = np.concatenate([f[:, 0], f[:, 1], f[:, 2]]); j = np.concatenate([f[:, 1], f[:, 2], f[:, 0]])
    G = coo_matrix((np.ones(2 * len(i)), (np.r_[i, j], np.r_[j, i])), (len(p), len(p))).tocsr(); G.data[:] = 1; deg = np.maximum(np.asarray(G.sum(1)).ravel(), 1); Av = lambda v: (G @ v) / (deg[:, None] if v.ndim > 1 else deg)
    y = p[:, 1]; q = a * np.maximum(n[:, 1], 0); ptr, ind = G.indptr, G.indices
    for v in np.argsort(-y):
        nb = ind[ptr[v]:ptr[v + 1]]; d = y[v] - y[nb]; dn = d > 0
        if dn.any(): nb = nb[dn]; w = (d[dn] / np.linalg.norm(p[nb] - p[v], axis=1)) ** 2; q[nb] += q[v] * w / w.sum()
    flow = np.log(q / np.sqrt(np.maximum(a, 1e-12)) + 1e-6); hollow = 0; s = p
    for step, k in ((5, .8), (18, .7), (60, .3)):
        for _ in range(step): s = Av(s)
        hollow = hollow + k * z(np.clip(((s - p) * n).sum(1), *np.percentile(((s - p) * n).sum(1), [1, 99])))
    for _ in range(2): flow = Av(flow)
    return p, z(flow) + hollow + z(np.clip(n[:, 1], -.3, .3)) * 0.35
def bake(asset):
    hi = read(f'{RAW}/{asset}/{asset}_1k_geom.gltf'); man = json.load(open(f'{DIR}/manifest.json')); rows = [m for m in man['models'] if m['asset'] == asset]
    src = Image.open(f"{DIR}/{asset}_arm_2k.jpg" if os.path.exists(f'{DIR}/{asset}_arm_2k.jpg') else next(f'{DIR}/{asset}_arm{e}' for e in ('.webp', '_1k.jpg') if os.path.exists(f'{DIR}/{asset}_arm{e}'))).convert('RGB')
    arm = np.asarray(src).copy(); R = arm.shape[0]; out = np.full((R, R), np.nan); ao = arm[..., 0] / 255.; ao[ao < .12] = .78
    # one set was shaded with its rocks touching: up to 31 % of a rock is pitch black with hard edges
    arm[..., 0] = (ao * 255).astype('u1')
    for r in rows:
        p, w = wet(hi[r['name']]); T = cKDTree(p)
        for lod in ((0, 1) if asset == 'boulder_01' else (0,)):
            m = read(f'{DIR}/rocks_lod{lod}.glb')[r['name']]; ids, bc = raster(m['t'][m['f']] * R, R); k = ids >= 0; M = k.astype('f4'); B = lambda c: gaussian_filter(ao * M, c) / np.maximum(gaussian_filter(M, c), 1e-3)
            crev = np.clip(B(R / 120) - B(R / 1400), -.3, .3); q = np.einsum('ij,ijk->ik', bc[k], m['p'][m['f']][ids[k]])
            d, near = T.query(q, k=6); g = 1 / (d + 1e-4) ** 2; v = (w[near] * g).sum(1) / g.sum(1); v = z(v) + z(crev[k]) * 0.45; o = np.empty(len(v)); o[np.argsort(v)] = np.linspace(0, 1, len(v)); out[k] = o
    h = distance_transform_edt(np.isnan(out), return_distances=False, return_indices=True); arm[..., 2] = (out[h[0], h[1]] * 255 + .5).astype('u1')
    Image.fromarray(arm).save(f'{DIR}/{asset}_arm_moist.jpg', quality=88, subsampling=0); return asset
if __name__ == '__main__':
    man = json.load(open(f'{DIR}/manifest.json')); todo = sys.argv[2:] or sorted({m['asset'] for m in man['models']})
    with Pool(4) as pool:
        for a in pool.imap_unordered(bake, todo): print(a, os.path.getsize(f'{DIR}/{a}_arm_moist.jpg') // 1024, 'KB')
    for m in man['models']:
        if m['asset'] in todo: m['arm'] = f"{m['asset']}_arm_moist.jpg"
    json.dump(man, open(f'{DIR}/manifest.json', 'w'), indent=2)
