/* seamCheck.ts - how far apart the two sides of a node edge shade (P2.0b1).
 * Purpose: the acceptance metric for the ring crease. For every pair of nodes
 * in the drawn partition that share an edge, it recomputes - on the CPU, from
 * the RGBA16F buffers actually uploaded - the normal each side's fragment shader
 * yields at the shared points, using the same rule terrain.frag.glsl has: the
 * own channel xy blended toward the parent-step channel zw by the morph ramp
 * evaluated at the surface point, then overridden toward zw (+1) or toward own
 * (-1) by the coarser/finer edge weight over the outer rim. It reports the worst
 * angle over all shared edges (target < 2 deg), plus the same edges with the
 * blend forced off (`rawSeamDeg`) so the number cannot go vacuous if the blend
 * is removed.
 * Inputs: the drawn nodes with their uploaded normal buffers, step, the morph
 * ramp inputs (camera XZ, k * size) and the edge weights the renderer used.
 * Pure: no three.js, no height field - it reads exactly what the GPU has, which
 * is the point (a wiring bug in a per-node uniform must show up here).
 * Invariants: every shared edge is measured exactly once, as the east or the
 * north edge of one of its two nodes. Texture sampling mirrors LINEAR +
 * CLAMP_TO_EDGE, so a sample at a texel centre reads that texel exactly.
 * How to change safely: keep the blend rule here in lockstep with
 * terrain.frag.glsl and the layout in workers/terrainJob.ts. */
import { decodeNormal } from '../../workers/terrainJob';
import { GRID } from './quadtree';

export interface SeamNode {
  /** `level/ix/iz`, the same key the pool and terrainSystem use. */
  key: string;
  level: number;
  /** West / north corner, metres. */
  x0: number;
  z0: number;
  /** Texel spacing, metres (node size / (GRID-1)). */
  step: number;
  /** The uploaded RGBA16 normal buffer, GRID*GRID texels, 4 components. */
  normal: Uint16Array;
  /** Edge weights the renderer used: (u=0, u=1, v=0, v=1). */
  blend: readonly [number, number, number, number];
  /** Morph ramp start, metres: LOD k * node size (quadtree.morphFactor). */
  split: number;
  /** Camera world XZ, metres - the other input of that ramp. */
  camX: number;
  camZ: number;
}

export interface SeamStats {
  /** Worst normal angle across shared edges, degrees (0 if no shared edge). */
  maxSeamDeg: number;
  /** Same edges with the morph/rim blend forced off, degrees. */
  rawSeamDeg: number;
  /** Shared edges measured. */
  edges: number;
  /** The sample that produced maxSeamDeg: the two node keys, their levels and
   * the world position. The levels say which rule failed - `6|6` means two
   * same-level rims disagree, `6|5` that the coarse-facing blend did not fire,
   * `6|4` that the partition jumped two levels and no edge rule can cover it. */
  worst: {
    a: string;
    b: string;
    aLevel: number;
    bLevel: number;
    deg: number;
    x: number;
    z: number;
    /** blend weight actually used at the sample, each side (1 = full zw). */
    aW: number;
    bW: number;
    /** the uEdgeBlend each node was drawn with, so a shot can tell a wrong
     * weight from a wrong shader */
    aBlend: readonly [number, number, number, number];
    bBlend: readonly [number, number, number, number];
  } | null;
}

const LAST = GRID - 1;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The shader's shading weight at lattice coordinates (lx, lz). Exported so a
 * test can pin the P2.0b1 property directly: two nodes sharing a border must
 * compute the SAME weight at the same world point, whatever the ramp says. */
export function blendWeight(n: SeamNode, lx: number, lz: number): number {
  // The morph term is the geometry ramp at the SURFACE POINT, not the per-node
  // factor: the ramp spans a whole split distance, so same-level neighbours sit
  // far apart on it and the per-node value drew a line along every border
  // (P2.0b1). terrain.frag.glsl mirrors this from uMorphCam / uMorphSplit.
  const wx = n.x0 + lx * n.step;
  const wz = n.z0 + lz * n.step;
  const w = clamp01((Math.hypot(wx - n.camX, wz - n.camZ) - n.split) / n.split);
  // Signed rim weight on the OUTERMOST TEXEL only: +1 pulls that texel onto zw
  // (a coarser neighbour is drawn there, and zw IS that neighbour's own
  // channel), -1 pins it to own (a same-level or finer neighbour reads own and
  // agrees texel for texel). Summed then clamped, so a CORNER texel - which
  // lies on two edges and can only serve one of them - cancels to 0 and shades
  // with the morph ramp: one texel per junction, the least-bad choice (forcing
  // either sign to win moved the disagreement onto the other kind of corner and
  // measured 26 deg along whole fine/coarse edges). terrain.frag.glsl mirrors
  // this rule exactly; seamStats below skips corner samples for that reason.
  const atLo = (d: number): number => (d < 0.5 ? 1 : 0);
  const atHi = (d: number): number => (LAST - d < 0.5 ? 1 : 0);
  const eb = Math.max(
    -1,
    Math.min(
      1,
      n.blend[0] * atLo(lx) + n.blend[1] * atHi(lx) + n.blend[2] * atLo(lz) + n.blend[3] * atHi(lz)
    )
  );
  return eb > 0 ? w + (1 - w) * eb : w * (1 + eb);
}

