/* edgeBlend.ts - how each drawn node edge must shade (P2.0b1). Purpose:
 * terrain.frag.glsl can shade a node's outermost texels from its zw (parent-
 * step) normal channel or from its own channel, and the choice has to match the
 * node on the other side of that border or a tile line shows.
 *
 * The rule is binary:
 *   +1 on an edge whose neighbour cell is covered by a node ONE LEVEL COARSER
 *      (that coarser node is drawn, this one's neighbour is not): the outermost
 *      texels of this edge shade with zw, which is bit-identical to the coarse
 *      neighbour's own channel there (the 2x-step lattice is world-aligned).
 *   -1 on every other edge - same level, finer, or off-world: this edge keeps
 *      its OWN channel.
 *
 * -1 and not 0 is the whole fix. The morph ramp is per node, so an edge left on
 * it shades with a different weight than the neighbour across the border: at the
 * ring boundary one tile is fully morphed (blends to zw) while its neighbour is
 * not, and the two disagree by the difference between the two lattices' fields -
 * the crease the review saw ("a line for each plane"). Same-level borders
 * already agree texel-for-texel because both rims are CENTRAL differences of the
 * same height field, so pinning them to own costs nothing. Shading therefore
 * never morphs; only the geometry does.
 *
 * Inputs: the hole-free drawn partition from traverse(), as the set of its
 * `level/ix/iz` keys (terrainSystem.nodeKey). Outputs: four weights in uniform
 * order uEdgeBlend = (u=0, u=1, v=0, v=1).
 * Invariants: pure, no three.js; every edge is exactly one of coarse-facing or
 * not, and neighbours differ by at most one level (quadtree invariant, k = 1.6).
 * The root has no coarser neighbour, so all four of its edges are -1.
 * How to change safely: the shader header and seamCheck.ts's blendWeight read
 * the same (u=0, u=1, v=0, v=1) order and the same parent-cell key convention
 * (floor of half the neighbour index); change them together. */
import type { LodNode } from './quadtree';

/** uEdgeBlend order: u=0 (west), u=1 (east), v=0 (north), v=1 (south). */
export type EdgeBlend = readonly [number, number, number, number];

/** +1 coarse-facing, -1 every other edge. */
export function edgeBlendFor(node: LodNode, index: ReadonlySet<string>): EdgeBlend {
  const ix = node.x / node.size;
  const iz = node.z / node.size;
  const edge = (dx: number, dz: number): number => {
    const nx = ix + dx;
    const nz = iz + dz;
    if (index.has(`${node.level}/${nx}/${nz}`)) return -1; // same level
    // The parent cell is the one whose SPAN contains this cell: the FLOOR of
    // half the index (the level-5 cell (2,-1) sits inside the level-4 cell
    // (1,-1), x 1024 / z -1024). Using nx/2 here looked up a half-integer cell
    // that is never in the index, so the +1 silently never fired on borders
    // whose coarse neighbour sat at an odd cell - which is why the ring crease
    // survived the whole rim-blend rewrite.
    // The largest squares are centred on the lattice, so their indices are halves.
    const up = node.level === 1 ? (i: number): number => Math.floor((i + 1) / 2) - 0.5 : (i: number): number => Math.floor(i / 2);
    if (node.level > 0 && index.has(`${node.level - 1}/${up(nx)}/${up(nz)}`)) return 1;
    return -1; // finer neighbour, or nothing drawn there (world border)
  };
  return [edge(-1, 0), edge(1, 0), edge(0, -1), edge(0, 1)];
}
