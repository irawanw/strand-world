// forestSlots.ts - mesh slots for the forest (tree ladder step "mesh near"). Up close an impostor
// breaks down (parallax needles, crown seen from inside), so each lab-tree variant lends its mesh
// to its K nearest forest trees. The instance buffer ends with S = 4*K SLOT ROWS (slotInst.wgsl):
// slot s = copy*4 + variant ti. Moving a slot writes one 144-byte row, not ~240k leaf instances.
// The per-tree time fade (TreeFade, meshIn/meshKeep) cross-fades mesh and impostor with the
// complementary dither (forestRaster.wgsl slotMeshCovers). Nothing is ray-traced.
// Invariants: a slot moves ONLY while its own fade weight is 0; distances are 3D box distances,
// so flying high over the forest assigns nothing. K=1 reproduces the original one-slot path.

import { inverseMat4, mat4FromXform } from './accel';

export interface ForestSlotOptions {
  device: GPUDevice;
  /** instance buffer built with withSlotRows(); slot uniform (vec4u per 4 slots) */
  instBuf: GPUBuffer; slotBuf: GPUBuffer;
  instances: Float32Array; seeds: Uint32Array;
  forestRows: number[]; forestBoxes: Float32Array; treeOffsets: number[][];
  /** per-tree box [minX, minZ, maxX, maxZ, minY, maxY] and trunk XZ, sized S (index s) */
  treeBox: number[][]; trunkXZ: number[][];
  treeCount: number;
  /** mesh-slot copies per variant (1..4); S = 4*K */
  k: number;
  /** search radius (m, 3D box distance): a little beyond meshKeep so the slot is ready in time */
  searchM: number;
}

const ROW = 36; // floats per instance row: wto 16, otw 16, mi 4
const VARIANTS = 4;
const CELL_M = 16;
const FAR = 1e7;
const NO_SLOT = 0xffffffff;
const IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** The instance array plus S identity slot rows (slotInst.wgsl reads them from the end). */
export function withSlotRows(instances: Float32Array, slotN = VARIANTS): Float32Array {
  const out = new Float32Array(instances.length + slotN * ROW);
  out.set(instances);
  for (let s = 0; s < slotN; s++) {
    const o = instances.length + s * ROW;
    out.set(IDENT, o); out.set(IDENT, o + 16);
    new Uint32Array(out.buffer, (o + 32) * 4, 4).set([0, 0, 0, NO_SLOT]);
  }
  return out;
}

/** Row-major 3x4 of a column-major mat4 stored at m[off..off+16]. */
function rowMajor34(m: Float32Array, off: number): number[] {
  const r: number[] = [];
  for (let i = 0; i < 3; i++) for (let c = 0; c < 4; c++) r.push(m[off + c * 4 + i]!);
  return r;
}

export class ForestSlots {
  private readonly grid = new Map<number, number[]>();
  private readonly variant: Uint8Array;
  private readonly cur: number[];
  private readonly slotInst: Uint32Array;
  private readonly slotOtwCpu: Float32Array[] = [];
  private readonly rowBase: number;
  private readonly S: number;
  private logged = false;

  constructor(private readonly o: ForestSlotOptions) {
    this.S = VARIANTS * Math.max(1, Math.min(4, o.k));
    const n = o.forestRows.length, u = new Uint32Array(o.instances.buffer, o.instances.byteOffset);
    this.rowBase = o.instances.length / ROW;
    this.variant = new Uint8Array(n);
    for (let j = 0; j < n; j++) {
      this.variant[j] = u[o.forestRows[j]! * ROW + 34]!;
      const b = o.forestBoxes;
      const key = this.cellKey((b[j * 8]! + b[j * 8 + 4]!) * 0.5, (b[j * 8 + 2]! + b[j * 8 + 6]!) * 0.5);
      const l = this.grid.get(key); if (l) l.push(j); else this.grid.set(key, [j]);
    }
    this.cur = new Array<number>(this.S).fill(-1);
    this.slotInst = new Uint32Array(this.S).fill(NO_SLOT);
    for (let s = 0; s < this.S; s++) { this.slotOtwCpu.push(new Float32Array(IDENT)); this.release(s); }
  }

  private cellKey(x: number, z: number): number {
    return (Math.floor(x / CELL_M) + 32768) * 65536 + (Math.floor(z / CELL_M) + 32768);
  }

  /** 3D box distance from the camera to forest tree j. */
  private boxDistJ(j: number, cam: number[]): number {
    const b = this.o.forestBoxes;
    const ex = Math.max(b[j * 8]! - cam[0]!, 0, cam[0]! - b[j * 8 + 4]!);
    const ey = Math.max(b[j * 8 + 1]! - cam[1]!, 0, cam[1]! - b[j * 8 + 5]!);
    const ez = Math.max(b[j * 8 + 2]! - cam[2]!, 0, cam[2]! - b[j * 8 + 6]!);
    return Math.hypot(ex, ey, ez);
  }

