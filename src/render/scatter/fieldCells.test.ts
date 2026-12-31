import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CellTable, LivePack, cellKey, type Cell } from './fieldCells';
import { IMPOSTOR_DENSITY, impostorKeepAt } from '../../config/habitat/compositions/oakWoodland';

/** a wood of `side` x `side` 64 m cells with holes, 1..9 trees each, ids shuffled */
function wood(side: number): { cells: Cell[]; byKey: Map<number, number>; sorted: Int32Array; n: number } {
  let seed = 7;
  const rnd = (): number => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed >>> 0) % 100003) / 100003; };
  const cells: Cell[] = [], byKey = new Map<number, number>();
  let n = 0;
  for (let ix = -side; ix < side; ix++) for (let iz = -side; iz < side; iz++) {
    if (rnd() < 0.3) continue;
    const y = rnd() * 200, count = 1 + Math.floor(rnd() * 9);
    byKey.set(cellKey(ix, iz), cells.length);
    cells.push({ ix, iz, start: n, count, box: new THREE.Box3(new THREE.Vector3(ix * 64, y, iz * 64), new THREE.Vector3(ix * 64 + 64, y + 25, iz * 64 + 64)) });
    n += count;
  }
  const sorted = Int32Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = sorted[i]!; sorted[i] = sorted[j]!; sorted[j] = t; }
  return { cells, byKey, sorted, n };
}

const frustumAt = (x: number, z: number, yaw: number, far = 9000): THREE.Frustum => {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, far);
  cam.position.set(x, 40, z); cam.rotation.y = yaw; cam.updateMatrixWorld();
  return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
};

describe('field cells', () => {
  const w = wood(40), table = new CellTable(w.cells, w.byKey);
  const views = [[0, 0, 0.3], [900, -1200, 2.1], [-2000, 300, 4.4]] as const;

  it('lists exactly the cells three itself says the view touches, plus their neighbours', () => {
    for (const [x, z, yaw] of views) {
      const f = frustumAt(x, z, yaw), far2 = 2200 * 2200, want = new Set<number>();
      w.cells.forEach((c, i) => {
        if ((c.ix * 64 + 32 - x) ** 2 + (c.iz * 64 + 32 - z) ** 2 <= far2 && f.intersectsBox(c.box)) want.add(i);
      });
      expect(want.size).toBeGreaterThan(20);
      for (const i of [...want]) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const j = w.byKey.get(cellKey(w.cells[i]!.ix + dx, w.cells[i]!.iz + dz)); if (j !== undefined) want.add(j);
      }
      const got = table.collect(f, x, z, far2);
      expect(new Set(got)).toEqual(want);
      expect(got.length).toBe(want.size);
      expect(table.missing(f, x, z, far2)).toBe(0);
    }
  });

  it('packs the same trees, sizes and keeps as a plain per-tree loop, and finds each by id', () => {
    const base = { o: Float32Array.from({ length: w.n * 3 }, (_, i) => i), y: Float32Array.from({ length: w.n }, (_, i) => i / 7),
      s: Float32Array.from({ length: w.n }, (_, i) => 1 + i / w.n), l: Float32Array.from({ length: w.n }, (_, i) => i % 11) };
    const mk = (k: number): Float32Array => new Float32Array(w.n * k);
    const live = { o: mk(3), y: mk(1), s: mk(1), l: mk(1), k: mk(1) };
    const pack = new LivePack(w.cells, w.sorted, base, live);
    expect(pack.indexOf(0)).toBe(-1);
    for (let id = 0; id < w.n; id += 5) pack.setKeep(id, -id / w.n);
    for (const [x, z, yaw] of views) {
      const list = table.collect(frustumAt(x, z, yaw), x, z, 9e7), drawn = pack.pack(list, table, x, z);
      let dst = 0; const at = new Map<number, number>();
      for (const ci of list) {
        const c = w.cells[ci]!, kp = impostorKeepAt(Math.hypot(c.ix * 64 + 32 - x, c.iz * 64 + 32 - z));
        const comp = kp < 1 ? Math.min(IMPOSTOR_DENSITY.scaleCap, Math.sqrt(1 / kp)) : 1;
        for (let k = 0; k < (kp >= 1 ? c.count : Math.max(1, Math.ceil(c.count * kp))); k++, dst++) {
          const p = c.start + k, id = w.sorted[p]!;
          expect([live.o[dst * 3], live.o[dst * 3 + 2], live.y[dst], live.l[dst], live.k[dst]])
            .toEqual([base.o[p * 3], base.o[p * 3 + 2], base.y[p], base.l[p], pack.keepOf(id)]);
          expect(live.s[dst]).toBeCloseTo(base.s[p]! * comp, 5);
          at.set(id, dst);
        }
      }
      expect(drawn).toBe(dst);
      for (let id = 0; id < w.n; id++) expect(pack.indexOf(id)).toBe(at.get(id) ?? -1);
    }
    pack.all();
    expect(pack.indexOf(w.sorted[3]!)).toBe(3);
  });
});
