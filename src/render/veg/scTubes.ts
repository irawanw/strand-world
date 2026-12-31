/* scTubes.ts - turn a space-colonization skeleton into a bark mesh (OAK2 SC2).
 *
 * Purpose: generalized cylinders along the node chains. One RING per node (not one tube per
 * segment), so a fork shares its parent's ring and the join is smooth with no caps and no welding.
 * Inputs: the SCResult from render/veg/spaceColonize.ts (position, parent, radius per node) plus
 * the mesh row (config/oakSC.ts OAK_SC_TUBES_V1) and the bark colour the material wants.
 * Output: one indexed BufferGeometry carrying exactly what the HERO tree program declares -
 * position, normal, uv, aPart, aHeight, aDepth, aBark, aRank, aLeafC - so the skeleton can be
 * drawn with the hero plant's own material, wind and bark, and baked into its shadow.
 * Invariants:
 * - Bark uv is METRES on both axes (the L9 squash fix): u = angle*r / tileArcM is the real arc
 *   round the limb, v = arc length from the ground / tileM is the real distance up it. Nothing is
 *   normalised by a bounding box, so a 6 m limb and a 20 cm twig get the same furrow width.
 * - Frames are PARALLEL TRANSPORTED down each chain (the parent's frame is rotated by the minimal
 *   rotation into the child's direction, never re-derived from a world up vector). That is what
 *   keeps the bark seam and the furrows running ALONG a sinuous limb instead of spinning around it.
 * - Radial segments follow the radius (24 trunk -> 3 twig). A ring is joined to its parent by
 *   sampling the parent's circle at the CHILD's angles, so any pair of segment counts joins; a
 *   quad whose two parent corners land on the same vertex is zero-area and costs nothing.
 * - The ring normal is the radial direction (a smooth tube), and every quad's winding is checked
 *   against it, so the builder is orientation-independent: a chain that curls back on itself still
 *   faces out, and the mesh needs no DoubleSide.
 * - Pure geometry: no scene, no lights, no Math.random. Same skeleton in, same mesh out.
 * How to change safely: the generator's own tests stay green (`npm run check`); the mesh gate is
 * the lab shots (?sc=mesh at full/field/trunkUp/bark) opened beside ref10/ref11. */
import * as THREE from 'three';
import type { OakBarkSc } from '../../config/oakBark';
import { barkSwells, fillMacro } from './scBarkAttrs';
import { ringVerts, type Ring } from './scRing';
import type { OakFlare } from '../../config/oakLab';
import { flareScale } from './rootFlare';
import type { OakSC, OakSCTubes } from '../../config/oakSC';
import { chainFrames } from './scFrames';
import { emitCaps, planCaps } from './scCaps';
import type { SCResult } from './spaceColonize';

/** What the builder cost and produced - the shot report reads these. */
export interface SCTubeInfo {
  verts: number;
  tris: number;
  ms: number;
  rings: number;
  /** SC2-fix: how many joins were too steep for a ring-to-ring skin and became cones instead. */
  steepJoins: number;
  /** OAK3-5a: how many rings the children left open and the builder capped (the gate is that the
   * emitted mesh then has NO open loop thicker than the tip skip - tools/oak_mesh_holes.mjs). */
  caps: number;
}


/** How many segments a limb of this relative thickness gets. `radiusFracs` ascending, `segments`
 * one entry longer - SC-P: relative, so a 4 m sapling and a 20 m veteran ring alike. */
function ringSegments(rel: number, row: OakSCTubes, rM: number, heightM: number): number {
  const byRow = (() => {
    for (let i = 0; i < row.radiusFracs.length; i++) if (rel < row.radiusFracs[i]!) return row.segments[i]!;
    return row.segments[row.segments.length - 1]!;
  })();
  // SC2d: cap the count so the arc between two vertices never exceeds the row's step, i.e. so a bark
  // quad is about square in metres. A thin limb that the row gives 12 segments now gets the 5 it can
  // actually show, which also drops triangles on the parts of the tree the camera is never close to.
  const stepM = row.arcStepFrac * heightM;
  const capped = Math.max(3, Math.min(byRow, Math.ceil((2 * Math.PI * rM) / stepM)));
  /* OAK3-3 (planner: the faceted junction box on trunk2m): the arc-step cap starves BIG rings -
   * a 0.15 m limb got ceil(0.94 / 0.155) = 7 segments, and the join ring + steep cone across
   * those 7 became a faceted wedge with streaked uv. Wood this thick is a viewer-scale limb, so
   * it never rings below the row floor. */
  return rM > row.bigRM ? Math.max(row.bigRMinSegments, capped) : capped;
}

