/* forestField.ts - every planted tree round the player, in arrays of a fixed size.
 * Purpose: blocks of forest (world/scatter/treeBlocks.ts) come and go; the near stands, the far pictures and
 *   the shadow bakes all read these arrays, so nobody copies the forest.
 * Inputs: TreeBlocks, the picture placement of a record. Outputs: ForestField: records, layer, base (picture
 *   instances), table (cells), near(), forCells().
 * Invariants: a tree's id is its place in the arrays and stays while its block does. A freed run is reused, so
 *   whoever holds ids is told first (onDrop). Nothing here allocates after construction except `runs`.
 * How to change safely: sizes come from config/forestStream.ts; a block that does not
 *   fit is refused, never cut. */
import { BLOCK_M, CELL_M, SIDE, sortBlock, type TreeBlock } from '../../world/scatter/treeBlocks';
import { CellTable, type InstArrays } from './fieldCells';

interface Placed { slot: number; from: number; n: number; bx: number; bz: number; grown: number }
/** Writes tree `id`'s picture instance (origin, yaw, size, layer) from its record. */
export type PlaceTree = (id: number, records: Float32Array, layer: number, out: Omit<InstArrays, 'k'>) => void;
/** A new wood grows in over this long, seconds. */
const GROW_S = 3;

export class ForestField {
  readonly records: Float32Array;
  readonly layer: Uint8Array;
  readonly cellOf: Int32Array;
  readonly base: Omit<InstArrays, 'k'>;
  readonly table: CellTable;
  /** goes up whenever trees were added or taken away */
  version = 0;
  /** goes up when a young wood shows more of its trees */
  shown = 0;
  /** false while blocks are on their way: bakes over the whole forest wait */
  settled = true;
  /** told which ids are about to go */
  onDrop: (from: number, to: number) => void = () => undefined;
  /** told which trees came (+1) or went (-1) */
  onTrees: (records: Float32Array, sign: 1 | -1) => void = () => undefined;
  private readonly blocks = new Map<string, Placed>();
  private readonly freeSlots: number[];
  /** free runs of ids, ordered: [from, length] */
  private runs: Array<[number, number]>;
  private placeTree: PlaceTree | null = null;
  private treeM = 0;

  constructor(readonly cap: number, slots: number) {
    this.records = new Float32Array(cap * 6); this.layer = new Uint8Array(cap); this.cellOf = new Int32Array(cap);
    this.base = { o: new Float32Array(cap * 3), y: new Float32Array(cap), s: new Float32Array(cap), l: new Float32Array(cap) };
    this.table = new CellTable(slots);
    this.freeSlots = Array.from({ length: slots }, (_, i) => slots - 1 - i);
    this.runs = [[0, cap]];
  }

  has(bx: number, bz: number): boolean { return this.blocks.has(`${bx},${bz}`); }
  get size(): number { return [...this.blocks.values()].reduce((n, b) => n + b.n, 0); }
  list(): ReadonlyArray<Readonly<Placed>> { return [...this.blocks.values()]; }

  /** The far pictures exist: place what is planted, and every block from now on. */
  setPlacer(place: PlaceTree, treeM: number): void {
    this.placeTree = place; this.treeM = treeM;
    for (const b of this.blocks.values()) this.index(b, this.starts(b));
  }

  /** Plant a block (in place of its older self); false when there is no room. `grow`: fade it in. */
  add(b: TreeBlock, grow: boolean): boolean {
    this.remove(b.bx, b.bz);
    const n = b.layer.length, r = this.runs.findIndex((f) => f[1] >= n);
    if (r < 0 || this.freeSlots.length === 0) return false;
    const run = this.runs[r]!, from = run[0], slot = this.freeSlots.pop()!;
    run[0] += n; run[1] -= n;
    if (run[1] === 0) this.runs.splice(r, 1);
    const p: Placed = { slot, from, n, bx: b.bx, bz: b.bz, grown: grow ? 0 : 1 };
    this.blocks.set(`${b.bx},${b.bz}`, p);
    this.records.set(b.records, from * 6); this.layer.set(b.layer, from);
    this.table.share[slot] = p.grown;
    this.index(p, b.starts);
    this.version++;
    this.onTrees(b.records, 1);
    return true;
  }

