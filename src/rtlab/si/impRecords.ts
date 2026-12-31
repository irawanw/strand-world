// impRecords.ts - S2: the two small uniform records uploaded once per plant/variant. The impostor
// record holds centre, bounds, radius and atlas grid/res/mips; the plant record holds the yaw/scale
// matrix and the tree slot. Pure data packing, no GPU-side decisions.

export interface ImpRecordOptions {
  trees: Array<{ bmin: [number, number, number]; bmax: [number, number, number] }>;
  treeOffsets: number[][];
  raster: boolean;
  hero: number;
  meshTrees: boolean[];
}

export interface ImpRecords { albedoBytes: ArrayBuffer; plantBytes: ArrayBuffer }

export function packImpRecords(o: ImpRecordOptions): ImpRecords {
  const albedoBytes = new ArrayBuffer(4 * 80), iv = new DataView(albedoBytes);
  const plantBytes = new ArrayBuffer(4 * 64), pv = new DataView(plantBytes);
  for (let v = 0; v < 4; v++) {
    // A single baked tree (our X8 forest oak) fills all four SI slots: the runtime contract
    // is four records, not four distinct trees.
    const t = o.trees[v] ?? o.trees[0]!, mn = t.bmin, mx = t.bmax;
    const cx = (mn[0]! + mx[0]!) / 2, cy = (mn[1]! + mx[1]!) / 2, cz = (mn[2]! + mx[2]!) / 2;
    const R = Math.hypot(mx[0]! - mn[0]!, mx[1]! - mn[1]!, mx[2]! - mn[2]!) / 2;
    const off = v * 80;
    for (let k = 0; k < 3; k++) {
      iv.setFloat32(off + k * 4, [cx, cy, cz][k]!, true);
      iv.setFloat32(off + 16 + k * 4, mn[k]!, true);
      iv.setFloat32(off + 32 + k * 4, mx[k]!, true);
    }
    iv.setFloat32(off + 12, R, true);
    iv.setFloat32(off + 48, 0.21, true); iv.setFloat32(off + 52, 0.27, true);
    iv.setFloat32(off + 56, 0.12, true);
    iv.setFloat32(off + 60, Math.max(0.25, Math.min(1.2, (mx[1]! - mn[1]!) / 16)), true);
    iv.setUint32(off + 64, 12, true); iv.setUint32(off + 68, 448, true); iv.setUint32(off + 72, 5, true);
    const po = v * 64;
    pv.setFloat32(po, 1, true); pv.setFloat32(po + 4, 0, true); pv.setFloat32(po + 8, 0, true);
    pv.setFloat32(po + 12, o.treeOffsets[v]![0]!, true);
    pv.setFloat32(po + 16, 0, true); pv.setFloat32(po + 20, 1, true); pv.setFloat32(po + 24, 0, true);
    pv.setFloat32(po + 28, o.treeOffsets[v]![1]!, true);
    pv.setFloat32(po + 32, 0, true); pv.setFloat32(po + 36, 0, true); pv.setFloat32(po + 40, 1, true);
    pv.setFloat32(po + 44, o.treeOffsets[v]![2]!, true);
    pv.setUint32(po + 48, v, true);
    pv.setUint32(po + 52, o.raster && v === o.hero ? 2 : (o.meshTrees[v] ? 1 : 0), true);
  }
  return { albedoBytes, plantBytes };
}
