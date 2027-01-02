import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CellTable, LivePack } from './fieldCells';
import { fieldOfRecords, ForestField } from './forestField';
import { sortBlock, type TreeBlock } from '../../world/scatter/treeBlocks';
import { IMPOSTOR_DENSITY, impostorKeepAt } from '../../config/habitat/compositions/oakWoodland';

let seed = 7;
const rnd = (): number => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed >>> 0) % 100003) / 100003; };
/** a wood over +-half metres with clearings; layers 0..10 */
function wood(half: number, n: number): { records: Float32Array; layer: Uint8Array } {
  const rec: number[] = [], layer: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = (rnd() * 2 - 1) * half, z = (rnd() * 2 - 1) * half;
    if (Math.sin(x / 300) * Math.cos(z / 260) > 0.5) continue;
    rec.push(x, 40 * Math.sin(x / 900), z, rnd() * 6.28, 1 + rnd(), 0); layer.push(Math.floor(rnd() * 11));
  }
  return { records: Float32Array.from(rec), layer: Uint8Array.from(layer) };
}
const place = (f: ForestField): void => f.setPlacer((id, r, l, o) => {
  o.o.set(r.subarray(id * 6, id * 6 + 3), id * 3); o.y[id] = r[id * 6 + 3]!; o.s[id] = r[id * 6 + 4]!; o.l[id] = l;
}, 25);
const frustumAt = (x: number, z: number, yaw: number, far = 9000): THREE.Frustum => {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, far);
  cam.position.set(x, 40, z); cam.rotation.y = yaw; cam.updateMatrixWorld();
  return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
};
/** every cell the slow way: key -> tree ids, ground range */
function plain(f: ForestField): Map<string, { ix: number; iz: number; box: THREE.Box3 }> {
  const cells = new Map<string, { ix: number; iz: number; box: THREE.Box3 }>(), R = f.records;
  for (const b of f.list()) for (let id = b.from; id < b.from + b.n; id++) {
    const ix = Math.floor(R[id * 6]! / 64), iz = Math.floor(R[id * 6 + 2]! / 64), k = `${ix},${iz}`, y = R[id * 6 + 1]!;
    let c = cells.get(k);
    if (!c) cells.set(k, c = { ix, iz, box: new THREE.Box3(
      new THREE.Vector3(ix * 64, y - 2, iz * 64), new THREE.Vector3(ix * 64 + 64, y + 25, iz * 64 + 64)) });
    c.box.min.y = Math.min(c.box.min.y, y - 2); c.box.max.y = Math.max(c.box.max.y, y + 25);
  }
  return cells;
}

describe('field cells', () => {
  const w = wood(5000, 60000), field = fieldOfRecords(w.records, w.layer), { table } = field;
  place(field);
  const views = [[0, 0, 0.3], [900, -1200, 2.1], [-2000, 300, 4.4]] as const;

  it('lists exactly the cells three itself says the view touches, plus their neighbours', () => {
    const cells = plain(field);
    for (const [x, z, yaw] of views) {
      const f = frustumAt(x, z, yaw), far2 = 2200 * 2200, want = new Set<number>();
      for (const c of cells.values()) if ((c.ix * 64 + 32 - x) ** 2 + (c.iz * 64 + 32 - z) ** 2 <= far2 && f.intersectsBox(c.box))
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const j = table.at(c.ix + dx, c.iz + dz); if (j >= 0) want.add(j); }
      expect(want.size).toBeGreaterThan(20);
      const got = table.collect(f, x, z, far2);
      expect(new Set(got)).toEqual(want);
      expect(got.length).toBe(want.size);
      expect(table.missing(f, x, z, far2)).toBe(0);
    }
  });

  it('packs the same trees, sizes and keeps as a plain per-tree loop, and finds each by id', () => {
    const n = field.cap;
    const live = { o: new Float32Array(n * 3), y: new Float32Array(n), s: new Float32Array(n), l: new Float32Array(n), k: new Float32Array(n) };
    const pack = new LivePack(table, field.cellOf, field.base, live), b = field.base;
    expect(pack.indexOf(0)).toBe(-1);
    for (let id = 0; id < n; id += 5) pack.setKeep(id, -id / n);
    for (const [x, z, yaw] of views) {
      const list = table.collect(frustumAt(x, z, yaw), x, z, 9e7), drawn = pack.pack(list, x, z);
      let dst = 0; const at = new Map<number, number>();
      for (const c of list) {
        const kp = impostorKeepAt(Math.hypot(table.cx[c]! - x, table.cz[c]! - z)), count = table.count[c]!;
        const comp = kp < 1 ? Math.min(IMPOSTOR_DENSITY.scaleCap, Math.sqrt(1 / kp)) : 1;
        for (let k = 0; k < (kp >= 1 ? count : Math.max(1, Math.ceil(count * kp))); k++, dst++) {
          const id = table.start[c]! + k;
          expect([live.o[dst * 3], live.o[dst * 3 + 2], live.y[dst], live.l[dst], live.k[dst]])
            .toEqual([b.o[id * 3], b.o[id * 3 + 2], b.y[id], b.l[id], pack.keepOf(id)]);
          expect(live.s[dst]).toBeCloseTo(b.s[id]! * comp, 5);
          at.set(id, dst);
        }
      }
      expect(drawn).toBe(dst);
      for (let id = 0; id < n; id++) expect(pack.indexOf(id)).toBe(at.get(id) ?? -1);
    }
  });
});

