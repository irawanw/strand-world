/* treeBlocks.ts - the forest cut into squares that come and go with the player.
 * Purpose: one global site lattice (oakSites), generated square by square; each square arrives sorted into
 *   64 m cells so the culler can copy cells straight.
 * Inputs: the site rule + a block index. Outputs: BLOCK_M, blockGrid (the lattice window oakSites wants),
 *   sortBlock (records -> TreeBlock), blocksAround (which blocks a player needs).
 * Invariants: a site belongs to the block its LATTICE point lies in (jitter may carry it a step over the
 *   border), so blocks never share or lose a tree, whatever order they are made in. Inside a cell trees are
 *   in the order of a per-tree hash: any prefix is an even thinning.
 * How to change safely: LATTICE_X0 is where the first map began; moving it moves every tree. */
export const BLOCK_M = 2048, CELL_M = 64;
/** Cells along a block's edge. */
export const SIDE = BLOCK_M / CELL_M;
const LATTICE_X0 = -8000;

export interface TreeBlock {
  readonly bx: number; readonly bz: number;
  /** stride 6: x, y, z, yaw, size, species; cell after cell */
  readonly records: Float32Array;
  /** picture layer of every tree */
  readonly layer: Uint8Array;
  /** first record of each cell (cell = lx * SIDE + lz), one more at the end */
  readonly starts: Uint32Array;
}

export interface SiteGrid {
  readonly extent: readonly [number, number, number, number];
  /** lattice index of the first column and row */
  readonly i0: readonly [number, number];
  /** origin of the coarse score lattice */
  readonly lat0: readonly [number, number];
}

/** The lattice points of a block, `stepM` apart, jittered by up to `jitterM`; scores every `latM`. */
export function blockGrid(bx: number, bz: number, stepM: number, jitterM: number, latM: number): SiteGrid {
  const axis = (b: number): { i0: number; min: number; max: number; lat: number } => {
    const i0 = Math.ceil((b * BLOCK_M - LATTICE_X0) / stepM), i1 = Math.ceil(((b + 1) * BLOCK_M - LATTICE_X0) / stepM);
    const min = LATTICE_X0 + i0 * stepM;
    return { i0, min, max: LATTICE_X0 + (i1 - 1) * stepM + jitterM, lat: LATTICE_X0 + Math.floor((min - jitterM - LATTICE_X0) / latM) * latM };
  };
  const x = axis(bx), z = axis(bz);
  return { extent: [x.min, z.min, x.max, z.max], i0: [x.i0, z.i0], lat0: [x.lat, z.lat] };
}

export function sortBlock(records: Float32Array, layer: Uint8Array, bx: number, bz: number): TreeBlock {
  const n = layer.length, cell = new Uint16Array(n), order = new Uint32Array(n), starts = new Uint32Array(SIDE * SIDE + 1);
  const local = (v: number, b: number): number => Math.min(SIDE - 1, Math.max(0, Math.floor(v / CELL_M) - b * SIDE));
  for (let i = 0; i < n; i++) {
    cell[i] = local(records[i * 6]!, bx) * SIDE + local(records[i * 6 + 2]!, bz);
    starts[cell[i]! + 1]!++;
    order[i] = i;
  }
  for (let c = 0; c < SIDE * SIDE; c++) starts[c + 1]! += starts[c]!;
  order.sort((a, b) => cell[a]! - cell[b]! || records[a * 6 + 3]! - records[b * 6 + 3]!); // yaw is the hash
  const out = new Float32Array(n * 6), lay = new Uint8Array(n);
  order.forEach((s, d) => { out.set(records.subarray(s * 6, s * 6 + 6), d * 6); lay[d] = layer[s]!; });
  return { bx, bz, records: out, layer: lay, starts };
}

/** Metres from a point to a block. */
export function blockDistance(bx: number, bz: number, x: number, z: number): number {
  const d = (v: number, b: number): number => Math.max(b * BLOCK_M - v, 0, v - (b + 1) * BLOCK_M);
  return Math.hypot(d(x, bx), d(z, bz));
}

/** Every block within `reachM` of a point, nearest first. */
export function blocksAround(x: number, z: number, reachM: number): Array<{ bx: number; bz: number; d: number }> {
  const out: Array<{ bx: number; bz: number; d: number }> = [], at = (v: number): number => Math.floor(v / BLOCK_M);
  for (let bx = at(x - reachM); bx <= at(x + reachM); bx++) for (let bz = at(z - reachM); bz <= at(z + reachM); bz++) {
    const d = blockDistance(bx, bz, x, z);
    if (d <= reachM) out.push({ bx, bz, d });
  }
  return out.sort((a, b) => a.d - b.d);
}
