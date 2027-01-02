/* fieldCells.ts - the forest culler's cell tables: which 64 m cells a view touches, and the live instance
 * prefix packed from them.
 * Purpose: a walking camera re-culls tens of thousands of trees; this keeps that to flat typed arrays and
 *   straight copies (user 12-31 dense wood fps: the per-tree loops were 1.4 s of 7.7 s).
 * Inputs: forest blocks put into fixed slots (render/scatter/forestField.ts), the padded frustum, the eye.
 * Outputs: visible cells in `list`, the packed live arrays, and tree id <-> live instance lookup.
 * Invariants: a slot owns the same run of cells and super-cells whatever block is in it, so a block comes or
 *   goes without touching the others (only the neighbour links along its rim). A cell's trees are one run of
 *   ids in hash order, so its drawn prefix is one straight copy.
 * How to change safely: fieldCells.test.ts compares both steps with the plain per-tree version. */
import type * as THREE from 'three';
import { impostorKeepAt, IMPOSTOR_DENSITY } from '../../config/habitat/compositions/oakWoodland';
import { CELL_M, SIDE } from '../../world/scatter/treeBlocks';

/** The keep(d) knobs any species' density row carries (IMPOSTOR_DENSITY fits). */
export interface DensityRow {
  readonly fullM: number; readonly edgeM: number; readonly vistaM: number;
  readonly midKeep: number; readonly beyondKeep: number;
  readonly bucketM: number; readonly scaleCap: number;
  /** a species' own keep(d) (PT.10b ground fill); absent = the oak impostorKeepAt */
  readonly keep?: (dM: number) => number;
}

/** True when the box at `o` (min xyz, max xyz) is not fully behind any plane (stride 4). */
function touches(pl: Float64Array, b: Float64Array, o: number): boolean {
  for (let p = 0; p < 24; p += 4) {
    const nx = pl[p]!, ny = pl[p + 1]!, nz = pl[p + 2]!;
    if (nx * b[nx > 0 ? o + 3 : o]! + ny * b[ny > 0 ? o + 4 : o + 1]! + nz * b[nz > 0 ? o + 5 : o + 2]! + pl[p + 3]! < 0) return false;
  }
  return true;
}

/** Cells of a block, super-cells of a block, cells along a super-cell (512 m). */
const CELLS = SIDE * SIDE, SUP = 8, SUPERS = (SIDE / SUP) ** 2, SUP_SIDE = SIDE / SUP;
const slotKey = (bx: number, bz: number): number => (bx + 32768) * 65536 + (bz + 32768);

export class CellTable {
  readonly cx: Float32Array;
  readonly cz: Float32Array;
  /** first tree id and tree count of every cell; count 0 = no such cell */
  readonly start: Int32Array;
  readonly count: Int32Array;
  /** generation stamp of the last collect that listed the cell */
  readonly mark: Int32Array;
  readonly list: number[] = [];
  /** share of its trees each slot may draw now, 0..1 (a new block grows in) */
  readonly share: Float32Array;
  gen = 0;
  /** goes up whenever other trees move into the slot */
  private readonly rev: Int32Array;
  private readonly box: Float64Array;
  private readonly near: Int32Array;
  private readonly supBox: Float64Array;
  private readonly supOn: Uint8Array;
  private readonly slotAt = new Map<number, number>();
  private readonly planes = new Float64Array(24);

  constructor(readonly slots: number) {
    const n = slots * CELLS;
    this.cx = new Float32Array(n); this.cz = new Float32Array(n); this.mark = new Int32Array(n);
    this.start = new Int32Array(n); this.count = new Int32Array(n);
    this.box = new Float64Array(n * 6); this.near = new Int32Array(n * 8).fill(-1);
    this.supBox = new Float64Array(slots * SUPERS * 6); this.supOn = new Uint8Array(slots * SUPERS);
    this.share = new Float32Array(slots).fill(1); this.rev = new Int32Array(slots);
  }

  static slotOf(cell: number): number { return Math.floor(cell / CELLS); }

  /** The cell with 64 m index (ix, iz), or -1 when there is none or it is empty. */
  at(ix: number, iz: number): number {
    const bx = Math.floor(ix / SIDE), bz = Math.floor(iz / SIDE), s = this.slotAt.get(slotKey(bx, bz));
    if (s === undefined) return -1;
    const c = s * CELLS + (ix - bx * SIDE) * SIDE + (iz - bz * SIDE);
    return this.count[c]! > 0 ? c : -1;
  }