describe('a young wood', () => {
  it('is written behind the grown ones, and growing touches nothing before it', () => {
    const w = wood(3000, 20000), field = fieldOfRecords(w.records, w.layer), { table } = field, n = field.cap;
    place(field);
    const live = { o: new Float32Array(n * 3), y: new Float32Array(n), s: new Float32Array(n), l: new Float32Array(n), k: new Float32Array(n) };
    const pack = new LivePack(table, field.cellOf, field.base, live), list = table.collect(frustumAt(0, 0, 0.3), 0, 0, 9e7), full = pack.pack(list, 0, 0);
    const slot = CellTable.slotOf(list[0]!);
    table.share[slot] = 0.3;
    const some = pack.pack(list, 0, 0), { solid } = pack, before = live.o.slice(0, solid * 3);
    expect(solid).toBeLessThan(some);
    expect(some).toBeLessThan(full);
    table.share[slot] = 1;
    expect(pack.packYoung()).toBe(full);
    expect(live.o.slice(0, solid * 3)).toEqual(before);
    for (const ci of list) expect(pack.indexOf(table.start[ci]!)).toBeGreaterThanOrEqual(0);
  });
});

describe('forest field', () => {
  const block = (bx: number, bz: number, n: number): TreeBlock => {
    const r = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) r.set([(bx + rnd()) * 2048, 5, (bz + rnd()) * 2048, rnd() * 6, 1, 0], i * 6);
    return sortBlock(r, new Uint8Array(n).fill(((bx & 3) << 2) | (bz & 3)), bx, bz);
  };
  it('squares come and go for a long walk: what is left is exactly what a new field would hold', () => {
    const f = new ForestField(9000, 9), held = new Map<string, TreeBlock>(), dropped: number[] = [];
    let trees = 0;
    f.onDrop = (a, b) => dropped.push(b - a);
    f.onTrees = (r, s) => { trees += (s * r.length) / 6; };
    place(f);
    for (let step = 0; step < 300; step++) {
      const bx = Math.floor(rnd() * 5) - 2, bz = Math.floor(rnd() * 5) - 2, k = `${bx},${bz}`;
      if (held.has(k) && rnd() < 0.6) { f.remove(bx, bz); held.delete(k); continue; }
      const b = block(bx, bz, Math.floor(rnd() * 1800));
      if (f.add(b, false)) held.set(k, b); else held.delete(k);
    }
    expect(dropped.length).toBeGreaterThan(50);
    expect(f.size).toBe([...held.values()].reduce((n, b) => n + b.layer.length, 0));
    expect(trees).toBe(f.size);
    const used = new Uint8Array(f.cap);
    for (const p of f.list()) {
      const b = held.get(`${p.bx},${p.bz}`)!;
      expect(f.records.subarray(p.from * 6, (p.from + p.n) * 6)).toEqual(b.records);
      for (let id = p.from; id < p.from + p.n; id++) { expect(used[id]).toBe(0); used[id] = 1; }
    }
    const got: number[] = [], want: number[] = [];
    f.near(100, -300, 1500, got);
    for (let id = 0; id < f.cap; id++) if (used[id] && Math.hypot(f.records[id * 6]! - 100, f.records[id * 6 + 2]! + 300) <= 1500) want.push(id);
    expect(got.sort((a, b) => a - b)).toEqual(want);
    // room again after everything has gone
    for (const p of [...f.list()]) f.remove(p.bx, p.bz);
    expect(f.add(block(0, 0, 9000), false)).toBe(true);
  });
  it('refuses a square that does not fit, and grows a new one in', () => {
    const f = new ForestField(100, 4);
    expect(f.add(block(0, 0, 80), true)).toBe(true);
    expect(f.add(block(1, 0, 40), false)).toBe(false);
    expect(f.table.share[f.list()[0]!.slot]).toBe(0);
    for (let i = 0; i < 40; i++) f.grow(0.1);
    expect(f.table.share[f.list()[0]!.slot]).toBe(1);
  });
});