/** One ring per node that needs one, and the arc length up the chain. A node is skipped only when
 * it is a TIP (no children) at or below `tipSkipFrac` of the trunk radius. */
/** A chain's first node also gets a START RING (SC2b-fix): it copies the parent ring's positions and
 * normals, so the skin stays watertight, but its uv sits in THIS chain's rectangle at v = 0. Without
 * it the first quad strip of a chain interpolates uv from the parent's rectangle to the child's,
 * squeezing every texel between the two rectangles into one ring height - the dark COLLAR the review
 * saw at every junction, atlas and scanned bark alike. */
function planRings(res: SCResult, row: OakSCTubes, o: OakSC, arc: Float32Array, atlasUv?: Float32Array, flare?: OakFlare): { rings: Ring[]; starts: (Ring | undefined)[]; mids: (Ring | undefined)[]; verts: number } {
  const tipSkip = row.tipSkipFrac * o.trunkRadiusM;
  const kids = new Int32Array(res.count);
  for (let i = 1; i < res.count; i++) kids[res.parent[i]!] = (kids[res.parent[i]!] ?? 0) + 1;
  const rings: Ring[] = new Array(res.count);
  const starts: (Ring | undefined)[] = new Array(res.count);
  const mids: (Ring | undefined)[] = new Array(res.count);
  let cursor = 0;
  for (let i = 0; i < res.count; i++) {
    const p = res.parent[i]!;
    if (p >= 0) {
      arc[i] = arc[p]! + Math.hypot(res.pos[i * 3]! - res.pos[p * 3]!, res.pos[i * 3 + 1]! - res.pos[p * 3 + 1]!, res.pos[i * 3 + 2]! - res.pos[p * 3 + 2]!);
    }
    if (kids[i] === 0 && res.radius[i]! <= tipSkip) continue;
    const seg = ringSegments(res.radius[i]! / o.trunkRadiusM, row, res.radius[i]!, o.heightM);
    rings[i] = { base: cursor, seg };
    cursor += seg + 2; // +1 seam vertex (u runs a whole circumference), +1 axis vertex (steep joins)
    // arc 0 in the atlas uv means this node is the head of its chain (see buildSCBarkAtlas)
    if (atlasUv && atlasUv[i * 6 + 4] === 0 && p >= 0 && rings[p]) {
      starts[i] = { base: cursor, seg };
      cursor += seg + 2;
    }
    /* SC2e (planner item 3): the root flare multiplies the trunk's radius by up to `widen` AFTER the
     * mesh is built, so a ring-to-ring quad down there is up to 1.55x wider than tall - exactly the
     * texel stretch the gate measures, and the smear on the left of the bark plate. Where the flare
     * will do that, emit a MID ring halfway up to the parent: the quad's height halves, its width is
     * what it was, and the texel comes back to square. Scan bark only - an atlas rectangle has its own
     * pixel budget and does not want extra rows. */
    if (flare && !atlasUv && p >= 0 && rings[p]) {
      const d = Math.hypot(res.pos[i * 3]! - res.pos[p * 3]!, res.pos[i * 3 + 1]! - res.pos[p * 3 + 1]!, res.pos[i * 3 + 2]! - res.pos[p * 3 + 2]!);
      const s = flareScale(res.pos[i * 3 + 1]!, Math.atan2(res.pos[i * 3 + 2]!, res.pos[i * 3]!), flare);
      if ((2 * Math.PI * res.radius[i]! * s) / seg > 1.2 * d) {
        mids[i] = { base: cursor, seg };
        cursor += seg + 2;
      }
    }
  }
  return { rings, starts, mids, verts: cursor };
}