  /** Put a block into a slot: `starts` of its cells (treeBlocks.ts) counted from id `base`; ground height by id. */
  set(slot: number, bx: number, bz: number, starts: Uint32Array, base: number, groundY: (id: number) => number, treeM: number): void {
    const { box, supBox, supOn } = this, c0 = slot * CELLS, s0 = slot * SUPERS;
    this.slotAt.set(slotKey(bx, bz), slot); this.rev[slot]!++;
    for (let k = s0; k < s0 + SUPERS; k++) { supOn[k] = 0; supBox.fill(Infinity, k * 6, k * 6 + 3); supBox.fill(-Infinity, k * 6 + 3, k * 6 + 6); }
    for (let lx = 0; lx < SIDE; lx++) for (let lz = 0; lz < SIDE; lz++) {
      const l = lx * SIDE + lz, c = c0 + l, o = c * 6, x = (bx * SIDE + lx) * CELL_M, z = (bz * SIDE + lz) * CELL_M;
      const from = base + starts[l]!, n = starts[l + 1]! - starts[l]!;
      this.start[c] = from; this.count[c] = n;
      this.cx[c] = x + CELL_M / 2; this.cz[c] = z + CELL_M / 2;
      if (n === 0) continue;
      let lo = Infinity, hi = -Infinity;
      for (let id = from; id < from + n; id++) { const y = groundY(id); if (y < lo) lo = y; if (y > hi) hi = y; }
      box[o] = x; box[o + 1] = lo - 2; box[o + 2] = z; box[o + 3] = x + CELL_M; box[o + 4] = hi + treeM; box[o + 5] = z + CELL_M;
      const s = s0 + Math.floor(lx / SUP) * SUP_SIDE + Math.floor(lz / SUP);
      supOn[s] = 1;
      for (let a = 0; a < 3; a++) {
        supBox[s * 6 + a] = Math.min(supBox[s * 6 + a]!, box[o + a]!);
        supBox[s * 6 + 3 + a] = Math.max(supBox[s * 6 + 3 + a]!, box[o + 3 + a]!);
      }
    }
    this.link(bx, bz);
  }

  clear(slot: number, bx: number, bz: number): void {
    this.slotAt.delete(slotKey(bx, bz));
    this.count.fill(0, slot * CELLS, (slot + 1) * CELLS);
    this.supOn.fill(0, slot * SUPERS, (slot + 1) * SUPERS);
    this.link(bx, bz);
  }

  /** Neighbour links of a block and of the ring of cells around it. */
  private link(bx: number, bz: number): void {
    const x0 = bx * SIDE - 1, z0 = bz * SIDE - 1;
    for (let ix = x0; ix <= x0 + SIDE + 1; ix++) for (let iz = z0; iz <= z0 + SIDE + 1; iz++) {
      const c = this.at(ix, iz);
      if (c < 0) continue;
      let k = c * 8;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (dx || dz) this.near[k++] = this.at(ix + dx, iz + dz);
    }
  }

  private load(f: THREE.Frustum): void {
    f.planes.forEach((p, i) => {
      this.planes[i * 4] = p.normal.x; this.planes[i * 4 + 1] = p.normal.y;
      this.planes[i * 4 + 2] = p.normal.z; this.planes[i * 4 + 3] = p.constant;
    });
  }

  /** PT.8h H1/H3: `list` = the cells the frustum touches within `far2`, then their neighbours. */
  collect(f: THREE.Frustum, ex: number, ez: number, far2: number): readonly number[] {
    this.load(f);
    const { list, mark, near, cx, cz, count, supOn } = this, gen = ++this.gen;
    let n = 0;
    for (let s = 0; s < supOn.length; s++) {
      if (!supOn[s] || !touches(this.planes, this.supBox, s * 6)) continue;
      const slot = Math.floor(s / SUPERS), k = s - slot * SUPERS, sx = Math.floor(k / SUP_SIDE) * SUP, sz = (k % SUP_SIDE) * SUP;
      for (let lx = sx; lx < sx + SUP; lx++) for (let lz = sz; lz < sz + SUP; lz++) {
        const ci = slot * CELLS + lx * SIDE + lz;
        if (count[ci] === 0) continue;
        const dx = cx[ci]! - ex, dz = cz[ci]! - ez;
        if (dx * dx + dz * dz > far2 || !touches(this.planes, this.box, ci * 6)) continue;
        mark[ci] = gen; list[n++] = ci;
      }
    }
    const seen = n;
    for (let k = 0; k < seen; k++) for (let j = list[k]! * 8, e = j + 8; j < e; j++) {
      const ci = near[j]!;
      if (ci >= 0 && mark[ci] !== gen) { mark[ci] = gen; list[n++] = ci; }
    }
    list.length = n;
    return list;
  }

  /** ?prof=1: cells this frustum touches within `far2` that the last collect did not list. */
  missing(f: THREE.Frustum, ex: number, ez: number, far2: number): number {
    this.load(f);
    let miss = 0;
    for (let ci = 0; ci < this.mark.length; ci++) {
      if (this.count[ci] === 0) continue;
      const dx = this.cx[ci]! - ex, dz = this.cz[ci]! - ez;
      if (dx * dx + dz * dz <= far2 && this.mark[ci] !== this.gen && touches(this.planes, this.box, ci * 6)) miss++;
    }
    return miss;
  }

