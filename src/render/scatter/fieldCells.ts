/* fieldCells.ts - the field culler's cell tables: which cells a view touches, and the live
 * instance prefix packed from them (split from fieldCuller.ts).
 * Purpose: a walking camera re-culls tens of thousands of trees; this keeps that to flat typed
 *   arrays and straight copies (user 12-31 dense wood fps: the per-tree loops were 1.4 s of 7.7 s).
 * Inputs: the 64 m cells of chunkRecords (instances sorted by cell), the padded frustum, the eye.
 * Outputs: visible cells in `list`, the packed live arrays, and tree id <-> live instance lookup.
 * Invariants: everything is indexed by SORTED position (cell.start + k), so a cell's drawn prefix
 *   is one straight copy; a tree is live only while its cell carries the current pack stamp.
 * How to change safely: fieldCells.test.ts compares both steps with the plain per-tree version. */
import * as THREE from 'three';
import { impostorKeepAt, IMPOSTOR_DENSITY } from '../../config/habitat/compositions/oakWoodland';

export interface Cell { ix: number; iz: number; start: number; count: number; box: THREE.Box3 }

/** The keep(d) knobs any species' density row carries (IMPOSTOR_DENSITY fits). */
export interface DensityRow {
  readonly fullM: number; readonly edgeM: number; readonly vistaM: number;
  readonly midKeep: number; readonly beyondKeep: number;
  readonly bucketM: number; readonly scaleCap: number;
  /** a species' own keep(d) (PT.10b ground fill); absent = the oak impostorKeepAt */
  readonly keep?: (dM: number) => number;
}

/** F1.3: numeric cell key (was a `${ix},${iz}` string built per lookup per frame).
 *  Exact while |ix|,|iz| < 32768 (cells are 64 m; the world is ~±8 km). */
export const cellKey = (ix: number, iz: number): number => (ix + 32768) * 65536 + (iz + 32768);

/** True when the box at `o` (min xyz, max xyz) is not fully behind any plane (stride 4). */
function touches(pl: Float64Array, b: Float64Array, o: number): boolean {
  for (let p = 0; p < 24; p += 4) {
    const nx = pl[p]!, ny = pl[p + 1]!, nz = pl[p + 2]!;
    if (nx * b[nx > 0 ? o + 3 : o]! + ny * b[ny > 0 ? o + 4 : o + 1]! + nz * b[nz > 0 ? o + 5 : o + 2]! + pl[p + 3]! < 0) return false;
  }
  return true;
}

function writeBox(b: Float64Array, o: number, box: THREE.Box3): void {
  b[o] = box.min.x; b[o + 1] = box.min.y; b[o + 2] = box.min.z;
  b[o + 3] = box.max.x; b[o + 4] = box.max.y; b[o + 5] = box.max.z;
}

/** Cell boxes, centres, the 8 neighbours of each cell and 512 m super-cells, built once. */
export class CellTable {
  readonly cx: Float32Array;
  readonly cz: Float32Array;
  /** generation stamp of the last collect that listed the cell */
  readonly mark: Int32Array;
  readonly list: number[] = [];
  gen = 0;
  private readonly box: Float64Array;
  private readonly near: Int32Array;
  private readonly supBox: Float64Array;
  private readonly supStart: Int32Array;
  private readonly members: Int32Array;
  private readonly planes = new Float64Array(24);

  constructor(cells: readonly Cell[], byKey: ReadonlyMap<number, number>) {
    const n = cells.length;
    this.cx = new Float32Array(n); this.cz = new Float32Array(n); this.mark = new Int32Array(n);
    this.box = new Float64Array(n * 6); this.near = new Int32Array(n * 8).fill(-1);
    const supers: Array<{ box: THREE.Box3; members: number[] }> = [], supByKey = new Map<number, number>();
    cells.forEach((c, ci) => {
      writeBox(this.box, ci * 6, c.box);
      this.cx[ci] = (c.box.min.x + c.box.max.x) / 2;
      this.cz[ci] = (c.box.min.z + c.box.max.z) / 2;
      let k = ci * 8;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++)
        if (dx || dz) this.near[k++] = byKey.get(cellKey(c.ix + dx, c.iz + dz)) ?? -1;
      const sk = cellKey(Math.floor(c.ix / 8), Math.floor(c.iz / 8));
      let si = supByKey.get(sk);
      if (si === undefined) { si = supers.length; supByKey.set(sk, si); supers.push({ box: c.box.clone(), members: [] }); }
      else supers[si]!.box.union(c.box);
      supers[si]!.members.push(ci);
    });
    this.supBox = new Float64Array(supers.length * 6); this.supStart = new Int32Array(supers.length + 1);
    this.members = new Int32Array(n);
    supers.forEach((s, i) => {
      writeBox(this.supBox, i * 6, s.box);
      this.members.set(s.members, this.supStart[i]!); this.supStart[i + 1] = this.supStart[i]! + s.members.length;
    });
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
    const { list, mark, near, cx, cz, supStart, members } = this, gen = ++this.gen;
    let n = 0;
    for (let s = 0; s + 1 < supStart.length; s++) {
      if (!touches(this.planes, this.supBox, s * 6)) continue;
      for (let m = supStart[s]!; m < supStart[s + 1]!; m++) {
        const ci = members[m]!, dx = cx[ci]! - ex, dz = cz[ci]! - ez;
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
      const dx = this.cx[ci]! - ex, dz = this.cz[ci]! - ez;
      if (dx * dx + dz * dz <= far2 && this.mark[ci] !== this.gen && touches(this.planes, this.box, ci * 6)) miss++;
    }
    return miss;
  }