/** One node's ring, plus its chain's START ring when it heads one. */
function emitNode(pos: Float32Array, nor: Float32Array, uv: Float32Array, vnode: Int32Array, mids: (Ring | undefined)[], i: number, rings: (Ring | undefined)[], starts: (Ring | undefined)[], res: SCResult, row: OakSCTubes, arc: Float32Array, atlasUv: Float32Array | undefined, nrm: Float32Array, bin: Float32Array, tan: Float32Array, rad: Float32Array, collar: Float32Array, flare?: OakFlare): void {
  const ring = rings[i];
  if (!ring) return;
      const r = rad[i]!,
        // SC2k item 2 (planner: "the trunk slab is still there - a straight-edged board"): the
        // one-sided collar no longer MOVES the ring. A shifted ring steps the whole ring sideways
        // between two neighbours, and a step is a straight edge. It is a RADIUS modulation now - the
        // collar projected on each vertex's own radial direction, so it is a cos round the ring and
        // zero on the far side - and the axis stays where the tree grew it.
        cx = res.pos[i * 3]!,
        cy = res.pos[i * 3 + 1]!,
        cz = res.pos[i * 3 + 2]!;
      const cN = collar[i * 3]! * nrm[i * 3]! + collar[i * 3 + 1]! * nrm[i * 3 + 1]! + collar[i * 3 + 2]! * nrm[i * 3 + 2]!,
        cB = collar[i * 3]! * bin[i * 3]! + collar[i * 3 + 1]! * bin[i * 3 + 1]! + collar[i * 3 + 2]! * bin[i * 3 + 2]!;
      const v = arc[i]! / row.tileM;
      // SC2b: with an atlas the uv is a RECTANGLE in it - u is the angle round this chain, v is the
      // arc length up it - so the bark is baked once for this tree and never tiles.
      const at = atlasUv ? i * 6 : -1;
      const arx = at >= 0 ? atlasUv![at]! : 0,
        ary = at >= 0 ? atlasUv![at + 1]! : 0;
      const arw = at >= 0 ? atlasUv![at + 2]! : 0,
        arh = at >= 0 ? atlasUv![at + 3]! : 0;
      const av = at >= 0 && atlasUv![at + 5]! > 0 ? (atlasUv![at + 4]! / atlasUv![at + 5]!) * arh : 0;
      const uvOn = (a: number, cum: number, out: Float32Array): void => {
        if (at < 0) {
          out[0] = cum / row.tileArcM;
          out[1] = v;
          return;
        }
        out[0] = arx + (a / (2 * Math.PI)) * arw;
        out[1] = ary + av;
      };
      /* SC2d (planner item a): the cone apex's uv. In atlas mode it is the middle of the chain's
       * rectangle; in SCAN mode it was (0,0), so every steep-join cone swept the WHOLE texture across
       * one triangle - the stair-step chevron hatch on the trunk's left strip, and the colour step in
       * the full view. The apex is at the tube's centre, where u has no true value: the middle of the
       * ring's own u range and the ring's v is what minimises the stretch. */
      const axis = new Float32Array([at >= 0 ? arx + arw * 0.5 : (Math.PI * r) / row.tileArcM, at >= 0 ? ary + av : v]);
      /* SC2h item 6: below the flare's top the ring is not a circle - the lobes are part of the
       * GEOMETRY now, not a post-hoc scaling of positions whose uv was laid out on a cylinder. That
       * post-hoc scaling is what the 09:28 bisect isolated as the cause of the hard line, the smeared
       * left fifth and the 1.90 uv stretch: one cause, three symptoms, gone here. */
      const fl = flare !== undefined && cy < flare.heightM ? flare : undefined;
      const radAt = fl || cN !== 0 || cB !== 0 ? (a: number): number => (fl ? r * flareScale(cy, a, fl) : r) + cN * Math.cos(a) + cB * Math.sin(a) : undefined;
      ringVerts(pos, nor, uv, vnode, ring, cx, cy, cz, r, i, nrm, bin, tan, uvOn, axis, radAt);
      emitJoinRings(pos, nor, uv, vnode, mids, starts, i, res, row, arc, atlasUv, nrm, bin, tan, rad, collar, flare, cx, cy, cz, r);

}

/** The collar's size along one axis of the ring's frame - the projection that makes the collar a
 * cos round the ring instead of a shift of it (SC2k item 2, see emitNode). */
function cNOf(collar: Float32Array, node: number, axis: Float32Array): number {
  return collar[node * 3]! * axis[node * 3]! + collar[node * 3 + 1]! * axis[node * 3 + 1]! + collar[node * 3 + 2]! * axis[node * 3 + 2]!;
}

/** The two rings that JOIN a node to its parent: SC2e's halfway ring, and SC2b's chain-start ring. Both
 * are drawn in this chain's frame with the parent's radius, so they live apart from the node ring. */
