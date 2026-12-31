/* scGrid.ts - the uniform grid the space-colonization loop needs (OAK2 SC1).
 *
 * Why it exists: the SC step asks, for every attractor, "which node is nearest within di".
 * With 4.2k attractors and ~8k nodes a naive scan is 3.4e7 distance tests PER STEP - the
 * generator would take seconds. A grid with cell = di turns that into ~10-30 candidates.
 *
 * Pure and worker-safe: plain arrays, no three.js, no DOM, no Date/Math.random.
 *
 * Invariants: `query` returns the indices passed to `insert`, in insertion order, and may
 * return indices from a neighbouring cell (the caller filters by distance). Cell keys are
 * hashed, so two far-apart cells can share a bucket - that only ever costs extra candidates,
 * never misses one, because the miss case would need the SAME hash AND a different cell, and
 * the caller's radius filter cannot be fooled by a hash collision.
 *
 * How to change safely: cellM must be >= the query radius, or the 3x3x3 neighbourhood stops
 * covering the query sphere and nearest lookups silently start missing nodes. */

/** A 3D uniform grid over integer-indexed items (the node indices). */
export class ScGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly inv: number;

  constructor(cellM: number) {
    this.inv = 1 / Math.max(1e-4, cellM);
  }

  private static key(cx: number, cy: number, cz: number): number {
    // Large odd primes: the classic hashed-grid mix. Int32 arithmetic is fine here.
    return (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) | 0;
  }

  /** Empty the grid without throwing the Map away (the SC loop rebuilds it every step). */
  clear(): void {
    this.cells.clear();
  }

  /** Register a node. Call once per node; rebuild the grid when nodes move. */
  insert(index: number, x: number, y: number, z: number): void {
    const k = ScGrid.key(Math.floor(x * this.inv), Math.floor(y * this.inv), Math.floor(z * this.inv));
    const bucket = this.cells.get(k);
    if (bucket) bucket.push(index);
    else this.cells.set(k, [index]);
  }

  /** Push every index in the 3x3x3 neighbourhood of (x, y, z) onto `out` (cleared first). */
  query(x: number, y: number, z: number, out: number[]): void {
    out.length = 0;
    const cx = Math.floor(x * this.inv), cy = Math.floor(y * this.inv), cz = Math.floor(z * this.inv);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = this.cells.get(ScGrid.key(cx + dx, cy + dy, cz + dz));
          if (bucket) for (let i = 0; i < bucket.length; i++) out.push(bucket[i]!);
        }
      }
    }
  }
}
