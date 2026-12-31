/* heightProbe.ts - CPU replica of the GPU terrain surface at one XZ point
 * (P1.6b). Purpose: prove that the mesh the player SEES is the same surface as
 * the CPU height field H(x,z) they WALK on. The vertex shader samples the node
 * height textures at the MORPHED lattice position (shaders/terrain.vert.glsl),
 * cross-fades the three R2 CUT channels by the LIVE camera distance, and mixes
 * own into parent by the geomorph factor - so the rendered surface is a triangle
 * interpolation of those values at morphed lattice coords, and this file
 * reproduces exactly that, and nothing else (no shading, no skirts).
 * Why it matters: if these two disagree at the eye, the camera is inside or
 * under a mesh (the P1.6 walk_path_4 "wall" shot) or the finest LOD is not
 * resident under the player. The shot harness fails on |rendered - reference|
 * >= 0.2 m, where the reference is HeightV1 at CUT_FULL.
 * The cut blend is cuts.ts `blend3` with the same bands the shader reads from
 * HEIGHT_V1 (uCuts), evaluated at the planar distance from the node's camera:
 * within the near band the weight is exactly 1, so the near surface stays
 * bit-identical to CUT_FULL - which is what makes the walk-path gate meaningful.
 * Data: `heights` / `heightsParent` are the node's RGBA32F texel buffers,
 * row-major, four floats per texel - [h_full, h_mid, h_low, unused] at the own
 * and at the parent vertex step - metres, texel i = lattice point i (the
 * texel-centre mapping in the vertex shader guarantees that identity - change
 * one, change the other).
 * How to change safely: mirror terrain.vert.glsl and nodeGeometry.ts's
 * triangulation (the cell diagonal runs (i+1,j)-(i,j+1)); the unit test pins
 * the replica against HeightV1, so a shader change must be mirrored here. */
import { GRID, morphCoord } from './quadtree';
import { blend3, planarDistanceM } from '../../world/height/cuts';

const N = GRID;
const LAST = N - 1;

export interface ProbeNode {
  /** The node's own-step RGBA32F texel buffer: [h_full, h_mid, h_low, unused]. */
  heights: Float32Array;
  /** The same three cuts on the parent lattice (vertex step x 2), spread over
   * this lattice - what the vertex shader morphs toward. */
  heightsParent: Float32Array;
  /** West/north corner of the node, metres. */
  originX: number;
  originZ: number;
  /** Node edge, metres. */
  size: number;
  /** Geomorph factor the node was drawn with (0 = own grid, 1 = parent's). */
  morph: number;
  /** The camera the node was drawn with, world XZ metres: the cut blend input. */
  camX: number;
  camZ: number;
}

// scratch lattices: the probe runs once per frame, so it must not allocate
const PA = new Float64Array(N);
const PB = new Float64Array(N);
const OWN = new Float32Array(3);
const PAR = new Float32Array(3);

/** Morphed lattice positions p[i] = i + morph*(snap(i)-i) in index units.
 * Non-decreasing; at morph=1 odd indices collapse onto their even neighbour,
 * which is why bracket() skips zero-width cells. */
function morphLattice(morph: number, out: Float64Array): Float64Array {
  for (let i = 0; i < N; i++) out[i] = morphCoord(i, morph);
  return out;
}

/** Bilinear read of the three cut channels at index coord (u,v), clamped at the
 * borders exactly like a CLAMP_TO_EDGE texture. */
function texCuts(h: Float32Array, u: number, v: number, out: Float32Array): void {
  const u0 = Math.min(Math.max(u, 0), LAST);
  const v0 = Math.min(Math.max(v, 0), LAST);
  const i0 = Math.min(Math.floor(u0), LAST - 1);
  const j0 = Math.min(Math.floor(v0), LAST - 1);
  const fu = u0 - i0;
  const fv = v0 - j0;
  const k00 = (j0 * N + i0) * 4;
  for (let c = 0; c < 3; c++) {
    const h00 = h[k00 + c]!;
    const h10 = h[k00 + 4 + c]!;
    const h01 = h[k00 + N * 4 + c]!;
    const h11 = h[k00 + N * 4 + 4 + c]!;
    out[c] = (h00 + fu * (h10 - h00)) * (1 - fv) + (h01 + fu * (h11 - h01)) * fv;
  }
}

