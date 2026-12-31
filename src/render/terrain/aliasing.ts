/* aliasing.ts - geometric aliasing of the CDLOD lattice (P2.0b2b ridge aliasing).
 * Purpose: the sawtooth saw on the ridges is NOT a shading seam - a
 * 65x65 node draws the field by BILINEAR interpolation between lattice points
 * spaced `step = size/64` metres apart, so a steep flank is drawn as a staircase
 * whose teeth are one cell tall. The measure of a staircase is the jump between
 * neighbouring cell slopes: the DISCRETE SECOND DIFFERENCE of the lattice along
 * a scanline, |h[i+1] - 2h[i] + h[i-1]| metres. It is intrinsic to what is
 * actually drawn (no reference to the continuous field), it is zero on a plane
 * and on a constant slope, and it is the crest-to-tooth height the eye reads on
 * a silhouette.
 * Why the GATE is in pixels and not in fractions of a cell: the second
 * difference of a perfectly smooth surface is curvature * step^2, so one and the
 * same field reads 0.26 x step at a 4 m lattice and 0.96 x step at a 64 m one
 * (measured over every pose,). The coarse number is legitimate LOD on
 * a mountain whose crest radii are ~90 m, not a sawtooth. What the eye sees is
 * the tooth ANGLE: half the second difference (how far the drawn straight edge
 * sits off the surface) over the distance to that cell, times the focal length.
 * That distance is the FULL 3D one - the cell's own height out of the lattice
 * against the camera's - not the plan distance. With the plan distance PT2
 * measured 50 px for a 0.8 m tooth that sits 4 m from the camera in XZ and 416 m
 * below it, so every high pose (`side` at y 416, `top` at y 790) failed the gate
 * on a tooth of a few pixels' true screen size.
 * Rows therefore report metres (mean/p95/max, for the trend) and the harness
 * gates maxPx.
 * Inputs: the nodes drawn last frame, each carrying the CPU copy of the height
 *   lattice it uploaded (terrainSystem keeps it for the height probe), the
 *   camera position (x, y, z), and focalPx = drawingBufferHeight / (2 *
 *   tan(fov / 2)). Cells come
 *   from core/rng seeded by (seed, 'aliasing<level>', x, z), so the number is
 *   reproducible per seed and never touches Math.random.
 * Outputs: AliasStats.rows (one per level present, sorted) plus the worst level
 *   by tooth angle, which tools/shots.mjs gates.
 * Invariants: pure, no three.js, no GPU - the same function runs in vitest and
 *   in the page, so report.json and the unit test agree. Only interior cells are
 *   sampled (one cell in from the border), so a neighbour's lattice and the
 *   skirt never enter the measurement.
 * How to change safely: the lattice is GRID x GRID at spacing `size / (GRID - 1)`
 *   (quadtree.GRID), the spacing terrainSystem uploads; the field's band-limit
 *   lives in config/terrain.ts (HEIGHT_V1 octave weights, ridgeCrease). Change
 *   either and re-run tools/alias_report.mjs plus aliasing.test.ts, then re-read
 *   the gate in tools/shots.mjs. */
import { rngStream } from '../../core/rng';
import { GRID } from './quadtree';
import { blend3, planarDistanceM } from '../../world/height/cuts';

/** One drawn node with the height lattice it uploaded (null: not streamed yet). */
export interface AliasNode {
  level: number;
  /** West/north corner of the node's XZ square, metres. */
  x: number;
  z: number;
  size: number;
  /** Row-major GRID x GRID RGBA32F lattice as uploaded: [h_full, h_mid, h_low,
   * unused] at the node's own vertex step, metres above sea level. */
  heights: Float32Array | null;
  /** The camera the node was drawn with, world XZ metres: the cut blend input. */
  camX: number;
  camZ: number;
}

/** Scratch for the drawn lattice (one node at a time; the metric runs per shot,
 * not per frame, but it must still not allocate). */
const DRAWN = new Float32Array(GRID * GRID);

export interface AliasRow {
  level: number;
  /** Lattice vertex spacing at that level, metres. */
  stepM: number;
  cells: number;
  /** Mean / 95th / worst staircase tooth height at that level, metres. */
  meanZigzagM: number;
  p95ZigzagM: number;
  maxZigzagM: number;
  /** maxZigzagM / stepM. Informational: it grows with step^2 on smooth ground
   * (see the header), so it is not the gate. */
  perCell: number;
  /** Worst tooth angle across this level's sampled cells, pixels on the camera
   * the stats were computed for. This is the gated number. */
  maxPx: number;
}

export interface AliasStats {
  rows: AliasRow[];
  /** Worst tooth angle and the level that produced it: the harness gate reads
   * these two. */
  worstPx: number;
  worstLevel: number;
  /** Worst per-cell fraction, kept for the trend in report.json only. */
  worstPerCell: number;
}

/** Staircase tooth at lattice cell (i, j): the larger of the second differences
 * along the two axes, metres. Zero on a plane or a constant slope.
 * `stride` is the texel pitch: 1 for a plain lattice (what nodeAliasing hands in
 * after the cut blend, and what the unit tests hand in), 4 for the raw RGBA32F
 * upload, 2 for the old RG32F one. */
