/* bend.ts - gravity bending (OAK3 step 2e, Stava et al. 2014): heavy limbs droop toward
 * horizontal as they age. THE ONE STAGE THAT MOVES NODES (types.ts contract): every other
 * stage only appends or deletes; this one rotates, and the header is where that is declared.
 *
 * Model (Stava 2014, gravityBendingStrength + angle-by-weight): each year every joint rotates
 * its subtree toward -Y by an angle proportional to the WEIGHT it carries and the horizontal
 * LEVER ARM from the joint to that weight's centroid, resisted by the joint's stiffness ~ r^3:
 *     dTheta = gravityBendingStrength * W_i * L_i / (r_i / tipRadiusM)^4
 * clamped to MAX_BEND_RAD per year. The exponent is 4 because a cylinder's resistance to
 * bending is its second moment of area I ~ r^4 (Euler beam), not the axial r^2. This is the
 * whole reason the trunk survives: the pipe model grows r with supported load (r ~ W^0.43),
 * so stiffness r^4 ~ W^1.7 outgrows the torque W*L - a thick trunk barely moves while a thin
 * long limb droops. r^3 (axial) was tried and let the trunk run away (H 10 -> 3.6 over 40 yr).
 * W_i is ABSOLUTE (metres of internode): a relative W/W_root would bend a sapling like a
 * veteran. Drooping also shortens the lever, so a limb self-limits near horizontal. Weight = metres of internode in the subtree (unit
 * density). A vertical trunk has L ~ 0 (its subtree centroid sits above the joint) and a huge
 * r^3, so it does not bend; a long heavy low limb has large W*L and a modest r, so it tilts a
 * few degrees a year toward horizontal - ref10's low limbs, and the fix for "big branch too
 * long and straight".
 *
 * Children stay attached BY CONSTRUCTION: the per-joint rotations are COMPOSED top-down.
 * Metamer i carries the affine frame (A_i, b_i) of accumulated ANCESTOR rotations; its own
 * joint rotation R_i is about its bent base c_i = A_p(p0_i), so p0'_i = c_i and
 * p1'_i = R_i(A_p(p1_i) - c_i) + c_i, while the child's frame is A_child = R_i A_p,
 * b_child = R_i b_p + c_i - R_i c_i. A child's p0 then evaluates to the parent's p1 through
 * the SAME affine map - attachment is exact, not a snap-back. dir' is the same rotation of
 * dir (unit, along p0 -> p1). Cost: one reverse pass (W, centroid) + one forward pass, O(n).
 *
 * Invariants: dir stays unit and along p0->p1; child.p0 === parent.p1; lengths are preserved
 * (rotation is rigid); nothing moves when gravityBendingStrength <= 0; same skeleton + radii
 * gives the same result (no RNG here).
 *
 * How to change safely: radii must be computed on the CURRENT skeleton before the call (r is
 * the stiffness). The shadow grid keeps pyramids at pre-bend positions: the yearly tilt is
 * <= MAX_BEND_RAD and the voxel is ~2 internodes, so the shade stays within a cell of the
 * bent wood - do NOT re-add shade per bend (double-counting). */
import type { Metamer, Radii, Skeleton } from './types';

/** Bending knobs; a slice of the species row (src/config/trees/). Stava 2014 names. */
export interface BendRow {
  /** Stava's gravityBendingStrength. 0 disables bending. Calibrated so a big low limb tilts
   * a few degrees per year while the trunk stays straight (OAK3-2e sweep). */
  gravityBendingStrength: number;
  /** OAK3-N5b: optional per-order override (a conifer keeps its leader rigid). */
  gravityBendingByOrder?: readonly number[] | undefined;
  /** pipe-model tip radius: the stiffness normaliser, r^4 is measured in (tip)^4 units. */
  tipRadiusM: number;
  /** 2f: wood LIGNIFIES with age - EI ∝ r^4 · (1 + ageStiffen · age), so a joint bends mainly
   * in its first years and then sets. 0 keeps the 2e behaviour (age-blind). */
  ageStiffen: number;
  /** 2f: the lignified limit - a joint's LIFETIME total tilt, degrees (≈10-15: oaks do not
   * weep). Guards against 0.025 rad/yr compounding over 25 years × a chain of thin joints
   * into a hanging willow strand (the 2e plate defect). */
  maxJointBendDeg: number;
  /** 2f: POSTURE stop - a joint whose SUBTREE CENTROID already sits more than this many
   * degrees below horizontal (measured from the joint) stops bending. Bending rotates the
   * whole subtree, so the posture that matters is the subtree's, not the joint segment's:
   * the 2e strands kept rotating because each ancestor was "fine" while the mass it carried
   * hung below the pivot - compression, not bending, and the willow the gate forbids.
   * 0 disables. */
  maxDroopDeg: number;
  /** 3 (reaction wood / posture control): a leaning STEM (order 0) straightens itself toward
   * vertical by this many degrees per year, applied in this same stage as a counter-rotation
   * about the same joint axis. Without it, bending tilts the trunk while it is young and thin
   * and lignification then SETS the lean - the whole 3x3 OAK3-4 tree leaned 12 deg. Oaks
   * correct ~1-2 deg/yr. 0 disables. */
  postureCorrectDegPerYear: number;
}