/** LINEAR + CLAMP_TO_EDGE read of one channel pair at lattice coordinates. */
function samplePair(n: SeamNode, lx: number, lz: number, off: number): [number, number] {
  const fx = Math.min(Math.max(lx, 0), LAST);
  const fz = Math.min(Math.max(lz, 0), LAST);
  const i0 = Math.floor(fx);
  const j0 = Math.floor(fz);
  const i1 = Math.min(i0 + 1, LAST);
  const j1 = Math.min(j0 + 1, LAST);
  const tx = fx - i0;
  const tz = fz - j0;
  const a = (j0 * GRID + i0) * 4 + off;
  const b = (j0 * GRID + i1) * 4 + off;
  const c = (j1 * GRID + i0) * 4 + off;
  const d = (j1 * GRID + i1) * 4 + off;
  const x0 = decodeNormal(n.normal[a]!) + (decodeNormal(n.normal[b]!) - decodeNormal(n.normal[a]!)) * tx;
  const z0 = decodeNormal(n.normal[a + 1]!) + (decodeNormal(n.normal[b + 1]!) - decodeNormal(n.normal[a + 1]!)) * tx;
  const x1 = decodeNormal(n.normal[c]!) + (decodeNormal(n.normal[d]!) - decodeNormal(n.normal[c]!)) * tx;
  const z1 = decodeNormal(n.normal[c + 1]!) + (decodeNormal(n.normal[d + 1]!) - decodeNormal(n.normal[c + 1]!)) * tx;
  return [x0 + (x1 - x0) * tz, z0 + (z1 - z0) * tz];
}

/** The shader's final normal at lattice coordinates (lx, lz) of node n. */
export function shadedNormal(n: SeamNode, lx: number, lz: number, forceRaw = false): [number, number, number] {
  const w = forceRaw ? 0 : blendWeight(n, lx, lz);
  const own = samplePair(n, lx, lz, 0);
  const coarse = samplePair(n, lx, lz, 2);
  const nx = own[0] + (coarse[0] - own[0]) * w;
  const nz = own[1] + (coarse[1] - own[1]) * w;
  return [nx, Math.sqrt(Math.max(0, 1 - nx * nx - nz * nz)), nz];
}

function angleDeg(a: number[], b: number[]): number {
  const d = Math.max(-1, Math.min(1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!));
  return (Math.acos(d) * 180) / Math.PI;
}

/** The node covering the neighbour cell (level, ix+dx, iz+dz): the same-level
 * node when the partition refined it, else the one-level-coarser node that
 * covers it (neighbours differ by at most one level). Undefined at the world
 * border, where nothing is drawn beside this node. */
function neighbourAt(
  level: number,
  ix: number,
  iz: number,
  dx: number,
  dz: number,
  byKey: ReadonlyMap<string, SeamNode>
): SeamNode | undefined {
  const nx = ix + dx;
  const nz = iz + dz;
  const same = byKey.get(`${level}/${nx}/${nz}`);
  if (same) return same;
  if (level <= 0) return undefined;
  // the parent cell whose SPAN contains the neighbour cell (floor, as in
  // edgeBlend.ts: an odd cell index halves to a cell that is never drawn)
  return byKey.get(`${level - 1}/${Math.floor(nx / 2)}/${Math.floor(nz / 2)}`);
}

/** Worst shading discontinuity across the shared edges of a partition. */
export function seamStats(nodes: readonly SeamNode[]): SeamStats {
  const byKey = new Map<string, SeamNode>();
  for (const n of nodes) byKey.set(n.key, n);
  let maxSeamDeg = 0;
  let rawSeamDeg = 0;
  let edges = 0;
  let worst: SeamStats['worst'] = null;
  // Each shared edge is measured once: as the EAST or the SOUTH edge of one of
  // its two nodes (the other node's west/north edge is the same line).
  for (const a of nodes) {
    const ix = a.x0 / (a.step * LAST);
    const iz = a.z0 / (a.step * LAST);
    for (const [dx, dz, east] of [
      [1, 0, true],
      [0, 1, false]
    ] as const) {
      const b = neighbourAt(a.level, ix, iz, dx, dz, byKey);
      if (!b || b === a) continue;
      edges++;
      // Corner samples (k = 0 and k = LAST) are skipped deliberately: a corner
      // texel belongs to two edges at once, and where one edge blends (+1, a
      // coarse neighbour) and the other does not (-1) the weights cancel and the
      // corner shades with the morph ramp. That is one texel at a four-way
      // junction; what shows on screen is disagreement along an edge interior.
      for (let k = 1; k < LAST; k++) {
        // lattice coordinates of the shared line, in each node's own grid
        const la: [number, number] = east ? [LAST, k] : [k, LAST];
        const lbx = (a.x0 + la[0] * a.step - b.x0) / b.step;
        const lbz = (a.z0 + la[1] * a.step - b.z0) / b.step;
        const deg = angleDeg(shadedNormal(a, la[0], la[1]), shadedNormal(b, lbx, lbz));
        if (deg > maxSeamDeg) {
          maxSeamDeg = deg;
          worst = {
            a: a.key,
            b: b.key,
            aLevel: a.level,
            bLevel: b.level,
            deg,
            x: a.x0 + la[0] * a.step,
            z: a.z0 + la[1] * a.step,
            aW: blendWeight(a, la[0], la[1]),
            bW: blendWeight(b, lbx, lbz),
            aBlend: a.blend,
            bBlend: b.blend
          };
        }
        rawSeamDeg = Math.max(
          rawSeamDeg,
          angleDeg(shadedNormal(a, la[0], la[1], true), shadedNormal(b, lbx, lbz, true))
        );
      }
    }
  }
  return { maxSeamDeg, rawSeamDeg, edges, worst };
}