export function cellZigzag(
  heights: Float32Array,
  i: number,
  j: number,
  stride = 1
): number {
  const k = (j * GRID + i) * stride;
  const c = heights[k]!;
  const dx = Math.abs(heights[k + stride]! - 2 * c + heights[k - stride]!);
  const dz = Math.abs(heights[k + GRID * stride]! - 2 * c + heights[k - GRID * stride]!);
  return Math.max(dx, dz);
}

/** Alias of one node: `cells` rng-seeded interior lattice cells, in metres and
 * in screen pixels as seen from (camX, camY, camZ) with focal `focalPx`. */
export function nodeAliasing(
  seed: number,
  node: AliasNode,
  cells: number,
  camX: number,
  camY: number,
  camZ: number,
  focalPx: number
): { sum: number; max: number; vals: number[]; px: number[] } {
  const vals: number[] = [];
  const px: number[] = [];
  const heights = node.heights;
  if (!heights) return { sum: 0, max: 0, vals, px };
  const step = node.size / (GRID - 1);
  // The DRAWN surface first: each texel's three cut channels cross-faded by that
  // vertex's planar distance to the camera, exactly as terrain.vert.glsl does it.
  // The staircase that matters is the one the lattice is actually asked to draw,
  // so the metric measures this and not channel r (which a far node never shows).
  for (let j = 0; j < GRID; j++) {
    const wz = node.z + j * step;
    for (let i = 0; i < GRID; i++) {
      const k = (j * GRID + i) * 4;
      const d = planarDistanceM(node.camX, node.camZ, node.x + i * step, wz);
      DRAWN[j * GRID + i] = blend3(heights[k]!, heights[k + 1]!, heights[k + 2]!, d);
    }
  }
  const next = rngStream(seed, `aliasing${node.level}`, node.x, node.z);
  let sum = 0;
  let max = 0;
  // one cell in from the border: the border row belongs to the neighbour
  for (let k = 0; k < cells; k++) {
    const i = 1 + Math.floor(next() * (GRID - 3));
    const j = 1 + Math.floor(next() * (GRID - 3));
    const v = cellZigzag(DRAWN, i, j, 1);
    vals.push(v);
    // The cell's own height, so the projection distance is the real 3D one: a
    // pose flying 400 m above the ground must not see a 4 m plan distance.
    // A cell at the camera's own position cannot be closer than one cell, hence
    // the step floor: it keeps a node the camera stands on finite.
    const hCell = DRAWN[j * GRID + i]!;
    const d = Math.max(
      step,
      Math.hypot(node.x + i * step - camX, hCell - camY, node.z + j * step - camZ)
    );
    px.push(((v / 2) * focalPx) / d);
    sum += v;
    if (v > max) max = v;
  }
  return { sum, max, vals, px };
}

/** Per-level staircase of the drawn partition, restricted to nodes near the
 * camera (what the frame shows). `cellsPerNode` bounds the cost. */
export function aliasingStats(
  seed: number,
  nodes: readonly AliasNode[],
  camX: number,
  camY: number,
  camZ: number,
  radiusM: number,
  cellsPerNode: number,
  focalPx: number
): AliasStats {
  const byLevel = new Map<
    number,
    { step: number; n: number; sum: number; max: number; maxPx: number; vals: number[] }
  >();
  for (const node of nodes) {
    if (!node.heights) continue;
    const dx = node.x + node.size / 2 - camX;
    const dz = node.z + node.size / 2 - camZ;
    if (Math.hypot(dx, dz) > radiusM) continue;
    const a = nodeAliasing(seed, node, cellsPerNode, camX, camY, camZ, focalPx);
    if (!a.vals.length) continue;
    const step = node.size / (GRID - 1);
    const g = byLevel.get(node.level) ?? {
      step,
      n: 0,
      sum: 0,
      max: 0,
      maxPx: 0,
      vals: []
    };
    g.n += a.vals.length;
    g.sum += a.sum;
    g.max = Math.max(g.max, a.max);
    g.maxPx = Math.max(g.maxPx, ...a.px);
    g.vals.push(...a.vals);
    byLevel.set(node.level, g);
  }
  const rows: AliasRow[] = [];
  let worstPx = 0;
  let worstLevel = -1;
  let worstPerCell = 0;
  for (const [level, g] of [...byLevel.entries()].sort((p, q) => p[0] - q[0])) {
    g.vals.sort((p, q) => p - q);
    const p95 = g.vals[Math.min(g.vals.length - 1, Math.floor(g.vals.length * 0.95))]!;
    const perCell = g.max / g.step;
    if (perCell > worstPerCell) worstPerCell = perCell;
    if (g.maxPx > worstPx) {
      worstPx = g.maxPx;
      worstLevel = level;
    }
    rows.push({
      level,
      stepM: +g.step.toFixed(3),
      cells: g.n,
      meanZigzagM: +(g.sum / g.n).toFixed(3),
      p95ZigzagM: +p95.toFixed(3),
      maxZigzagM: +g.max.toFixed(3),
      perCell: +perCell.toFixed(3),
      maxPx: +g.maxPx.toFixed(2)
    });
  }
  return {
    rows,
    worstPx: +worstPx.toFixed(2),
    worstLevel,
    worstPerCell: +worstPerCell.toFixed(3)
  };
}
