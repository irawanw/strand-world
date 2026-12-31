/* scBarkAttrs.ts - the per-tree bark ATTRIBUTES the scanned tile cannot carry (OAK2-SC2d).

   The scan is one square metre of someone else's oak: it has no moss on THIS tree, no macro light and
   dark of its own, and no scar where a thin child left a thick parent. All three are rules evaluated at
   the node's WORLD point, so none of them can repeat with the bark tile.

   Inputs: the grown skeleton and the bark row. Outputs: `swell` (a radius multiplier for the parent's
   rings), `dark` (0..1, the ring around the scar) and `fillMacro`, which writes the mesh's aMacro vec4.
   PURE: no three.js, no Date, no Math.random.

   How to change safely: the frequencies live in the row (mossFeatureM) and in scBarkPattern's rules;
   the fragment side that reads aMacro is heroBarkMacro in shaders/lib/heroShade.glsl.
*/
import type { OakBarkSc } from '../../config/oakBark';
import { barkMacroAt, barkMossAt } from './scBarkPattern';
import type { SCResult } from './spaceColonize';

/** SC2d: the per-vertex bark macro vec4 (moss patch, brightness, hue lean, damp). Evaluated at the
 * node's WORLD point, so it belongs to the tree, not to a tile of bark. */
export function fillMacro(aMacro: Float32Array, vnode: Int32Array, dark: Float32Array, res: SCResult, macro: OakBarkSc | undefined, heightM: number): void {
  if (!macro) return;
  for (let i = 0; i < vnode.length; i++) {
    const j = vnode[i]!;
    if (j < 0) continue;
    const px = res.pos[j * 3]!,
      py = res.pos[j * 3 + 1]!,
      pz = res.pos[j * 3 + 2]!;
    const m = barkMossAt(res.radius[j]!, px, py, pz, macro, heightM),
      [bright, hue, damp] = barkMacroAt(px, py, pz, macro, heightM);
    aMacro[i * 4] = m;
    aMacro[i * 4 + 1] = bright * (1 - 0.22 * dark[j]!); // the dark ring around a knot scar
    aMacro[i * 4 + 2] = hue;
    aMacro[i * 4 + 3] = damp;
  }
}

/** SC2d (planner item c): the knot a thin child leaves on its parent. Where a child leaves a parent
 * with under a quarter of its radius the parent swells over about 1.5 child diameters - the scar the
 * user asked for as MACRO relief, so it is geometry, not a picture. Returns the radius multiplier and
 * a 0..1 darkness for the ring around the scar. */
export function barkSwells(res: SCResult): { swell: Float32Array; dark: Float32Array; collar: Float32Array } {
  const n = res.count;
  const swell = new Float32Array(n),
    dark = new Float32Array(n);
  /* SC2h item 4 (planner: "the junction collar is a full SLEEVE ring round the trunk - make it a
   * one-sided bulge on the limb's side only"). A collar is not a thickening, it is the parent's own
   * wood turning INTO the limb, so the parent's rings are pulled toward it: the same gaussian, but
   * accumulated as a direction, then applied as a sideways offset of the ring centre. */
  const collar = new Float32Array(n * 3);
  const kids = new Map<number, number[]>();
  for (let i = 1; i < n; i++) {
    const p = res.parent[i]!;
    const list = kids.get(p);
    if (list) list.push(i);
    else kids.set(p, [i]);
  }
  for (const [p, cs] of kids) {
    const rp = res.radius[p]!;
    if (rp < 0.04) continue; // a twig's fork is not a knot
    for (const c of cs) {
      const rc = res.radius[c]!;
      /* SC2g (ref10: "thick, bulging at limb junctions"): a THIN child leaves a scar, a BIG limb leaves
       * a collar. Both swell the parent - the collar less (1.1x, not 1.2x) and over a wider band, since
       * a 0.45 x trunk limb takes a lot of the stem's circumference into itself. */
      const thin = rc <= 0.25 * rp;
      if (!thin && rc > 0.6 * rp) continue; // a co-leader is neither
      const amp = thin ? 0.22 * (1 - rc / (0.25 * rp)) + 0.06 : 0.12 * (1 - (rc - 0.25 * rp) / (0.35 * rp));
      const sigma = Math.max(0.05, (thin ? 1.5 : 2.5) * 2 * rc);
      const ux = res.pos[c * 3]! - res.pos[p * 3]!, uz = res.pos[c * 3 + 2]! - res.pos[p * 3 + 2]!;
      const ul = Math.hypot(ux, uz) || 1;
      let a = p;
      for (let guard = 0; guard < 400 && a >= 0; guard++) {
        const d = Math.hypot(res.pos[a * 3]! - res.pos[p * 3]!, res.pos[a * 3 + 1]! - res.pos[p * 3 + 1]!, res.pos[a * 3 + 2]! - res.pos[p * 3 + 2]!);
        if (d > 3 * sigma) break;
        const k = amp * Math.exp(-((d / sigma) * (d / sigma)));
        if (k > swell[a]!) swell[a] = k;
        if (k > dark[a]!) dark[a] = Math.min(1, k / 0.28);
        collar[a * 3] = collar[a * 3]! + (k * ux) / ul;
        collar[a * 3 + 2] = collar[a * 3 + 2]! + (k * uz) / ul;
        a = res.parent[a]!;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    const l = Math.hypot(collar[i * 3]!, collar[i * 3 + 2]!);
    if (l < 1e-6) continue;
    const e = swell[i]! * res.radius[i]! * 0.75;
    collar[i * 3] = (collar[i * 3]! / l) * e;
    collar[i * 3 + 2] = (collar[i * 3 + 2]! / l) * e;
  }
  smoothCollar(res, collar, n);
  return { swell, dark, collar };
}

/** SC2k item 2, the half that lives in the attribute: the collar's REACH along the trunk is smoothed
 * over the chain it sits on (two 3-tap passes, parent - node - child) so its bulge rises and falls
 * over several rings instead of arriving in one. Paired with the cos form in scTubes this is the
 * planner's +/-1.5 child diameters; a step in it is the straight-edged board on the trunk. */
function smoothCollar(res: SCResult, collar: Float32Array, n: number): void {
  // SC2k item 2: the collar's reach along the trunk is smoothed over the chain it sits on (two 3-tap
  // passes, node - parent - child), so its bulge rises and falls over several rings instead of
  // arriving in one. Paired with the cos form in scTubes, this is what the planner's +/-1.5 child
  // diameters asked for; a step in it is the straight-edged board on the trunk.
  const only = new Int32Array(n).fill(-1);
  const nk = new Int32Array(n);
  for (let i = 1; i < n; i++) {
    const p = res.parent[i]!;
    nk[p] = nk[p]! + 1;
    only[p] = i;
  }
  for (let pass = 0; pass < 2; pass++)
    for (let i = 1; i < n; i++) {
      const p = res.parent[i]!,
        c = nk[i] === 1 ? only[i]! : -1;
      if (p < 0) continue;
      for (const k of [0, 2]) {
        const lo = collar[p * 3 + k]!,
          here = collar[i * 3 + k]!,
          hi = c >= 0 ? collar[c * 3 + k]! : here;
        collar[i * 3 + k] = (lo + here + hi) / 3;
      }
    }
}
