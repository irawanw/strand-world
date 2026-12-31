/* branchWind.ts - per-BRANCH wind weights for a TreeGen woody plant (user 12-18).
 * Purpose: TreeGen's own wind bends the whole plant by height (weight = y/h), so the
 * oak's trunk swayed and a bush moved as one block. This builds one vec4 per vertex
 * ('bwind') from TreeGen's branch graph so each limb and each twig swings on its own,
 * like our forb stems (config/forbs.ts sway: own phase/rate/direction per stem).
 * Inputs (all from the L0 grow, BEFORE createMeshLOD - the LOD writer copies every
 * attribute per vertex, so L1/L2 inherit it):
 *   wood: position (xyz), lodGrids (rows, sides, kind per path), rigLinks (parent,
 *         t on parent, extra collar rows per path); paths are stored in order and a
 *         parent always precedes its children (checked: TreeGen rig.js layout()).
 *   leaf: vertex count + rigLinks (path id, t) per leaf; the leaf's vertices are
 *         contiguous, count/leaves each (6 per blade on the oak).
 * Output: Uint16 normalized RGBA per vertex:
 *   x = limb arm (m) / BWIND_RANGE_M   - t^2 x length of the depth-1 limb (scaffold)
 *       it hangs off, taken at the attach point for anything finer;
 *   y = limb phase 0..1               - one per limb (its whole sub-tree shares it);
 *   z = twig arm (m) / BWIND_RANGE_M   - t^2 x length summed down the depth>=2 chain;
 *   w = twig phase 0..1               - own per depth-2 branch; a finer twig's phase runs
 *       from its parent's (at its base: no gap at the joint) to its own (at its tip).
 * Second output 'baxis' (Uint8 normalized RGBA, user 12-18 "contract expand not sway"):
 *   xy = the limb's unit axis, zw = the twig's own unit axis, octahedral-encoded
 *   (octEncode below). The material swings a branch ACROSS its axis (wind minus its
 *   along-axis part) - TreeGen rig.js/skin-motion.js bend = cross(axis, wind): a
 *   rotation about the branch base. Pushing every point along the wind instead slid
 *   the into-wind limbs into the crown and the downwind ones out (the crown pulsed).
 * Trunk (depth 0) and roots (pinned paths, rigLinks parent < 0) get all zero: they
 * never move. Open bark strips (kind 4) take their attach point's values (rig.js rule).
 * How to change safely: amplitudes/rates live in the material (config/ptWind.ts);
 * this file only describes the branch geometry. Keep it free of three.js (testable). */

/** Arm lengths are stored /BWIND_RANGE_M in a Uint16 (0.25 mm steps). */
export const BWIND_RANGE_M = 16;

export interface BranchWindIn {
  woodPos: Float32Array;
  grids: ArrayLike<number>;
  links: ArrayLike<number>;
  leafCount: number;
  leafLinks: ArrayLike<number> | null;
  leafVerts: number;
  seed: number;
}

interface PathW {
  depth: number; len: number; aConst: number; phA: number; bBase: number; phB0: number; phB1: number;
  /** octahedral limb axis (u,v) and twig axis (u,v), each in 0..1 */
  ax: [number, number, number, number];
}

/** Unit vector -> octahedral (u, v) in 0..1 (Cigolle et al. 2014, "A Survey of
 *  Efficient Representations for Independent Unit Vectors"); decoded in ptMaterials. */
export function octEncode(x: number, y: number, z: number): [number, number] {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l, v = y / l;
  if (z < 0) { const ou = u; u = (1 - Math.abs(v)) * (ou >= 0 ? 1 : -1); v = (1 - Math.abs(ou)) * (v >= 0 ? 1 : -1); }
  return [u * 0.5 + 0.5, v * 0.5 + 0.5];
}

const frac = (x: number): number => x - Math.floor(x);
const hashPh = (i: number, seed: number): number => frac(Math.sin(i * 12.9898 + seed * 0.0007 + 78.233) * 43758.5453);

