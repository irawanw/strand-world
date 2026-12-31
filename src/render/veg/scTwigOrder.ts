/* scTwigOrder.ts - the fine outer order of the crown (OAK2-SC2i, planner item 3).

   ref10's outer crown is a FINE HAZE: many short orders of twigs, each 10-40 cm, branching again, so
   the eye reads texture and not outline. The space-colonization pass by itself makes long single
   curly twigs - one order, 1-2 m, with the C-curves the trunkUp shot showed. This pass adds the
   missing order where it is read: at a twig END in the OUTER shell of the crown, 2-3 sub-twigs of a
   few steps each, 25-45 deg off the parent's heading, at most `twigBudgetFrac` of the tree's own
   node count spent on it, so the see-through middle (SC1b's shell rule) stays see-through and the
   mesh stays inside the lab's frame budget.

   It runs BEFORE the radii are solved, so the pipe model sees the new leaves and thins the parent for
   them. PURE: no three.js, no DOM, no Math.random, no Date - every choice comes from core/rng.
   How to change safely: `tools/oak_sc_probe.mjs` prints the median twig run and the twig ends per m3
   of the outer 1 m shell, which are the two numbers the gate reads.
*/
import { rand } from '../../core/rng';
import type { OakSC } from '../../config/oakSC';
import { envelopeHalfWidth } from './scEnvelope';
import { childIndex, growNode, shiftSubtree, type Grow } from './scShape';

const D2R = Math.PI / 180;

/** Rotate the unit vector `v` by `rad` about the unit axis `ax` (Rodrigues, in place on `v`). */
function rot(v: number[], ax: number[], rad: number): void {
  const c = Math.cos(rad),
    s = Math.sin(rad);
  const cx = v[0]! * c + (ax[1]! * v[2]! - ax[2]! * v[1]!) * s;
  const cy = v[1]! * c + (ax[2]! * v[0]! - ax[0]! * v[2]!) * s;
  const cz = v[2]! * c + (ax[0]! * v[1]! - ax[1]! * v[0]!) * s;
  const l = Math.hypot(cx, cy, cz) || 1;
  v[0] = cx / l;
  v[1] = cy / l;
  v[2] = cz / l;
}

/** A unit vector across `h`, and one across both: the frame a phyllotaxis turns around. */
function sideFrame(h: number[], out: number[][]): void {
  const up = Math.abs(h[1]!) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = [h[1]! * up[2]! - h[2]! * up[1]!, h[2]! * up[0]! - h[0]! * up[2]!, h[0]! * up[1]! - h[1]! * up[0]!];
  const lu = Math.hypot(u[0]!, u[1]!, u[2]!) || 1;
  u[0] = u[0]! / lu;
  u[1] = u[1]! / lu;
  u[2] = u[2]! / lu;
  out[0] = u;
  out[1] = [h[1]! * u[2]! - h[2]! * u[1]!, h[2]! * u[0]! - h[0]! * u[2]!, h[0]! * u[1]! - h[1]! * u[0]!];
}

/** The last `lenM` of the run that ENDS at `tip`, nearest first, tip excluded - the run a sub-twig
 * spreads itself along instead of all landing on the tip. A node already carrying two children is not
 * a spot: that is the tuft the pass exists to stop. */
function tail(g: Grow, tip: number, lenM: number): number[] {
  const out: number[] = [];
  let cur = tip,
    acc = 0;
  for (let guard = 0; guard++ < 12; ) {
    const p = g.parent[cur]!;
    if (p < 1) break;
    acc += Math.hypot(g.pos[cur * 3]! - g.pos[p * 3]!, g.pos[cur * 3 + 1]! - g.pos[p * 3 + 1]!, g.pos[cur * 3 + 2]! - g.pos[p * 3 + 2]!);
    if (acc > lenM) break;
    if ((g.kids[p] ?? 0) < 2) out.push(p);
    cur = p;
  }
  return out;
}

