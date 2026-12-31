/* rootFlare.ts - the OAK1 LAB's root flare: a post-pass on the TRUNK vertices (L5).
 * Purpose: ref11 (and ref1/ref2 at a distance) - an oak trunk does not meet the ground as a
 *   cylinder. Over the lowest ~0.8 m it widens into 4-6 buttress lobes that flatten against
 *   the soil, roughly 1.5-2x the trunk diameter at the very base. A generated ez-tree trunk
 *   is a straight tapered tube, which is the single loudest "planted pole" tell in `full`.
 * Inputs: the hero tree geometry (position + `aPart`, where part 0 is bark) and an
 *   `OakFlare` row (config/oakLab.ts). LAB ONLY: only `src/lab/tree/main.ts` calls this, on
 *   its own loaded copy of the geometry, so the game's hero plant, the grove and the golden
 *   plates keep the shipped trunk.
 * Outputs: the position attribute written in place (radially about the tree axis, so the
 *   trunk stays centred), and the NORMAL attribute fixed for exactly the triangles that
 *   moved - every other normal, including every leaf card's, is left byte-identical, because
 *   a global computeVertexNormals would re-shade the crown and move a look this step is not
 *   about.
 * Math: a buttress is a radial bump whose height profile is `w = (1 - y/h)^exponent` (concave,
 *   so it hugs the ground) times an angular profile with `lobes` maxima. Radius scales by
 *   `1 + (widen - 1) * w * lobe`, which leaves the axis fixed and never moves a vertex down.
 * Invariants: deterministic (no RNG - the lobe phase is a row value), no vertex above
 *   `heightM` is touched, and the sum of `moved` is reported so a run that changed nothing is
 *   visible instead of silent.
 * How to change safely: keep `heightM` below the first branch split of the shape row, or the
 *   flare will widen limbs; keep the lobes an integer >= 3. */
import * as THREE from 'three';
import type { OakFlare } from '../../config/oakLab';

/** Angular profile: 1 on the crest of a buttress, `trough` between two of them. */
export function lobeAt(theta: number, o: OakFlare): number {
  const c = 0.5 + 0.5 * Math.cos(o.lobes * (theta + o.phaseRad));
  return o.trough + (1 - o.trough) * Math.pow(c, o.sharpness);
}

/** Radial scale at one point of the trunk: 1 above the flare, up to `widen` at the base.
 *
 * The profile is `(1 - y/h)^sharpness`: continuous, but it kinks where the last widened ring meets
 * the untouched taper, and against the sky that reads as a STEP in the silhouette (`l9c_bark`).
 * L9d's fix - smootherstep, C1 at both ends - is recorded in docs/arch/OAK1_REPORT.md and was
 * rolled back with the rest of L9d, because the lab state is L9. */
export function flareScale(y: number, theta: number, o: OakFlare): number {
  if (y >= o.heightM) return 1;
  // OAK1-L9d tried smootherstep here to remove the kink at the top ring; L9's profile is the
  // accepted lab state, so this stays as it was. See docs/arch/OAK1_REPORT.md (L9d).
  const t = Math.max(0, y) / o.heightM;
  /* SC2d (planner 08:50, item b): the SC mesh asks for a C1 top. `(1-t)^sharpness` has a non-zero
   * slope where the last widened ring meets the untouched taper, and against the sky that is the
   * hard line + colour step the full plate showed at a third of the height. smootherstep's complement
   * has zero slope at BOTH ends, so the flare blends into the taper. Off by default: the hero tree
   * keeps L9's accepted profile. */
  const w = o.smoothTop ? 1 - t * t * t * (t * (t * 6 - 15) + 10) : Math.pow(1 - t, o.sharpness);
  return 1 + (o.widen - 1) * w * lobeAt(theta, o);
}

/** The bark u over the flare (L9b).
 *
 * The scanned JPEG was cut for a 0.544 m trunk; the flare puts the ground-line radius at 1.086 m,
 * so the SAME u wrap now draws every furrow across double the circumference and the long vertical
 * furrows arrive as short horizontal ticks. Recomputing u from ARC LENGTH - angle x the radius the
 * vertex actually has, over `tileArcM` - puts the tile back to a fixed width in metres at every
 * height, which is what ref4's 3-8 cm plates need.
 *
 * The angle comes from the ORIGINAL u's fractional part, not atan2: uv.x already runs once round
 * the ring, so this stays continuous across the ring's own seam, where atan2 would jump by 2pi and
 * cut a vertical line into the bark. `k` fades the re-lay out over the flare, so above it the
 * vertex keeps the shipped u and there is no seam at the top either. v is never touched. */