/** Hard yearly cap on one joint's tilt, radians (~1.4 deg/yr): stability, not a knob. With
 * r^4 stiffness the cap only bites on the very thinnest twigs; it stops any residual runaway. */
const MAX_BEND_RAD = 0.025;

/** One year of gravity bending, in place, after radii and before next year's perception.
 * `year` ages the wood (current year - mm.year = the joint's age). Returns the largest tilt
 * applied (radians; 0 when disabled, nothing to droop, or every joint has SET). */
export function bendGravity(sk: Skeleton, radii: Radii, row: BendRow, year = 0): number {
  const n = sk.m.length;
  if (!row.gravityBendingByOrder?.some((v) => v > 0) && !(row.gravityBendingStrength > 0) || n < 2) return 0;
  const tip = row.tipRadiusM > 0 ? row.tipRadiusM : 0.012;
  const loads = subtreeLoads(sk);
  const th = jointTilts(sk, radii, row, loads, tip, year);
  let maxTh = 0;
  for (let i = 0; i < n; i++) if (th[i]! > maxTh) maxTh = th[i]!;
  if (maxTh === 0) return 0;
  // forward pass: compose ancestor frames and apply. (A | b) row-major, per metamer.
  const A = new Float64Array(9 * n);
  const b = new Float64Array(3 * n);
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    const par = mm.parent;
    if (par < 0) {
      // The root joint is ANCHORED (the planted whip's p0/p1 are the tree's datum - pinned in
      // grow.test): bending starts at the first internode above the ground.
      A[i * 9] = 1; A[i * 9 + 4] = 1; A[i * 9 + 8] = 1;
      continue;
    }
    const ap = A.subarray(par * 9, par * 9 + 9);
    const bp = b.subarray(par * 3, par * 3 + 3);
    const Ai = A.subarray(i * 9, i * 9 + 9);
    const bi = b.subarray(i * 3, i * 3 + 3);
    // bent base c = A_p(p0): the joint's own rotation pivots exactly here.
    const cx = ap[0]! * mm.p0[0] + ap[1]! * mm.p0[1] + ap[2]! * mm.p0[2] + bp[0]!;
    const cy = ap[3]! * mm.p0[0] + ap[4]! * mm.p0[1] + ap[5]! * mm.p0[2] + bp[1]!;
    const cz = ap[6]! * mm.p0[0] + ap[7]! * mm.p0[1] + ap[8]! * mm.p0[2] + bp[2]!;
    mm.bent = (mm.bent ?? 0) + th[i]!; // the wood SETS by this much, for good
    const Rg = rotTiltDown(th[i]!, loads.gx[i]! / loads.W[i]!, loads.gz[i]! / loads.W[i]!, mm.p0[0], mm.p0[2]);
    // 3: posture control (reaction wood): a leaning BOLE joint (order 0 with a lateral
    // subtree) straightens its OWN segment toward vertical by min(row rate, current lean)
    // about the same joint axis - and the subtree keeps its pose (child frame carries Rg
    // only, translated to the new p1). Rotating the whole crown instead lifted it over its
    // own leader and starved the tree: reaction wood in a real trunk straightens the bole
    // while the canopy stays put. The leader above the last branch never corrects.
    let Rt = Rg;
    if (mm.order === 0 && mm.lat >= 0 && row.postureCorrectDegPerYear > 0) {
      const tilt = Math.atan2(Math.hypot(mm.dir[0], mm.dir[2]), mm.dir[1]);
      // (own-segment tilt; centroid-based lean was tried: the hinge stacks the bole TOWARD
      // the pose-frozen canopy, so the crown never returns and lean measured worse.)
      if (tilt > 1e-6) {
        const P = rotTiltDown(-Math.min((row.postureCorrectDegPerYear * Math.PI) / 180, tilt), loads.gx[i]! / loads.W[i]!, loads.gz[i]! / loads.W[i]!, mm.p0[0], mm.p0[2]);
        const PR = new Float64Array(9);
        mul3(P, Rg, PR);
        Rt = PR;
      }
    }
    writeJoint(mm, ap, bp, Rg, Rt, cx, cy, cz, Ai, bi);
  }
  return maxTh;
}

/** reverse pass (children first, invariant 3): subtree weight W (metres of internode) and
 * the XZ centroid of that weight, as centroid*W sums (one division later, not per add). */