  /**
   * Per variant, the K nearest forest trees (3D box dist <= searchM), sorted ascending.
   * K=1 must reproduce the old `if (d <= bestD) { best = j }` tie rule: the LAST candidate at
   * equal distance wins. Inserting before the first entry with dist >= d achieves that.
   */
  private nearestK(cam: number[]): number[][] {
    const knn: Array<Array<{ row: number; d: number }>> = Array.from({ length: this.o.treeCount }, () => []);
    const k = this.S / VARIANTS;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const l = this.grid.get(this.cellKey(cam[0]! + dx * CELL_M, cam[2]! + dz * CELL_M));
      if (!l) continue;
      for (const j of l) {
        const d = this.boxDistJ(j, cam);
        if (d > this.o.searchM) continue;
        const v = this.variant[j]!;
        if (v >= this.o.treeCount) continue;
        const arr = knn[v]!;
        if (arr.length >= k && d > arr[arr.length - 1]!.d) continue;
        let p = 0;
        while (p < arr.length && arr[p]!.d < d) p++;
        arr.splice(p, 0, { row: j, d });
        if (arr.length > k) arr.length = k;
      }
    }
    return knn.map((a) => a.map((e) => e.row));
  }

  /** True if another slot of the same variant already holds forest row j. */
  private heldByOther(j: number, self: number, ti: number): boolean {
    for (let s = 0; s < this.S; s++)
      if (s !== self && s % VARIANTS === ti && this.cur[s] === j) return true;
    return false;
  }

  /** Once per frame before the fade update. treeA = last frame's per-slot mesh weight. */
  update(cam: number[], treeA: ArrayLike<number>): void {
    const knn = this.nearestK(cam);
    for (let s = 0; s < this.S; s++) {
      const ti = s % VARIANTS, arr = knn[ti]!, cur = this.cur[s]!;
      if (cur >= 0 && arr.includes(cur)) continue;       // still in the K-nearest set
      if (treeA[s]! > 0) continue;                        // fade in progress: slot is frozen
      let row = -1;
      for (const r of arr) if (!this.heldByOther(r, s, ti)) { row = r; break; }
      if (row >= 0) this.assign(s, row, ti); else this.release(s);
    }
    if (!this.logged && this.S > VARIANTS && (this.o.k > 1)) {
      this.logged = true;
      const list: Array<{ s: number; row: number; dist: number }> = [];
      for (let s = 0; s < this.S; s++) {
        const j = this.cur[s]!;
        list.push({ s, row: j, dist: j >= 0 ? Number(this.boxDistJ(j, cam).toFixed(3)) : -1 });
      }
      console.error('[MS2F] slots', JSON.stringify(list));
    }
  }

  /** Current slot transform of slot s (column-major mat4), for CPU users such as wood LOD. */
  slotOtw(s: number): Float32Array { return this.slotOtwCpu[s] ?? IDENT; }

  /** Point slot s (variant ti) at forest tree j: S = F * T(-offset), its seed, its box. */
  private assign(s: number, j: number, ti: number): void {
    const o = this.o, row = o.forestRows[j]!, f = rowMajor34(o.instances, row * ROW + 16);
    const t = o.treeOffsets[ti]!;
    const m = new Float32Array(12);
    for (let i = 0; i < 3; i++) {
      for (let c = 0; c < 3; c++) m[i * 4 + c] = f[i * 4 + c]!;
      m[i * 4 + 3] = f[i * 4 + 3]! - (f[i * 4]! * t[0]! + f[i * 4 + 1]! * t[1]! + f[i * 4 + 2]! * t[2]!);
    }
    const b = o.forestBoxes;
    o.treeBox[s] = [b[j * 8]!, b[j * 8 + 2]!, b[j * 8 + 4]!, b[j * 8 + 6]!, b[j * 8 + 1]!, b[j * 8 + 5]!];
    o.trunkXZ[s] = [f[3]!, f[11]!];
    this.cur[s] = j;
    this.writeRow(s, inverseMat4(m), mat4FromXform(m), o.seeds[row]!, 1, row);
  }

  /** No forest tree near for slot s: identity slot, box parked far away so its fade stays 0. */
  private release(s: number): void {
    this.o.treeBox[s] = [FAR, FAR, FAR + 1, FAR + 1, FAR, FAR + 1];
    this.o.trunkXZ[s] = [FAR, FAR];
    this.cur[s] = -1;
    this.writeRow(s, IDENT, IDENT, 0, 0, NO_SLOT);
  }

  private writeRow(s: number, wto: Float32Array, otw: Float32Array, seed: number, used: number, inst: number): void {
    const r = new Float32Array(ROW);
    r.set(wto, 0); r.set(otw, 16);
    new Uint32Array(r.buffer, 32 * 4, 4).set([seed, used, 0, NO_SLOT]);
    this.o.device.queue.writeBuffer(this.o.instBuf, (this.rowBase + s) * ROW * 4, r.buffer as ArrayBuffer);
    this.slotOtwCpu[s] = new Float32Array(otw);
    this.slotInst[s] = inst;
    this.o.device.queue.writeBuffer(this.o.slotBuf, 0, this.slotInst.buffer as ArrayBuffer);
  }
}