function relayBarkU(uv: THREE.BufferAttribute, i: number, y: number, s: number, o: OakFlare): void {
  const u0 = uv.getX(i)!;
  /* SC2d (planner item a): the u was laid out for the ring's own radius r; the flare gives the vertex
   * the radius r*s, and arc length is linear in the radius, so the re-lay is just the SCALE u0*s. The
   * old code rebuilt u from `frac = u0 - floor(u0)`, which JUMPS from ~1 to 0 every time u crosses a
   * tile boundary - so every tile boundary inside the flare band became a column of bark squeezed into
   * a slit: the stair-step chevron hatch on the trunk, and the colour step where the band ends. */
  const t = Math.min(1, Math.max(0, y / o.heightM));
  const k = 1 - t * t * (3 - 2 * t);
  uv.setX(i, u0 * (1 + (s - 1) * k));
}

export interface FlareReport { moved: number; baseRadiusM: number; flaredBaseRadiusM: number }

/** Widen the trunk base in place. `baseY` is the geometry's own y of the ground line (0 for
 * the hero tree, whose base sits at local 0 and is pushed down by the plant's sink). */
export function applyRootFlare(geo: THREE.BufferGeometry, o: OakFlare, baseY = 0, relayU = true): FlareReport {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nrm = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const part = geo.getAttribute('aPart') as THREE.BufferAttribute | undefined;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const moved = new Uint8Array(pos.count);
  let rBase = 0, rFlare = 0, nMoved = 0;
  for (let i = 0; i < pos.count; i++) {
    if (part && Math.round(part.getX(i)) !== 0) continue; // bark only: never a leaf card
    const y = pos.getY(i) - baseY;
    if (y >= o.heightM) continue;
    const x = pos.getX(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > o.maxRadiusM) continue; // outside the trunk (a low limb's far side, a root card)
    const s = flareScale(y, Math.atan2(z, x), o);
    if (s <= 1.0001) continue;
    pos.setXYZ(i, x * s, pos.getY(i), z * s);
    if (relayU && uv && o.tileArcM > 0) relayBarkU(uv, i, y, s, o); // SC2d: metres uv only, never an atlas rect
    moved[i] = 1;
    nMoved++;
    if (y < 0.05) { rBase = Math.max(rBase, r); rFlare = Math.max(rFlare, r * s); }
  }
  pos.needsUpdate = true;
  if (nrm) fixNormals(geo, nrm, moved);
  return { moved: nMoved, baseRadiusM: rBase, flaredBaseRadiusM: rFlare };
}

/** Rebuild the normals of the MOVED vertices only, from the faces that actually changed.
 * A moved vertex belongs to moved faces by construction (a face moves if any vertex does),
 * so accumulating those face normals is exact for the flare and leaves the crown alone. */
function fixNormals(geo: THREE.BufferGeometry, nrm: THREE.BufferAttribute, moved: Uint8Array): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const idx = geo.getIndex();
  const n = pos.count;
  const acc = new Float32Array(n * 3);
  const seen = new Uint8Array(n);
  const tri = idx ? idx.count : n;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), fn = new THREE.Vector3();
  for (let t = 0; t < tri; t += 3) {
    const i0 = idx ? idx.getX(t) : t, i1 = idx ? idx.getX(t + 1) : t + 1, i2 = idx ? idx.getX(t + 2) : t + 2;
    if (!moved[i0] && !moved[i1] && !moved[i2]) continue;
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
    ab.subVectors(b, a); ac.subVectors(c, a); fn.crossVectors(ab, ac);
    for (const i of [i0, i1, i2]) {
      if (!moved[i]) continue;
      acc[i * 3] = (acc[i * 3] ?? 0) + fn.x;
      acc[i * 3 + 1] = (acc[i * 3 + 1] ?? 0) + fn.y;
      acc[i * 3 + 2] = (acc[i * 3 + 2] ?? 0) + fn.z;
      seen[i] = 1;
    }
  }
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    if (!seen[i]) continue;
    v.set(acc[i * 3] ?? 0, acc[i * 3 + 1] ?? 0, acc[i * 3 + 2] ?? 0);
    if (v.lengthSq() < 1e-12) continue;
    v.normalize();
    nrm.setXYZ(i, v.x, v.y, v.z);
  }
  nrm.needsUpdate = true;
}