function subtreeLoads(sk: Skeleton): { W: Float64Array; gx: Float64Array; gy: Float64Array; gz: Float64Array; downMax: Float64Array } {
  const n = sk.m.length;
  const W = new Float64Array(n);
  const gx = new Float64Array(n);
  const gy = new Float64Array(n);
  const gz = new Float64Array(n);
  const downMax = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const mm = sk.m[i]!;
    const m = Math.hypot(mm.p1[0] - mm.p0[0], mm.p1[1] - mm.p0[1], mm.p1[2] - mm.p0[2]);
    let w = m;
    let ax = mm.p1[0] * m;
    let ay = mm.p1[1] * m;
    let az = mm.p1[2] * m;
    if (mm.main >= 0) { w += W[mm.main]!; ax += gx[mm.main]!; ay += gy[mm.main]!; az += gz[mm.main]!; }
    if (mm.lat >= 0) { w += W[mm.lat]!; ax += gx[mm.lat]!; ay += gy[mm.lat]!; az += gz[mm.lat]!; }
    W[i] = w;
    gx[i] = ax;
    gy[i] = ay;
    gz[i] = az;
    const d = mm.dir;
    let down = d[1] < 0 ? Math.atan2(-d[1], Math.hypot(d[0], d[2])) : 0;
    if (mm.main >= 0) down = Math.max(down, downMax[mm.main]!);
    if (mm.lat >= 0) down = Math.max(down, downMax[mm.lat]!);
    downMax[i] = down;
  }
  return { W, gx, gy, gz, downMax };
}

/** per-joint tilt for this year: torque (W * HORIZONTAL lever) over beam stiffness
 * (r/tip)^4 · (1 + ageStiffen · age), capped per year AND over the joint's lifetime. The lever
 * is XZ-only ON PURPOSE (2f rule 1): a strand already hanging below its joint has its mass
 * under the pivot, the lever goes to 0, and the torque dies - hanging has no torque left. */
function jointTilts(sk: Skeleton, radii: Radii, row: BendRow, loads: { W: Float64Array; gx: Float64Array; gy: Float64Array; gz: Float64Array; downMax: Float64Array }, tip: number, year: number): Float32Array {
  const strength = (order: number): number => row.gravityBendingByOrder?.[Math.min(order, row.gravityBendingByOrder.length - 1)] ?? row.gravityBendingStrength;
  const n = sk.m.length;
  const th = new Float32Array(n);
  const life = (row.maxJointBendDeg * Math.PI) / 180;
  for (let i = 0; i < n; i++) {
    const mm = sk.m[i]!;
    const w = loads.W[i]!;
    const lever = Math.hypot(loads.gx[i]! / w - mm.p0[0], loads.gz[i]! / w - mm.p0[2]);
    if (lever < 1e-6) continue; // all the weight sits above/below the joint: nothing to droop
    const left = life - (mm.bent ?? 0);
    if (left <= 0) continue; // the joint has SET (lignified limit)
    // POSTURE: bending rotates the WHOLE subtree, so the limit is the deepest down-angle ANY
    // descendant points (a curved chain's centroid sits far shallower than its hanging tip - the
    // centroid check was tried first and 2e's strands still wept past it).
    if (row.maxDroopDeg > 0 && loads.downMax[i]! > (row.maxDroopDeg * Math.PI) / 180) continue;
    const rRel = (radii.r[i] ?? tip) / tip;
    const r2 = rRel * rRel;
    const age = Math.max(0, year - mm.year);
    const t = (strength(mm.order) * w * lever) / (r2 * r2 * (1 + row.ageStiffen * age) + 1e-9);
    th[i] = Math.min(MAX_BEND_RAD, left, Math.max(0, t));
  }
  return th;
}

const ID9 = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

/** out = a * b, both 3x3 row-major. out must not alias a or b. */
function mul3(a: Float64Array, b: Float64Array, out: Float64Array): void {
  const o: number[] = new Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      o[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!;
    }
  }
  for (let k = 0; k < 9; k++) out[k] = o[k]!;
}

/** Rotation by th (right-hand) about the horizontal axis through the origin that tilts the
 * joint->centroid direction DOWNWARD: axis = u x (0,1,0), Rodrigues. th = 0 gives identity. */
/** Rotation about the joint through (jx,jz) around axis u x up, u = joint->centroid.
 * th > 0 tilts the subtree DOWN toward the centroid; th < 0 tilts it UP (posture control). */