function emitJoinRings(pos: Float32Array, nor: Float32Array, uv: Float32Array, vnode: Int32Array, mids: (Ring | undefined)[], starts: (Ring | undefined)[], i: number, res: SCResult, row: OakSCTubes, arc: Float32Array, atlasUv: Float32Array | undefined, nrm: Float32Array, bin: Float32Array, tan: Float32Array, rad: Float32Array, collar: Float32Array, flare: OakFlare | undefined, cx: number, cy: number, cz: number, r: number): void {
  const at = atlasUv ? i * 6 : -1;
  const arx = at >= 0 ? atlasUv![at]! : 0,
    ary = at >= 0 ? atlasUv![at + 1]! : 0,
    arw = at >= 0 ? atlasUv![at + 2]! : 0;
  const mid = mids[i];
  if (mid && res.parent[i]! >= 0) {
    // SC2e: the ring halfway to the parent, same frame, radius and uv interpolated.
    const p = res.parent[i]!;
    // SC2k item 2: no shifted centres here either; the halfway ring carries the AVERAGE of the two
    // rings' collar terms, so the modulation itself is continuous up the trunk.
    const pxx = res.pos[p * 3]!,
      pyy = res.pos[p * 3 + 1]!,
      pzz = res.pos[p * 3 + 2]!;
    const d = Math.hypot(cx - pxx, cy - pyy, cz - pzz);
    const mr = (r + rad[p]!) * 0.5;
    const vm = (arc[i]! - d * 0.5) / row.tileM;
    // SC2h item 6: the halfway ring is flared on its OWN height, or it is a circle wedged between
    // two lobed rings and the texels between them shear - which is the same bug one layer down.
    const mhy = (cy + pyy) * 0.5;
    const mfl = flare !== undefined && mhy < flare.heightM ? flare : undefined;
    const mN = (cNOf(collar, i, nrm) + cNOf(collar, p, nrm)) * 0.5,
      mB = (cNOf(collar, i, bin) + cNOf(collar, p, bin)) * 0.5;
    const midRad = mfl || mN !== 0 || mB !== 0 ? (a: number): number => (mfl ? mr * flareScale(mhy, a, mfl) : mr) + mN * Math.cos(a) + mB * Math.sin(a) : undefined;
    ringVerts(pos, nor, uv, vnode, mid, (cx + pxx) * 0.5, (cy + pyy) * 0.5, (cz + pzz) * 0.5, mr, i, nrm, bin, tan, (a, cum, out) => { out[0] = cum / row.tileArcM; out[1] = vm; }, new Float32Array([(Math.PI * mr) / row.tileArcM, vm]), midRad);
  }
  const st = starts[i];
  if (st) {
    // SC2b-fix: the parent's circle at the child's angles, THIS chain's uv at v = 0, so the first
    // strip of a chain never reaches into the parent's rectangle (the collar bug).
    const p = res.parent[i]!;
    ringVerts(
      pos,
      nor,
      uv,
      vnode,
      st,
      res.pos[p * 3]! + collar[p * 3]!,
      res.pos[p * 3 + 1]! + collar[p * 3 + 1]!,
      res.pos[p * 3 + 2]! + collar[p * 3 + 2]!,
      rad[p]!,
      p,
      nrm,
      bin,
      tan,
      (a, cum, out) => {
        if (at < 0) { out[0] = cum / row.tileArcM; out[1] = arc[p]! / row.tileM; return; }
        out[0] = arx + (a / (2 * Math.PI)) * arw;
        out[1] = ary;
      },
      new Float32Array([at >= 0 ? arx + arw * 0.5 : (Math.PI * rad[p]!) / row.tileArcM, at >= 0 ? ary : arc[p]! / row.tileM]),
    );
  }
}


/* Skin every ringed node to its parent's ring: a ring-to-ring quad strip normally, a CONE from the
 * parent's axis vertex when the fork is steeper than `steepJoinRad` (sampling the parent circle at
 * 60+ deg collapsed into the fan/comb artefacts the review saw). The winding is ANALYTIC: the frame
 * (t, n, b = t x n) is right-handed everywhere and the ring is walked with increasing angle, so for
 * a tube running parent -> child the outward order is (c0, p1, p0) / (c0, c1, p1). The old per-quad
 * normal test disagreed exactly on the skewed quads - the column of flipped bark on the shaded side.
 *
 * OAK3-5a (user 17:00 "there is hole in main body"):
 * - the band walks BOTH rings by angle (two-pointer), so every rim arc of the parent ring is used
 *   even when the child has fewer segments. The old strip attached the band to CHORDS of the
 *   parent circle and left the segment between chord and arc open - the bole-top hole: a 148 mm
 *   ring whose only skinned child is 14 mm, chords cutting across the whole trunk circle.
 * - rule A.1 (chains.ts `carry`): the thickest surviving child never joins as a steep cone - the
 *   trunk flows into its successor's wood instead of ending in a lid.
 * - every ring the children still do NOT close gets a CAP: a flat fan to the ring's axis vertex
 *   (planCaps/emitCaps live in scCaps.ts, with the two cases that leave a ring open). */