export function branchWind(d: BranchWindIn): {
  wood: Uint16Array; leaf: Uint16Array | null; woodAxis: Uint8Array; leafAxis: Uint8Array | null } {
  const { woodPos, grids, links } = d;
  const n = grids.length / 3;
  const P: PathW[] = [];
  const starts: number[] = [];
  let start = 0;
  // value of a path at parameter t (0 base -> 1 tip)
  const at = (p: PathW, t: number): [number, number, number, number] => {
    if (p.depth <= 0) return [0, 0, 0, 0];
    const own = t * t * p.len;
    if (p.depth === 1) return [own, p.phA, 0, p.phB1];
    return [p.aConst, p.phA, p.bBase + own, p.phB0 + (p.phB1 - p.phB0) * t];
  };
  const ringMean = (first: number, sides: number): [number, number, number] => {
    let x = 0, y = 0, z = 0;
    for (let s = 0; s < sides; s++) { const k = (first + s) * 3; x += woodPos[k]!; y += woodPos[k + 1]!; z += woodPos[k + 2]!; }
    return [x / sides, y / sides, z / sides];
  };
  for (let i = 0; i < n; i++) {
    const rows = grids[3 * i]!, sides = grids[3 * i + 1]!, kind = grids[3 * i + 2]!;
    const parent = links[3 * i]!, tAt = links[3 * i + 1]!, extra = links[3 * i + 2]!;
    starts.push(start);
    const a = ringMean(start + extra * (sides + 1), sides);
    const b = ringMean(start + rows * (sides + 1), sides);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    start += (rows + 1) * (sides + 1);
    const ph = hashPh(i, d.seed);
    const own = len > 1e-6 ? octEncode((b[0] - a[0]) / len, (b[1] - a[1]) / len, (b[2] - a[2]) / len) : octEncode(0, 1, 0);
    if (i === 0 || parent < 0) {
      P.push({ depth: 0, len, aConst: 0, phA: 0, bBase: 0, phB0: 0, phB1: 0, ax: [own[0], own[1], own[0], own[1]] });
      continue;
    }
    const par = P[parent]!;
    const v = at(par, tAt);
    if (kind === 4) { // open bark strip: frozen at its attachment ring
      P.push({ depth: par.depth <= 0 ? 0 : 9, len: 0, aConst: v[0], phA: v[1], bBase: v[2], phB0: v[3], phB1: v[3], ax: par.ax });
      continue;
    }
    const depth = par.depth === 0 ? 1 : par.depth === 9 ? 2 : par.depth + 1;
    if (depth === 1) {
      P.push({ depth, len, aConst: 0, phA: ph, bBase: 0, phB0: ph, phB1: ph, ax: [own[0], own[1], own[0], own[1]] });
      continue;
    }
    // depth >= 2: carry the limb's arm at the attach point, start the twig chain there
    const fromTwig = par.depth >= 2;
    P.push({ depth, len, aConst: v[0], phA: v[1], bBase: v[2], phB0: fromTwig ? v[3] : ph, phB1: ph,
      ax: [par.ax[0], par.ax[1], own[0], own[1]] });
  }
  const q = (x: number): number => Math.round(Math.max(0, Math.min(1, x)) * 65535);
  const nv = woodPos.length / 3;
  const wood = new Uint16Array(nv * 4);
  const woodAxis = new Uint8Array(nv * 4);
  const q8 = (x: number): number => Math.round(Math.max(0, Math.min(1, x)) * 255);
  for (let i = 0; i < n; i++) {
    const p = P[i]!;
    if (p.depth === 0) continue;
    const a8 = p.ax.map(q8);
    const rows = grids[3 * i]!, sides = grids[3 * i + 1]!, extra = links[3 * i + 2]!;
    const span = Math.max(1, rows - extra);
    for (let r = 0; r <= rows; r++) {
      const t = p.depth === 9 ? 0 : Math.max(0, Math.min(1, (r - extra) / span));
      const v = p.depth === 9 ? [p.aConst, p.phA, p.bBase, p.phB0] : at(p, t);
      for (let s = 0; s <= sides; s++) {
        const k = (starts[i]! + r * (sides + 1) + s) * 4;
        if (k + 3 >= wood.length) break;
        wood[k] = q(v[0]! / BWIND_RANGE_M); wood[k + 1] = q(v[1]!); wood[k + 2] = q(v[2]! / BWIND_RANGE_M); wood[k + 3] = q(v[3]!);
        woodAxis.set(a8, k);
      }
    }
  }
  let leaf: Uint16Array | null = null;
  let leafAxis: Uint8Array | null = null;
  const ll = d.leafLinks;
  if (ll && d.leafCount > 0 && ll.length >= d.leafCount * 2 && d.leafVerts % d.leafCount === 0) {
    const per = d.leafVerts / d.leafCount;
    leaf = new Uint16Array(d.leafVerts * 4);
    leafAxis = new Uint8Array(d.leafVerts * 4);
    for (let j = 0; j < d.leafCount; j++) {
      const p = P[ll[2 * j]!];
      if (!p || p.depth === 0) continue;
      const v = p.depth === 9 ? [p.aConst, p.phA, p.bBase, p.phB0] : at(p, ll[2 * j + 1]!);
      const x = q(v[0]! / BWIND_RANGE_M), y = q(v[1]!), z = q(v[2]! / BWIND_RANGE_M), w = q(v[3]!);
      const a8 = p.ax.map(q8);
      for (let k = j * per; k < (j + 1) * per; k++) {
        leaf[k * 4] = x; leaf[k * 4 + 1] = y; leaf[k * 4 + 2] = z; leaf[k * 4 + 3] = w;
        leafAxis.set(a8, k * 4);
      }
    }
  }
  return { wood, leaf, woodAxis, leafAxis };
}