function rotTiltDown(th: number, cx: number, cz: number, jx: number, jz: number): Float64Array {
  const R = new Float64Array(9);
  if (th === 0) { R.set(ID9); return R; }
  const ux = cx - jx;
  const uz = cz - jz;
  const ul = Math.hypot(ux, uz) || 1;
  const ax = uz / ul; // u x up = (uz, 0, -ux)
  const az = -ux / ul;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const oc = 1 - c;
  // R = c I + s [a]x + (1-c) a a^T with a = (ax, 0, az).
  R[0] = c + ax * ax * oc; R[1] = -az * s; R[2] = ax * az * oc;
  R[3] = az * s; R[4] = c; R[5] = -ax * s;
  R[6] = ax * az * oc; R[7] = ax * s; R[8] = c + az * az * oc;
  return R;
}

/** Apply this year's rotations at one joint: p0/p1/dir get Rt (gravity + posture), the
 * child frame gets Rg (gravity only) translated onto the straightened p1 - the hinge that
 * keeps the carried wood's world pose (see bendGravity). Attach is exact: A_i w + b_i = p1
 * for w = p1. With Rt = Rg this reduces to the 2e transform b_i = Rg b_p + c - Rg c. */
function writeJoint(mm: Metamer, ap: Float64Array, bp: Float64Array, rotGrav: Float64Array, rotTotal: Float64Array, cx: number, cy: number, cz: number, frameA: Float64Array, bi: Float64Array): void {
    // p0' = c; p1' = rotTotal (A_p(p1) - c) + c; dir' = rotTotal A_p dir.
    mm.p0[0] = cx;
  mm.p0[1] = cy;
  mm.p0[2] = cz;
    const qx = ap[0]! * mm.p1[0] + ap[1]! * mm.p1[1] + ap[2]! * mm.p1[2] + bp[0]! - cx;
    const qy = ap[3]! * mm.p1[0] + ap[4]! * mm.p1[1] + ap[5]! * mm.p1[2] + bp[1]! - cy;
    const qz = ap[6]! * mm.p1[0] + ap[7]! * mm.p1[1] + ap[8]! * mm.p1[2] + bp[2]! - cz;
    const p1x = rotTotal[0]! * qx + rotTotal[1]! * qy + rotTotal[2]! * qz + cx;
    const p1y = rotTotal[3]! * qx + rotTotal[4]! * qy + rotTotal[5]! * qz + cy;
    const p1z = rotTotal[6]! * qx + rotTotal[7]! * qy + rotTotal[8]! * qz + cz;
    mm.p1[0] = p1x;
    mm.p1[1] = p1y;
    mm.p1[2] = p1z;
    const dx = ap[0]! * mm.dir[0] + ap[1]! * mm.dir[1] + ap[2]! * mm.dir[2];
    const dy = ap[3]! * mm.dir[0] + ap[4]! * mm.dir[1] + ap[5]! * mm.dir[2];
    const dz = ap[6]! * mm.dir[0] + ap[7]! * mm.dir[1] + ap[8]! * mm.dir[2];
    const rx = rotTotal[0]! * dx + rotTotal[1]! * dy + rotTotal[2]! * dz;
    const ry = rotTotal[3]! * dx + rotTotal[4]! * dy + rotTotal[5]! * dz;
    const rz = rotTotal[6]! * dx + rotTotal[7]! * dy + rotTotal[8]! * dz;
    const dl = Math.hypot(rx, ry, rz) || 1;
    mm.dir[0] = rx / dl;
    mm.dir[1] = ry / dl;
    mm.dir[2] = rz / dl;
    // child frame: A_i = rotGrav A_p; b_i = rotGrav b_p + p1' - rotGrav u, u = A_p p1 + b_p (pre-bend p1).
    // The subtree gets the GRAVITY rotation only and is translated onto the straightened
    // p1, so attach stays exact (A_i w + b_i = p1' for w = p1) and posture never swings
    // the crown. With no posture (rotTotal = rotGrav) this reduces to b_i = rotGrav b_p + c - rotGrav c.
    mul3(rotGrav, ap, frameA);
    const ux = qx + cx;
    const uy = qy + cy;
    const uz = qz + cz;
    const rbx = rotGrav[0]! * bp[0]! + rotGrav[1]! * bp[1]! + rotGrav[2]! * bp[2]!;
    const rby = rotGrav[3]! * bp[0]! + rotGrav[4]! * bp[1]! + rotGrav[5]! * bp[2]!;
    const rbz = rotGrav[6]! * bp[0]! + rotGrav[7]! * bp[1]! + rotGrav[8]! * bp[2]!;
    const rux = rotGrav[0]! * ux + rotGrav[1]! * uy + rotGrav[2]! * uz;
    const ruy = rotGrav[3]! * ux + rotGrav[4]! * uy + rotGrav[5]! * uz;
    const ruz = rotGrav[6]! * ux + rotGrav[7]! * uy + rotGrav[8]! * uz;
    bi[0] = rbx + p1x - rux;
    bi[1] = rby + p1y - ruy;
    bi[2] = rbz + p1z - ruz;
}