/** Give the outer crown its fine order: sub-twigs spread ALONG the last metres of each twig, one to a
 * node, at the leaf's 140 deg phyllotaxis - not three bristles on one tip, which is the
 * witch's-broom tuft SC2j item 1 is about. The parent's tip keeps running as its own leader. */
export function subTwigs(g: Grow, o: OakSC, seed: number): void {
  const grown = g.pos.length / 3;
  const budget = Math.round(o.twigBudgetFrac * grown);
  const step = o.stepM * o.twigStepFrac;
  const frame: number[][] = [[0, 0, 0], [0, 0, 0]];
  let added = 0;
  for (let i = 0; i < grown && added < budget; i++) {
    // Any node in the shell with room, not only a tip: SC2j item 1 capped a twig at two children,
    // so waiting for bare tips starved the haze (ends/m3 fell from 12.9 to 5.3).
    if (g.kids[i]! > 1 || g.level[i]! < 2) continue;
    const x = g.pos[i * 3]!,
      y = g.pos[i * 3 + 1]!,
      z = g.pos[i * 3 + 2]!;
    const hw = envelopeHalfWidth(y, o);
    if (hw < 0.2 || Math.hypot(x, z) < o.twigShellFrac * hw) continue; // only the outer haze
    const spots = [i, ...tail(g, i, o.twigTailM)];
    for (let k = 0; k < spots.length && added < budget; k++) {
      const n = spots[k]!;
      // The SPOT's own heading, not the tip's: a spot further down the tail can point quite
      // differently, and steering off the tip's heading drew sub-twigs back along the branch (the
      // turn gate read 142 deg at the join).
      const h = [g.hx[n]!, g.hy[n]!, g.hz[n]!];
      sideFrame(h, frame);
      const dir = [h[0]!, h[1]!, h[2]!];
      // the axis is the leaf's phyllotaxis direction; the twig leaves the parent at 25-45 deg from it
      const phi = (k * o.twigPhyllotaxisDeg + rand(seed, n, 5) * 20) * D2R;
      const ax = [frame[0]![0]! * Math.cos(phi) + frame[1]![0]! * Math.sin(phi), frame[0]![1]! * Math.cos(phi) + frame[1]![1]! * Math.sin(phi), frame[0]![2]! * Math.cos(phi) + frame[1]![2]! * Math.sin(phi)];
      rot(dir, ax, (28 + 17 * rand(seed, n, 7)) * D2R);
      // a little OUT and UP, because ref10's haze rides the outside of the crown
      dir[0] = dir[0]! + 0.1 * Math.cos(Math.atan2(z, x));
      dir[2] = dir[2]! + 0.1 * Math.sin(Math.atan2(z, x));
      dir[1] = dir[1]! + 0.06;
      const l = Math.hypot(dir[0]!, dir[1]!, dir[2]!) || 1;
      dir[0] = dir[0]! / l;
      dir[1] = dir[1]! / l;
      dir[2] = dir[2]! / l;
      let cur = n,
        px = g.pos[n * 3]!,
        py = g.pos[n * 3 + 1]!,
        pz = g.pos[n * 3 + 2]!;
      const segs = 2 + (rand(seed, n, 11) < 0.5 ? 1 : 0);
      const bend = (5 + 10 * rand(seed, n, 13)) * D2R; // 5-15 deg, item 1: a twig is not a ruler
      for (let s = 0; s < segs && added < budget; s++) {
        if (s > 0) rot(dir, [Math.abs(dir[1]!) > 0.9 ? 1 : 0, 0.25, Math.abs(dir[1]!) > 0.9 ? 0 : 1], bend * (rand(seed, n, 17) < 0.5 ? -1 : 1));
        px += dir[0]! * step;
        py += dir[1]! * step;
        pz += dir[2]! * step;
        // Stay in the crown, past its wall by the ragged-edge band only: the haze must FOLLOW the
        // dome, or the silhouette's widest row walks up the tree and the dome is a ball again.
        if (Math.hypot(px, pz) > envelopeHalfWidth(py, o) * 1.05 + o.edgeOutM) break;
        cur = growNode(g, px, py, pz, dir, cur, g.level[n]!, false);
        added++;
      }
    }
  }
}