  /** PT.8h H1 repack key: checksum over (cell, whose trees stand there, distance bucket) in list order. */
  checksum(ex: number, ez: number, bucketM: number): number {
    let sig = this.list.length;
    for (const ci of this.list) {
      const dx = this.cx[ci]! - ex, dz = this.cz[ci]! - ez;
      const who = Math.imul(ci + 1, 7) + Math.imul(this.rev[CellTable.slotOf(ci)]!, 65537);
      sig = (Math.imul(sig, 31) + who + Math.floor(Math.sqrt(dx * dx + dz * dz) / bucketM)) | 0;
    }
    return sig;
  }
}

export interface InstArrays { o: Float32Array; y: Float32Array; s: Float32Array; l: Float32Array; k: Float32Array }

/** The live instance arrays (a compacted copy of the visible cells' prefixes) and the id lookup. */
export class LivePack {
  /** signed impostor keep by tree id; the pool writes it */
  readonly keep: Float32Array;
  private readonly at: Int32Array;
  private readonly drawnOf: Int32Array;
  private readonly stamp: Int32Array;
  private gen = 0;

  constructor(private readonly table: CellTable, private readonly cellOf: Int32Array,
    private readonly base: Omit<InstArrays, 'k'>, private readonly live: InstArrays) {
    const n = table.count.length;
    this.keep = new Float32Array(cellOf.length).fill(1);
    this.at = new Int32Array(n); this.drawnOf = new Int32Array(n); this.stamp = new Int32Array(n);
  }

  /** Cells of young woods, packed last: while they grow, only the tail from `solid` on is written again. */
  private readonly young: number[] = [];
  solid = 0;
  private ex = 0;
  private ez = 0;
  private density: DensityRow = IMPOSTOR_DENSITY;

  /** Copy each listed cell's PREFIX - keep(camera distance to the cell centre) of its trees, survivors
   *  scaled by sqrt(1/keep) clamped. Returns the drawn count. */
  pack(list: readonly number[], ex: number, ez: number, density: DensityRow = IMPOSTOR_DENSITY): number {
    const { young, table: t } = this;
    this.gen++; this.ex = ex; this.ez = ez; this.density = density;
    young.length = 0;
    let dst = 0;
    for (const ci of list) if (t.share[CellTable.slotOf(ci)]! < 1) young.push(ci); else dst = this.put(ci, dst);
    this.solid = dst;
    return this.packYoung();
  }

  /** The young woods of the last pack again, at their present share. Returns the drawn count. */
  packYoung(): number {
    let dst = this.solid;
    for (const ci of this.young) dst = this.put(ci, dst);
    return dst;
  }

  private put(ci: number, dst: number): number {
    const { keep, table: t, density, ex, ez } = this, { o: bo, y: by, s: bs, l: bl } = this.base;
    const { o: lo, y: ly, s: ls, l: ll, k: lk } = this.live, room = lk.length;
    const s = t.start[ci]!, count = t.count[ci]!, d = Math.sqrt((t.cx[ci]! - ex) ** 2 + (t.cz[ci]! - ez) ** 2);
    const kp = density.keep ? density.keep(d) : impostorKeepAt(d), grown = t.share[CellTable.slotOf(ci)]!;
    const full = kp >= 1 ? count : Math.max(1, Math.ceil(count * kp));
    const n = Math.min(grown >= 1 ? full : Math.floor(full * grown), room - dst), e = s + n;
    const comp = kp < 1 ? Math.min(density.scaleCap, Math.sqrt(1 / kp)) : 1;
    // most cells hold a few trees: a plain loop beats creating five array views per cell
    for (let p = s, q = dst; p < e; p++, q++) {
      lo[q * 3] = bo[p * 3]!; lo[q * 3 + 1] = bo[p * 3 + 1]!; lo[q * 3 + 2] = bo[p * 3 + 2]!;
      ly[q] = by[p]!; ls[q] = bs[p]! * comp; ll[q] = bl[p]!; lk[q] = keep[p]!;
    }
    this.at[ci] = dst; this.drawnOf[ci] = n; this.stamp[ci] = this.gen;
    return dst + n;
  }

  /** The live instance drawing tree `id`, or -1 while it is culled or thinned out. */
  indexOf(id: number): number {
    const ci = this.cellOf[id]!, k = id - this.table.start[ci]!;
    return this.gen > 0 && this.stamp[ci] === this.gen && k >= 0 && k < this.drawnOf[ci]! ? this.at[ci]! + k : -1;
  }
  keepOf(id: number): number { return this.keep[id]!; }
  setKeep(id: number, v: number): void { this.keep[id] = v; }
}
