/* quadtree.ts - CDLOD quadtree traversal (P1.4a; streaming-aware since P1.6b),
 * pure data, no three.js.
 * Purpose: decide which terrain nodes to draw for a camera position. Every
 * node is rendered as a fixed 65x65 grid, so node size = 64 * vertex step;
 * a node SPLITS into 4 children when the camera is closer than k * size
 * (classic CDLOD), which makes distant terrain automatically coarse low-poly
 * rings without extra rules.
 * Outputs: traverse() returns a partition of the world: every point belongs
 * to exactly one emitted node, in stable (deterministic) order. Each node
 * carries morph in [0,1]: 0 = own vertex grid, 1 = the parent's grid
 * (vertices snapped to even lattice). The morph ramp runs over
 * [k*size, 2*k*size] so pops hide inside the geomorph fade near range edges.
 * Streaming (P1.6b): pass `isStreamed` and the partition only ever contains
 * nodes whose chunk is already on the GPU, so a chunk still in flight can
 * never punch a hole in the ground under the camera. A quadrant refines only
 * when ALL four children are streamed; a blocked quadrant keeps its own level
 * and pushes its children into `next` (the request frontier) for the caller.
 * Invariants: no node smaller than minSizeM; `out` is always a hole-free,
 * overlap-free partition of the whole world; it depends only on
 * (camX, camZ, options, isStreamed) - never on time or Math.random.
 * How to change safely: the vertex lattice math (GRID, snap) is shared with
 * nodeGeometry.ts; change both together or seams/cracks appear. See tests. */

/** Vertices per node edge (grid is GRID x GRID; node size = (GRID-1)*step). */
export const GRID = 65;

export interface LodOptions {
  /** Root node edge in metres. */
  worldSizeM: number;
  /** Lay roots side by side to this distance from the camera; absent = the one root around 0, 0. */
  reachM?: number;
  /** Smallest node edge, metres (finest vertex step = minSizeM/(GRID-1)). */
  minSizeM: number;
  /** CDLOD split constant: split when dist < k * size. Typical 2.5..3.5. */
  k: number;
}

export interface LodNode {
  /** 0 = root; +1 per subdivision. */
  level: number;
  /** West edge, metres. */
  x: number;
  /** North edge, metres. */
  z: number;
  /** Node edge, metres. */
  size: number;
  /** 0 = own grid, 1 = parent grid. */
  morph: number;
  /** Camera XZ distance to node centre, metres (pool priority). */
  dist: number;
}

/** Streaming predicate: is this node's height/normal data on the GPU? */
export type IsStreamed = (level: number, x: number, z: number, size: number) => boolean;

/** Level metres from a point to the nearest spot of a node. */
export const nearestM = (n: { x: number; z: number; size: number }, x: number, z: number): number =>
  Math.hypot(Math.max(n.x - x, 0, x - n.x - n.size), Math.max(n.z - z, 0, z - n.z - n.size));

/** Geomorph ramp: 0 at the split distance, 1 one split-distance further. */
export function morphFactor(dist: number, size: number, k: number): number {
  const split = k * size;
  const t = (dist - split) / split;
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/**
 * Snap a vertex index (0..GRID-1) toward the parent lattice (every other
 * vertex) by factor t. At t=1 odd vertices land exactly on their even
 * neighbour, so the child grid becomes the parent grid.
 */
export function morphCoord(i: number, t: number): number {
  const snap = 2 * Math.round(i / 2);
  return i + t * (snap - i);
}

/** Fill `out` with the LOD partition for a camera position. Allocation-free
 * when out/next are reused (both cleared internally). Without `isStreamed`
 * every node is drawable (the P1.4a behaviour); with it, only streamed nodes
 * are emitted and the children a blocked split wants land in `next`. */
export function traverse(
  camX: number,
  camZ: number,
  opts: LodOptions,
  out: LodNode[] = [],
  next: LodNode[] = [],
  isStreamed?: IsStreamed
): LodNode[] {
  out.length = 0;
  next.length = 0;
  const streamed: IsStreamed = isStreamed ?? (() => true);
  const S = opts.worldSizeM, r = opts.reachM;
  if (r === undefined) { visit(-S / 2, -S / 2, S, 0, camX, camZ, opts, streamed, out, next); return out; }
  const lo = (c: number): number => Math.floor((c - r) / S + 0.5), hi = (c: number): number => Math.floor((c + r) / S + 0.5);
  for (let j = lo(camZ); j <= hi(camZ); j++) for (let i = lo(camX); i <= hi(camX); i++) {
    const x = (i - 0.5) * S, z = (j - 0.5) * S, dx = Math.max(x - camX, 0, camX - x - S), dz = Math.max(z - camZ, 0, camZ - z - S);
    if (dx * dx + dz * dz > r * r) continue;
    // the square under the camera always shows; one beyond it waits for its data
    if (dx + dz > 0 && !streamed(0, x, z, S)) next.push({ level: 0, x, z, size: S, morph: 0, dist: Math.hypot(camX - x - S / 2, camZ - z - S / 2) });
    else visit(x, z, S, 0, camX, camZ, opts, streamed, out, next);
  }
  return out;
}

/** A node is drawable when its data is uploaded; the root has no parent to
 * cover it, so it is always drawable (something must be on screen). */
function ready(level: number, x: number, z: number, size: number, isStreamed: IsStreamed): boolean {
  return level === 0 || isStreamed(level, x, z, size);
}

/** Emits the drawable nodes of this subtree into `out`; returns false when this
 * node itself is not streamed, so the caller's parent must cover the area. */
function visit(
  x: number,
  z: number,
  size: number,
  level: number,
  camX: number,
  camZ: number,
  opts: LodOptions,
  isStreamed: IsStreamed,
  out: LodNode[],
  next: LodNode[]
): boolean {
  const dx = camX - (x + size / 2);
  const dz = camZ - (z + size / 2);
  const dist = Math.hypot(dx, dz);
  if (size > opts.minSizeM && dist < opts.k * size) {
    const h = size / 2;
    const kids: [number, number][] = [
      [x, z],
      [x + h, z],
      [x, z + h],
      [x + h, z + h]
    ];
    // Refine only when every child is ready. Mixing a ready child with an
    // unready one would either double-draw (parent and child over the same
    // ground, z-fighting) or leave a hole; one coarse quadrant is the boring
    // correct answer while a chunk is in flight.
    if (kids.every(([kx, kz]) => isStreamed(level + 1, kx, kz, h))) {
      for (const [kx, kz] of kids)
        visit(kx, kz, h, level + 1, camX, camZ, opts, isStreamed, out, next);
      return true;
    }
    // Blocked: draw this node over its whole area (morph 0, the camera is well
    // inside the split distance) and ask the caller for the children.
    if (!ready(level, x, z, size, isStreamed)) return false;
    for (const [kx, kz] of kids)
      next.push({ level: level + 1, x: kx, z: kz, size: h, morph: 0, dist });
    out.push({ level, x, z, size, morph: morphFactor(dist, size, opts.k), dist });
    return true;
  }
  if (!ready(level, x, z, size, isStreamed)) return false;
  out.push({ level, x, z, size, morph: morphFactor(dist, size, opts.k), dist });
  return true;
}
