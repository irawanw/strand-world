# rock_lib.py - shared by tools/bake_rock_moist.py and tools/bake_ground_stones.py: reads glTF / GLB
# meshes in world space and rasterises triangles with numpy. No side effects.
import json, os, struct, numpy as np
CT = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4', 5120: 'i1', 5122: '<i2'}; NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)
def read(path):
    """-> {node name: dict(p, n, t, f)}, recentred like tools/fetch_models.mjs (XZ bbox centre, base at y = 0)."""
    raw = open(path, 'rb').read()
    if raw[:4] == b'glTF':
        n = struct.unpack('<I', raw[12:16])[0]; g = json.loads(raw[20:20 + n]); bufs = [raw[28 + n:]]
    else:
        g = json.loads(raw); bufs = [open(os.path.join(os.path.dirname(path), b['uri']), 'rb').read() for b in g['buffers']]
    def acc(i):
        a = g['accessors'][i]; v = g['bufferViews'][a['bufferView']]; d = np.dtype(CT[a['componentType']]); c = NC[a['type']]
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0); st = v.get('byteStride') or d.itemsize * c
        x = np.ndarray((a['count'], c), d, bufs[v.get('buffer', 0)], o, (st, d.itemsize)).copy()
        return x / np.iinfo(d).max if a.get('normalized') else x
    out = {}
    def walk(i, M):
        nd = g['nodes'][i]
        if 'matrix' in nd: L = np.array(nd['matrix'], 'f8').reshape(4, 4).T
        else:
            x, y, z, w = nd.get('rotation', [0, 0, 0, 1]); L = np.eye(4)
            L[:3, :3] = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) * np.array(nd.get('scale', [1, 1, 1]))
            L[:3, 3] = nd.get('translation', [0, 0, 0])
        W = M @ L
        if 'mesh' in nd:
            P, N, T, F, b = [], [], [], [], 0
            for pr in g['meshes'][nd['mesh']]['primitives']:
                A = pr['attributes']; p = acc(A['POSITION']); P.append(p); N.append(acc(A['NORMAL'])); T.append(acc(A['TEXCOORD_0'])); F.append(acc(pr['indices']).reshape(-1, 3).astype(int) + b); b += len(p)
            p = np.concatenate(P).astype('f8') @ W[:3, :3].T + W[:3, 3]; n = unit(np.concatenate(N).astype('f8') @ W[:3, :3].T); lo, hi = p.min(0), p.max(0)
            out[nd['name']] = dict(p=p - [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2], n=n, t=np.concatenate(T).astype('f8'), f=np.concatenate(F))
        for c in nd.get('children', []): walk(c, W)
    for r in g['scenes'][g.get('scene', 0)]['nodes']: walk(r, np.eye(4))
    return out
def raster(q, R, z=None):
    """Triangles q (n, 3, 2) in pixels of an R x R image -> (triangle id or -1, barycentrics); z (n, 3): highest wins."""
    ids = np.full((R, R), -1); bc = np.zeros((R, R, 3), 'f4'); top = np.full((R, R), -1e9)
    for i, (a, b, c) in enumerate(q):
        d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(d) < 1e-9: continue
        x0, y0 = max(int(min(a[0], b[0], c[0]) - .5), 0), max(int(min(a[1], b[1], c[1]) - .5), 0); x1, y1 = min(int(max(a[0], b[0], c[0]) + 1.5), R), min(int(max(a[1], b[1], c[1]) + 1.5), R)
        if x0 >= x1 or y0 >= y1: continue
        X, Y = np.meshgrid(np.arange(x0, x1) + .5 - a[0], np.arange(y0, y1) + .5 - a[1])
        u = (X * (c[1] - a[1]) - (c[0] - a[0]) * Y) / d; v = ((b[0] - a[0]) * Y - X * (b[1] - a[1])) / d; k = (u >= -1e-4) & (v >= -1e-4) & (u + v <= 1.0001)
        w = np.stack([1 - u - v, u, v], -1); s = np.s_[y0:y1, x0:x1]
        if z is not None: h = w @ z[i]; k &= h > top[s]; top[s][k] = h[k]
        ids[s][k] = i; bc[s][k] = w[k]
    return ids, bc
