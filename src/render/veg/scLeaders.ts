/* scLeaders.ts - the TRUNK and the limbs it divides into (OAK2 SC1b, SC2fix2 item C).

ref10/ref11: the trunk does not stop at a point and sprout a broom. It keeps climbing, and the
leaders leave its SIDES over about a metre of height, so the trunk narrows as it gives them off and
the crown divides instead of capping. Between leaders the trunk is extended by its share of the
leader band (`leaderBandFrac` of heightM, so it scales with the tree - SC-P).
PURE: no three.js, no DOM, no Math.random, no Date; every draw comes from core/rng. */
import { hashString, rand } from '../../core/rng';
import type { OakSC } from '../../config/oakSC';
import { TAG, envelopeHalfWidth } from './scEnvelope';
import type { Grow } from './scShape';

/** Continue the trunk upward from its own top node, following the direction of its last two nodes
 * with the same seeded lean the trunk grew with. SC2fix2 item C: the trunk has to KEEP GOING while
 * it hands off leaders, so it tapers as it gives them off instead of ending in a flat cap. */
function extendTrunk(o: OakSC, g: Grow, steps: number, seed: number, from: number): number {
  // SC2fix3: from the TRUNK's top node, not the last node pushed - which was the previous leader's
  // tip, so the "trunk" jumped sideways onto a leader and grew 3 m up its lean. That is the
  // diagonal limb with the elbow the planner saw in sc2j_full.
  let top = from;
  for (let k = 0; k < steps; k++) {
    const p = g.parent[top]!;
    if (p < 0) break;
    let dx = g.pos[top * 3]! - g.pos[p * 3]!, dy = g.pos[top * 3 + 1]! - g.pos[p * 3 + 1]!, dz = g.pos[top * 3 + 2]! - g.pos[p * 3 + 2]!;
    const l = Math.hypot(dx, dy, dz) || 1e-6;
    dx /= l; dy /= l; dz /= l;
    // SC2fix3 item 1: above the split the trunk's continuation stays near-vertical. Its azimuth is
    // its own, but the tilt from vertical is clamped to trunkTopLeanRad, so it cannot become the
    // diagonal trunk the review saw.
    const tilt = Math.acos(Math.max(-1, Math.min(1, dy)));
    if (tilt > o.trunkTopLeanRad) {
      const az = Math.atan2(dz, dx);
      const t = o.trunkTopLeanRad;
      dx = Math.sin(t) * Math.cos(az); dz = Math.sin(t) * Math.sin(az); dy = Math.cos(t);
    }
    const jx = (rand(seed, top, 61) - 0.5) * 2 * o.trunkLeanRad, jz = (rand(seed, top, 62) - 0.5) * 2 * o.trunkLeanRad;
    const nx = g.pos[top * 3]! + (dx + jx) * o.stepM, nz = g.pos[top * 3 + 2]! + (dz + jz) * o.stepM;
    const ny = g.pos[top * 3 + 1]! + dy * o.stepM;
    if (ny >= o.heightM) break;
    const j = g.pos.length / 3;
    g.pos.push(nx, ny, nz); g.parent.push(top); g.level.push(0); g.kids.push(0);
    g.kids[top] = (g.kids[top] ?? 0) + 1;
    g.hx.push(0); g.hy.push(0); g.hz.push(0);
    top = j;
  }
  return top;
}

function seedLeaders(o: OakSC, g: Grow): void {
  const seed = (hashString(`${TAG}.lead`) ^ Math.imul(o.seed, 2246822519)) >>> 0;
  // SC2fix2 item C (ref10/ref11: the limbs leave the trunk's SIDES over about a metre, and the
  // trunk narrows as it gives them off). All leaders used to be born on ONE node - a broom in a
  // cup - so between leaders the trunk is extended by its share of the leader band.
  const band = o.leaderBandFrac * o.heightM;
  const gap = Math.max(1, Math.round(band / o.stepM / Math.max(1, o.leaders - 1)));
  const top0 = g.pos.length / 3 - 1;
  const base = rand(seed, 3, 5) * Math.PI * 2;
  void top0;
  let top = top0;
  for (let i = 0; i < o.leaders; i++) {
    if (i > 0) top = extendTrunk(o, g, gap, seed, top);
    const x = g.pos[top * 3]!, y = g.pos[top * 3 + 1]!, z = g.pos[top * 3 + 2]!;
    const ang = base + (i * Math.PI * 2) / o.leaders + (rand(seed, i, 41) - 0.5) * 0.6;
    const t = o.leaderSpreadRad * (0.7 + 0.6 * rand(seed, i, 42));
    const nx = x + Math.cos(ang) * Math.sin(t) * o.stepM;
    const nz = z + Math.sin(ang) * Math.sin(t) * o.stepM;
    const ny = y + Math.cos(t) * o.stepM;
    if (ny >= o.heightM) continue;
    let px = nx, py = ny, pz = nz, pp = top;
    g.hx.push(Math.sin(t) * Math.cos(ang)); g.hy.push(-0.25); g.hz.push(Math.sin(t) * Math.sin(ang));
    g.kids[top] = (g.kids[top] ?? 0);
    for (let k = 0; k < o.leaderPreGrow; k++) {
      const jx = (rand(seed, i, k, 43) - 0.5) * o.jitterRad;
      const dx = Math.cos(ang + jx) * Math.sin(t), dz = Math.sin(ang + jx) * Math.sin(t);
      const cx = px + dx * o.stepM, cy = py + Math.cos(t) * o.stepM, cz = pz + dz * o.stepM;
      if (cy >= o.heightM || Math.hypot(cx, cz) > envelopeHalfWidth(cy, o) * 0.9) break;
      const j = g.pos.length / 3;
      g.pos.push(cx, cy, cz); g.parent.push(pp); g.level.push(1); g.kids.push(0);
      g.kids[pp] = (g.kids[pp] ?? 0) + 1;
      g.hx.push(Math.sin(t) * Math.cos(ang)); g.hy.push(-0.25); g.hz.push(Math.sin(t) * Math.sin(ang));
      px = cx; py = cy; pz = cz; pp = j;
    }
  }
}

function growTrunk(o: OakSC, g: Grow): void {
  const seed = (hashString(`${TAG}.trunk`) ^ Math.imul(o.seed, 40503)) >>> 0;
  const splitY = o.splitFrac * o.heightM;
  let x = 0, y = 0, z = 0, lean = 0, heading = rand(seed, 1, 7) * Math.PI * 2;
  g.pos.push(0, 0, 0); g.parent.push(-1); g.level.push(0); g.kids.push(0);
  for (let i = 1; y < splitY && i < 4096; i++) {
    lean += (rand(seed, i, 21) - 0.5) * 2 * o.trunkLeanRad;
    heading += (rand(seed, i, 22) - 0.5) * 0.3;
    const d = Math.tan(lean);
    x += Math.cos(heading) * d * o.stepM;
    z += Math.sin(heading) * d * o.stepM;
    y = Math.min(splitY, y + o.stepM * Math.cos(lean));
    g.pos.push(x, y, z); g.parent.push(i - 1); g.level.push(0); g.kids.push(0);
    g.kids[i - 1] = (g.kids[i - 1] ?? 0) + 1;
    g.hx.push(0); g.hy.push(0); g.hz.push(0);
  }
}

/** Grow the trunk to the split, then hand off its leaders over a band of height. */
export function growTrunkAndLeaders(o: OakSC, g: Grow): void {
  growTrunk(o, g);
  seedLeaders(o, g);
}