/* SC2d (planner item a): the parent vertex at a child angle of a FULL turn must be the ring's
 * SEAM vertex, not vertex 0. They are the same point in space but not in uv - vertex 0 sits at
 * u = 0, the seam vertex at u = the whole circumference - so wrapping to 0 made the last quad of
 * EVERY ring sweep the texture backward across the whole trunk: one stretched, stair-stepped
 * column of bark per ring, which is the hatch on the trunk's left strip.
 * OAK3-5a: the band is a two-pointer walk over BOTH circles' angles, advancing ONE vertex at a
 * time, so every rim arc of both rings is used by exactly one triangle - the walk ends on both
 * seam vertices (the SC2d rule holds). Equal segment counts alternate and reproduce the old
 * quads exactly; a mismatch no longer leaves chords of the parent circle standing open.
 * Winding: parent advance (c_j, p_i+1, p_i), child advance (c_j, c_j+1, p_i) - the old quads'
 * (c0, p1, p0) / (c0, c1, p1), interleaved. Returns the new cursor into `idx`. */
function walkBand(idx: Uint32Array, w: number, from: Ring, to: Ring): number {
  const sp = (2 * Math.PI) / from.seg,
    sq = (2 * Math.PI) / to.seg;
  let i = 0,
    j = 0;
  while (i < from.seg || j < to.seg) {
    if (j >= to.seg || (i < from.seg && i * sp <= j * sq)) {
      idx[w++] = to.base + j;
      idx[w++] = from.base + i + 1;
      idx[w++] = from.base + i;
      i++;
    } else {
      idx[w++] = to.base + j;
      idx[w++] = to.base + j + 1;
      idx[w++] = from.base + i;
      j++;
    }
  }
  return w;
}

function emitSkin(rings: (Ring | undefined)[], starts: (Ring | undefined)[], mids: (Ring | undefined)[], parent: Int32Array, tan: Float32Array, row: OakSCTubes, n: number, carry?: Uint8Array) {
  const steepAt = (i: number): boolean => {
    if (carry?.[i]) return false; // rule A.1: the chain's continuation is never demoted to a cone
    const p = parent[i]!;
    const dot = tan[i * 3]! * tan[p * 3]! + tan[i * 3 + 1]! * tan[p * 3 + 1]! + tan[i * 3 + 2]! * tan[p * 3 + 2]!;
    return Math.acos(Math.max(-1, Math.min(1, dot))) > row.steepJoinRad;
  };
  const { cap, caps } = planCaps(rings, parent, steepAt, n);
  let tris = 0,
    steep = 0;
  for (let p = 0; p < n; p++) if (cap[p] && rings[p]) tris += rings[p]!.seg; // OAK3-5a caps
  for (let i = 1; i < n; i++) {
    const ci = rings[i],
      pi = starts[i] ?? rings[parent[i]!];
    if (!ci || !pi) continue;
    if (steepAt(i)) {
      tris += ci.seg;
      steep++;
    } else tris += pi.seg + ci.seg + (mids[i] ? 2 * mids[i]!.seg : 0); // two-pointer band (SC2e: a mid ring splits it)
  }
  const idx = new Uint32Array(tris * 3);
  let w = 0;
  for (let i = 1; i < n; i++) {
    const p = parent[i]!,
      ci = rings[i],
      pi = starts[i] ?? rings[p];
    if (!ci || !pi) continue;
    if (steepAt(i)) {
      const apex = pi.base + pi.seg + 1;
      for (let k = 0; k < ci.seg; k++) {
        idx[w++] = apex;
        idx[w++] = ci.base + k + 1;
        idx[w++] = ci.base + k;
      }
      continue;
    }
    // SC2e: with a mid ring the run parent -> child is two strips, each near-square in texels.
    const mid = mids[i];
    if (mid) w = walkBand(idx, w, pi, mid);
    w = walkBand(idx, w, mid ?? pi, ci);
  }
  /* OAK3-5a caps: one flat fan per open ring (scCaps.ts owns the policy and the winding). */
  w = emitCaps(idx, w, rings, cap, n);
  return { idx, w, tris, steep, caps };
}