  remove(bx: number, bz: number): void {
    const b = this.blocks.get(`${bx},${bz}`);
    if (!b) return;
    this.onDrop(b.from, b.from + b.n);
    this.onTrees(this.records.subarray(b.from * 6, (b.from + b.n) * 6), -1);
    this.blocks.delete(`${bx},${bz}`);
    this.table.clear(b.slot, bx, bz);
    this.freeSlots.push(b.slot);
    if (b.n > 0) this.free(b.from, b.n);
    this.version++;
  }

  /** Let new woods grow in. */
  grow(dt: number): void {
    for (const b of this.blocks.values()) {
      if (b.grown >= 1) continue;
      this.table.share[b.slot] = b.grown = Math.min(1, b.grown + dt / GROW_S);
      this.shown++;
    }
  }

  /** Ids of the trees within `r` metres of (x, z), appended to `out`. */
  near(x: number, z: number, r: number, out: number[]): void {
    const R = this.records;
    this.forCells(x - r, z - r, x + r, z + r, (c) => {
      for (let id = this.table.start[c]!, e = id + this.table.count[c]!; id < e; id++)
        if ((R[id * 6]! - x) ** 2 + (R[id * 6 + 2]! - z) ** 2 <= r * r) out.push(id);
    });
  }

  forCells(x0: number, z0: number, x1: number, z1: number, each: (cell: number) => void): void {
    // jitter may put a tree a few metres outside its cell's square
    const lo = (v: number): number => Math.floor((v - 3) / CELL_M), hi = (v: number): number => Math.floor((v + 3) / CELL_M);
    for (let ix = lo(x0); ix <= hi(x1); ix++) for (let iz = lo(z0); iz <= hi(z1); iz++) {
      const c = this.table.at(ix, iz);
      if (c >= 0) each(c);
    }
  }

  private index(p: Placed, starts: Uint32Array): void {
    this.table.set(p.slot, p.bx, p.bz, starts, p.from, (id) => this.records[id * 6 + 1]!, this.treeM);
    for (let l = 0; l < SIDE * SIDE; l++) this.cellOf.fill(p.slot * SIDE * SIDE + l, p.from + starts[l]!, p.from + starts[l + 1]!);
    if (this.placeTree) for (let id = p.from; id < p.from + p.n; id++) this.placeTree(id, this.records, this.layer[id]!, this.base);
  }

  private starts(p: Placed): Uint32Array {
    const c = p.slot * SIDE * SIDE, out = new Uint32Array(SIDE * SIDE + 1);
    for (let l = 0; l < SIDE * SIDE; l++) out[l] = this.table.start[c + l]! - p.from;
    out[SIDE * SIDE] = p.n;
    return out;
  }

  private free(from: number, n: number): void {
    const i = this.runs.findIndex((r) => r[0] > from), at = i < 0 ? this.runs.length : i;
    this.runs.splice(at, 0, [from, n]);
    for (let k = Math.min(at + 1, this.runs.length - 1); k > 0 && k >= at; k--) {
      const a = this.runs[k - 1]!, b = this.runs[k]!;
      if (a[0] + a[1] === b[0]) { a[1] += b[1]; this.runs.splice(k, 1); }
    }
  }
}
/** Blocks a field needs slots for: everything within reach plus those not yet let go. */
export const slotsFor = (reachM: number): number => Math.ceil((2 * reachM) / BLOCK_M + 2) ** 2;

/** A field that is planted once, from plain records (stride 6) and their layers. */
export function fieldOfRecords(records: Float32Array, layer: Uint8Array): ForestField {
  const by = new Map<string, number[]>();
  for (let i = 0; i < layer.length; i++) {
    const k = `${Math.floor(records[i * 6]! / BLOCK_M)},${Math.floor(records[i * 6 + 2]! / BLOCK_M)}`, l = by.get(k);
    if (l) l.push(i); else by.set(k, [i]);
  }
  const field = new ForestField(Math.max(1, layer.length), Math.max(1, by.size));
  for (const [k, ids] of by) {
    const [bx, bz] = k.split(',').map(Number) as [number, number], r = new Float32Array(ids.length * 6);
    ids.forEach((i, d) => r.set(records.subarray(i * 6, i * 6 + 6), d * 6));
    field.add(sortBlock(r, Uint8Array.from(ids, (i) => layer[i]!), bx, bz), false);
  }
  return field;
}