/** SC2j item 1, the other half: the colonizer itself leaves witch's brooms - a node that keeps being
 * pulled grows a child every step, and 20-40 twigs out of one point is a tuft, not a branch. The
 * extras move UP the parent's run, one per node, which is where an oak actually puts them. Nothing is
 * deleted (indices stay valid) and nothing moves, so the silhouette is untouched; the radii, solved
 * after this, then see a spread canopy instead of a hub. */
export function spreadHubs(g: Grow, o: OakSC): void {
  const kids = childIndex(g);
  for (const [p, list] of kids) {
    // Level 2 and up only: a hub on the trunk or a main limb is the scaffold, and that is exactly
    // where a branch SHOULD leave - this pass is about tufts of twigs.
    if (list.length <= 2 || p < 1 || g.level[p]! < 2) continue;
    let host = g.parent[p]!;
    for (let k = 2; k < list.length; k++) {
      const c = list[k]!;
      let guard = 0;
      while (host >= 1 && guard++ < 10 && (kids.get(host)?.length ?? 0) >= 2) host = g.parent[host]!;
      if (host < 1 || (kids.get(host)?.length ?? 0) >= 2) break; // nowhere left along this run
      // The twig and everything hanging off it MOVE to the new host as one rigid piece: leaving them
      // in place would draw a segment straight back across the crown, and moving only the top node
      // would kink the run below it (the turn gate read 151 deg at the join).
      const hx0 = g.pos[host * 3]!, hy0 = g.pos[host * 3 + 1]!, hz0 = g.pos[host * 3 + 2]!;
      let vx = g.pos[c * 3]! - hx0, vy = g.pos[c * 3 + 1]! - hy0, vz = g.pos[c * 3 + 2]! - hz0;
      const vl = Math.hypot(vx, vy, vz) || 1;
      vx /= vl;
      vy /= vl;
      vz /= vl;
      // Forward-biased: a twig moved to a host behind its old place would leave pointing back along
      // the branch (the turn gate read 151 deg). Push the direction until it is at least 60 deg off
      // the host's own heading, which is the widest angle an oak twig leaves a branch at.
      const dot = vx * g.hx[host]! + vy * g.hy[host]! + vz * g.hz[host]!;
      if (dot < 0.5) {
        const k = 0.5 - dot;
        vx += k * g.hx[host]!;
        vy += k * g.hy[host]!;
        vz += k * g.hz[host]!;
      }
      const wl = Math.hypot(vx, vy, vz) || 1;
      // Only take the move if the twig leaves the host going FORWARD along it: the host's own
      // incoming run, not just its stored heading, because a host may itself have been moved earlier
      // in this pass. A backwards join is a hair-pin the turn gate reads at 178 deg.
      const gp = g.parent[host]!;
      if (gp >= 0) {
        let ix = g.pos[host * 3]! - g.pos[gp * 3]!, iy = g.pos[host * 3 + 1]! - g.pos[gp * 3 + 1]!, iz = g.pos[host * 3 + 2]! - g.pos[gp * 3 + 2]!;
        const il = Math.hypot(ix, iy, iz) || 1;
        ix /= il;
        iy /= il;
        iz /= il;
        if ((vx / wl) * ix + (vy / wl) * iy + (vz / wl) * iz < 0.35) continue;
      }
      const nx2 = hx0 + (vx / wl) * o.stepM, ny2 = hy0 + (vy / wl) * o.stepM, nz2 = hz0 + (vz / wl) * o.stepM;
      shiftSubtree(g, kids, c, nx2 - g.pos[c * 3]!, ny2 - g.pos[c * 3 + 1]!, nz2 - g.pos[c * 3 + 2]!, o);
      g.parent[c] = host;
      const hl = kids.get(host);
      if (hl) hl.push(c);
      else kids.set(host, [c]);
      list.splice(k, 1);
      k--;
    }
  }
}