/** What the vertex shader puts in `h`: the cut blend of each texture at the
 * world point this lattice coordinate draws, then the geomorph mix. The distance
 * is the planar one from the camera the node was drawn with (cuts.ts). */
function vertexHeight(n: ProbeNode, u: number, v: number): number {
  const wx = n.originX + (u / LAST) * n.size;
  const wz = n.originZ + (v / LAST) * n.size;
  const d = planarDistanceM(n.camX, n.camZ, wx, wz);
  texCuts(n.heights, u, v, OWN);
  const own = blend3(OWN[0]!, OWN[1]!, OWN[2]!, d);
  if (n.morph <= 0) return own;
  texCuts(n.heightsParent, u, v, PAR);
  return own + (blend3(PAR[0]!, PAR[1]!, PAR[2]!, d) - own) * n.morph;
}

/** Bracket index coord `g` between two distinct morphed lattice vertices. */
function bracket(p: Float64Array, g: number): { i: number; f: number } {
  for (let i = 0; i < LAST; i++) {
    const a = p[i]!;
    const b = p[i + 1]!;
    if (b <= a) continue; // collapsed cell (morph > 0)
    if (g <= a) return { i, f: 0 };
    if (g <= b) return { i, f: (g - a) / (b - a) };
  }
  return { i: LAST - 1, f: 1 };
}

/** Height inside one node, from unit lattice coords gx/gz in [0,1]. */
function surfaceAt(n: ProbeNode, gx: number, gz: number): number {
  const px = morphLattice(n.morph, PA);
  const pz = morphLattice(n.morph, PB);
  const cu = bracket(px, gx * LAST);
  const cv = bracket(pz, gz * LAST);
  const i = cu.i;
  const j = cv.i;
  // vertex heights: the shader reads the texel buffers at the MORPHED position,
  // blends the cuts by the live distance and mixes own/parent by uMorph, so each
  // vertex carries the height of the world point it is drawn at
  const h00 = vertexHeight(n, px[i]!, pz[j]!);
  const h10 = vertexHeight(n, px[i + 1]!, pz[j]!);
  const h01 = vertexHeight(n, px[i]!, pz[j + 1]!);
  const h11 = vertexHeight(n, px[i + 1]!, pz[j + 1]!);
  // nodeGeometry triangulates each cell along the (i+1,j)-(i,j+1) diagonal
  return cu.f + cv.f <= 1
    ? h00 + cu.f * (h10 - h00) + cv.f * (h01 - h00)
    : h11 + (1 - cu.f) * (h01 - h11) + (1 - cv.f) * (h10 - h11);
}

/** Rendered surface height (metres) at world (x,z), or null when none of the
 * first `count` entries of `nodes` covers that point. `count` keeps the call
 * allocation-free: the caller keeps one reusable pool. When `outLod` is given it
 * receives [vertex step of the covering node, its morph factor], which is what a
 * caller needs to evaluate the same faded field from the CPU side. */
export function renderedHeight(
  nodes: ProbeNode[],
  count: number,
  x: number,
  z: number,
  outLod?: Float64Array
): number | null {
  for (let k = 0; k < count; k++) {
    const n = nodes[k]!;
    const gx = (x - n.originX) / n.size;
    const gz = (z - n.originZ) / n.size;
    if (gx < 0 || gx > 1 || gz < 0 || gz > 1) continue;
    if (outLod) {
      outLod[0] = n.size / (N - 1);
      outLod[1] = n.morph;
    }
    return surfaceAt(n, gx, gz);
  }
  return null;
}