  /** PT.8h H1 repack key: checksum over (cell, distance bucket) in list order. */
  checksum(ex: number, ez: number, bucketM: number): number {
    let sig = this.list.length;
    for (const ci of this.list) {
      const dx = this.cx[ci]! - ex, dz = this.cz[ci]! - ez;
      sig = (Math.imul(sig, 31) + Math.imul(ci + 1, 7) + Math.floor(Math.sqrt(dx * dx + dz * dz) / bucketM)) | 0;
    }
    return sig;
  }
}

export interface InstArrays { o: Float32Array; y: Float32Array; s: Float32Array; l: Float32Array | null; k: Float32Array }

/** The live instance arrays (a compacted prefix of the sorted base) and the id lookup. */
export class LivePack {
  /** signed impostor keep by SORTED position; the pool writes it by tree id */
  private readonly keep: Float32Array;
  private readonly posOf: Int32Array;
  private readonly cellOf: Int32Array;
  private readonly at: Int32Array;
  private readonly drawnOf: Int32Array;
  private readonly stamp: Int32Array;
  private gen = 0;

  constructor(private readonly cells: readonly Cell[], sorted: Int32Array,
    private readonly base: Omit<InstArrays, 'k'>, private readonly live: InstArrays) {
    const n = sorted.length;
    this.keep = new Float32Array(n).fill(1);
    this.posOf = new Int32Array(n); this.cellOf = new Int32Array(n);
    for (let p = 0; p < n; p++) this.posOf[sorted[p]!] = p;
    cells.forEach((c, ci) => this.cellOf.fill(ci, c.start, c.start + c.count));
    this.at = new Int32Array(cells.length); this.drawnOf = new Int32Array(cells.length); this.stamp = new Int32Array(cells.length);
  }

  /** Copy each listed cell's hash-sorted PREFIX - keep(camera distance to the cell centre) of
   *  its instances, survivors scaled by sqrt(1/keep) clamped. Returns the drawn count. */
  pack(list: readonly number[], t: CellTable, ex: number, ez: number, density: DensityRow = IMPOSTOR_DENSITY): number {
    const { keep } = this, gen = ++this.gen, { o: bo, y: by, s: bs, l: bl } = this.base;
    const { o: lo, y: ly, s: ls, l: ll, k: lk } = this.live;
    let dst = 0;
    for (const ci of list) {
      const c = this.cells[ci]!, s = c.start, d = Math.sqrt((t.cx[ci]! - ex) ** 2 + (t.cz[ci]! - ez) ** 2);
      const kp = density.keep ? density.keep(d) : impostorKeepAt(d);
      const n = kp >= 1 ? c.count : Math.max(1, Math.ceil(c.count * kp)), e = s + n;
      const comp = kp < 1 ? Math.min(density.scaleCap, Math.sqrt(1 / kp)) : 1;
      // most cells hold a few trees: a plain loop beats creating five array views per cell
      for (let p = s, q = dst; p < e; p++, q++) {
        lo[q * 3] = bo[p * 3]!; lo[q * 3 + 1] = bo[p * 3 + 1]!; lo[q * 3 + 2] = bo[p * 3 + 2]!;
        ly[q] = by[p]!; ls[q] = bs[p]! * comp; lk[q] = keep[p]!;
      }
      if (ll && bl) for (let p = s, q = dst; p < e; p++, q++) ll[q] = bl[p]!;
      this.at[ci] = dst; this.drawnOf[ci] = n; this.stamp[ci] = gen;
      dst += n;
    }
    return dst;
  }

  /** Every instance live in sorted order (the cull switched off). */
  all(): void {
    const { base, live } = this, gen = ++this.gen;
    live.o.set(base.o); live.y.set(base.y); live.s.set(base.s); if (live.l && base.l) live.l.set(base.l);
    live.k.set(this.keep);
    this.cells.forEach((c, ci) => { this.at[ci] = c.start; this.drawnOf[ci] = c.count; this.stamp[ci] = gen; });
  }

  /** The live instance drawing tree `id`, or -1 while it is culled or thinned out. */
  indexOf(id: number): number {
    const p = this.posOf[id]!, ci = this.cellOf[p]!, k = p - this.cells[ci]!.start;
    return this.gen > 0 && this.stamp[ci] === this.gen && k < this.drawnOf[ci]! ? this.at[ci]! + k : -1;
  }
  keepOf(id: number): number { return this.keep[this.posOf[id]!]!; }
  setKeep(id: number, v: number): void { this.keep[this.posOf[id]!] = v; }
}