/** Build the bark mesh. `bark` is the linear bark colour the hero material expects in aBark. */
export function buildSCTubes(res: SCResult, row: OakSCTubes, o: OakSC, bark: THREE.Color, atlasUv?: Float32Array, macro?: OakBarkSc, flare?: OakFlare, swells = true): { geo: THREE.BufferGeometry; info: SCTubeInfo } {
  const t0 = performance.now();
  const n = res.count;
  const arc = new Float32Array(n);
  const { rings, starts, mids, verts } = planRings(res, row, o, arc, atlasUv, flare);
  const tan = new Float32Array(n * 3),
    nrm = new Float32Array(n * 3),
    bin = new Float32Array(n * 3);
  chainFrames(res, tan, nrm, bin);
  /* SC2d: the knot swellings are a radius multiplier on the PARENT's rings, so the scar is geometry
   * the light can catch, not a picture of one (user: "bump etc for macro detail"). */
  // SC2e BISECT (planner 09:28): `swells` off = no knot geometry, everything else identical.
  const { swell, dark, collar } = swells ? barkSwells(res) : { swell: new Float32Array(n), dark: new Float32Array(n), collar: new Float32Array(n * 3) };
  const rad = new Float32Array(n);
  for (let i = 0; i < n; i++) rad[i] = res.radius[i]! * (1 + swell[i]!);

  const pos = new Float32Array(verts * 3),
    nor = new Float32Array(verts * 3),
    uv = new Float32Array(verts * 2),
    vnode = new Int32Array(verts).fill(-1);
  for (let i = 0; i < n; i++) emitNode(pos, nor, uv, vnode, mids, i, rings, starts, res, row, arc, atlasUv, nrm, bin, tan, rad, collar, flare);

  /* SC2-fix: the winding is ANALYTIC now, not a per-quad test. The frame (t, n, b = t x n) is
   * right-handed everywhere and the ring is walked with increasing angle, so for a tube running
   * parent -> child the outward order is (c0, p1, p0) / (c0, c1, p1). The old per-quad test agreed
   * with that except on the skewed quads of a steep join, which is exactly the column of flipped
   * bark the review saw on the shaded side of the trunk. The winding and the steep-fork cones live in emitSkin. */
  const { idx, w, steep, caps } = emitSkin(rings, starts, mids, res.parent, tan, row, n, res.carry);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const aPart = new Float32Array(verts), aHeight = new Float32Array(verts), aDepth = new Float32Array(verts).fill(1);
  const aRank = new Float32Array(verts),
    aLeafC = new Float32Array(verts * 3),
    aBark = new Float32Array(verts * 3);
  /* SC2d (planner item c): one vec4 per vertex - moss patch, macro brightness, hue lean, and the
   * damp/crack boost. Per-tree and per world point, so none of it can repeat with the bark tile. */
  const aMacro = new Float32Array(verts * 4);
  for (let i = 0; i < verts; i++) aHeight[i] = o.heightM; // the hero program's ownH: this variant's height
  fillMacro(aMacro, vnode, dark, res, macro, o.heightM);
  for (let i = 0; i < verts; i++) {
    aBark[i * 3] = bark.r;
    aBark[i * 3 + 1] = bark.g;
    aBark[i * 3 + 2] = bark.b;
  }
  geo.setAttribute('aPart', new THREE.BufferAttribute(aPart, 1)); // 0 = bark, all of it
  geo.setAttribute('aHeight', new THREE.BufferAttribute(aHeight, 1));
  geo.setAttribute('aDepth', new THREE.BufferAttribute(aDepth, 1));
  geo.setAttribute('aRank', new THREE.BufferAttribute(aRank, 1));
  geo.setAttribute('aLeafC', new THREE.BufferAttribute(aLeafC, 3));
  geo.setAttribute('aBark', new THREE.BufferAttribute(aBark, 3));
  geo.setAttribute('aMacro', new THREE.BufferAttribute(aMacro, 4));
  geo.setAttribute('vnode', new THREE.BufferAttribute(vnode, 1)); // OAK3-4 (TREE_ARCH §5): the vertex->node map the ring-step and stub gates measure; the hero program ignores it
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return {
    geo,
    info: {
      verts,
      tris: w / 3,
      rings: rings.filter(Boolean).length,
      steepJoins: steep,
      caps,
      ms: performance.now() - t0,
    },
  };
}
