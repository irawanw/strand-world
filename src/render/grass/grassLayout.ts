/* grassLayout.ts - how many blades a patch draws, and which tier draws them
 * pure TS, no three.js, so the pop behaviour is unit
 * tested in Node (grassLayout.test.ts).
 *
 * Purpose: the tier ladder (4096 blades inside 16 m, 1024 inside 32 m, 256 past
 * that) removed 75 % of a field's blades the frame it crossed 16 m. That is the
 * pop the user saw while walking. The fix is ONE continuous target count:
 *
 *   share(d) = clamp((r0 / d)^2, sMin, 1)          [grassShare]
 *
 * and a slot survives iff its rank - its index in the R2 sequence, which is
 * low-discrepancy for ANY prefix - is below that share. So the field thins
 * smoothly with distance instead of stepping, and the tiers become a storage
 * detail: tier i just needs to hold `blades_i` slots, and its distance follows
 * from the share that needs exactly that many [tierDistances].
 *
 * Inputs: GRASS_V1's per-kind tuning (tiers, bladesNear). Outputs: the two
 * numbers the vertex shader needs (r0, sMin), the tier boundaries, and the width
 * compensation. The shader (shaders/grass.vert.glsl) evaluates grassShare per
 * blade; this file is its CPU twin and the source of the tier distances.
 *
 * Invariants (grassLayout.test.ts pins each):
 *   - grassShare is continuous, non-increasing, 1 at d = 0 and never below sMin.
 *   - tierDistances is strictly increasing, starts at r0, and every tier holds at
 *     least as many slots as the share needs AT its own boundary - so switching
 *     tiers can only ever keep the same count or more, never fewer. That is the
 *     no-pop property.
 *   - the last tier's boundary is inside `farM`, or a tier would never draw.
 *
 * How to change safely: any edit here must be mirrored by the shader's share
 * expression. Changing `tiers[i].blades` in config/grass.ts moves the boundaries
 * on its own - that is the point - so do not hard-code 16/32 anywhere. */
import type { GrassKindTuning } from '../../config/grass';
import { clamp } from '../../core/math';

/** The share curve's inputs, derived from the kind's tuning so the tiers cannot
 * drift out of sync with the curve. */
export interface GrassLayout {
  /** The radius at which a patch is drawn at full density: `tiers[0].distM *
   * 0.75`. Inside it share = 1. */
  r0: number;
  /** The share floor: half the far tier's slot count, so the far field still has
   * plants at `farM` instead of thinning to nothing. */
  sMin: number;
}

export function layoutParams(cfg: GrassKindTuning): GrassLayout {
  const last = cfg.tiers[cfg.tiers.length - 1]!;
  return {
    r0: cfg.tiers[0]!.distM * 0.75,
    sMin: (last.blades / cfg.bladesNear) * 0.5
  };
}

/** The fraction of a patch's near-tier slots drawn at `d` metres from the camera.
 * 1 inside `r0`, then an inverse-square falloff (area, so the count per m^2 falls
 * the way the screen area of a blade does), floored at `sMin`. */
export function grassShare(d: number, l: GrassLayout): number {
  if (d <= l.r0) return 1;
  const k = l.r0 / d;
  return clamp(k * k, l.sMin, 1);
}

/** How many LEADING slots a patch must submit on its tier. The shader's gate
 * (bladePlace.glsl) keeps a blade iff `rank <= share` with
 * `rank = (aBlade + 0.5) / bladesNear` and `share = quality * grassShare(d)`,
 * `d` the BLADE's distance. `dNear` is the patch's nearest distance
 * (patchTierDist, already margin-padded for root jitter and clump pull), so
 * no blade in the patch sits nearer, and the share can only be smaller than
 * here: this count covers every blade that could pass anywhere in the patch.
 * The `+ 1` is the slack for the +0.5 rank offset (the last rank below the
 * share is `ceil(share * bladesNear) - 1` at worst). Capped by the tier's own
 * slot count - the tier ladder is the hard bound. CPU twin of the shader:
 * grassLayout.test.ts pins it against the gate. */
export function slotPrefix(
  quality: number,
  dNear: number,
  l: GrassLayout,
  bladesNear: number,
  tierBlades: number
): number {
  return Math.min(tierBlades, Math.ceil(quality * grassShare(dNear, l) * bladesNear) + 1);
}

/** Tier i's outer-to-inner limit: the distance at which the share needs exactly
 * `blades_i` slots, i.e. r0 / sqrt(blades_i / bladesNear). A tier with FEWER slots
 * is enough only FURTHER out, so the list decreases in slot count and increases in
 * distance together with `tiers`. */
export function tierDistances(cfg: GrassKindTuning): number[] {
  const { r0 } = layoutParams(cfg);
  return cfg.tiers.map((t) => r0 / Math.sqrt(t.blades / cfg.bladesNear));
}

/** Which tier draws a patch at `dist` metres: the sparsest one that still holds as
 * many slots as the share needs there, i.e. the last tier whose boundary is behind
 * the patch. Picking the FIRST tier whose boundary reaches the patch - the obvious
 * reading - is the bug this avoids: at 12.01 m the share still wants 4 087 slots,
 * and only tier 0 has them. */
export function tierFor(dist: number, tierD: readonly number[]): number {
  let ti = 0;
  for (let i = 0; i < tierD.length; i++) if (dist >= tierD[i]!) ti = i;
  return ti;
}

/** The distance `tierFor` must be given for a PATCH (the "grass
 * popup came back"): the distance from the camera to the patch's NEAREST point,
 * minus `marginM`, floored at 0.
 *
 * Why not the centre: a patch is `patchM` wide, so with the centre at 12.8 m its
 * near edge is ~8.8 m out, where the share still wants every one of 8 192 slots.
 * Tiered by its centre, that patch dropped to tier 1 (4 096 slots) and the near
 * half of it lost up to half its blades in ONE frame - a band of grass blinking
 * out 9-13 m in front of the player each time a patch crossed the boundary.
 * Tiered by its nearest point, every blade in the patch is at least as far as the
 * boundary, so share(d_blade) <= share(boundary) = the tier's own slot fraction:
 * no blade ever asks for a slot the tier does not hold.
 *
 * `marginM` covers what the nearest point does not: the camera can be up to
 * `rebuildDistM + bakeWalkM` from the pose the buckets were baked at (the
 * trigger distance plus the walk/teleport while a rebuild bakes in the
 * workers), and a tussock can be pulled up to one `clumpCellM` cell across its
 * patch line in BOTH axes at a corner (grass.vert.glsl clump block: clumpSize
 * <= 2 keeps a pulled blade inside its own cell), which `tierMarginM` adds up.
 * The rb_gate 16-40 m strip (11-06) was exactly the first term missing
 * `bakeWalkM`: a 3.8 m-stale bucket submitted fewer slots than its own shader
 * gate kept, and the missing blades appeared when the forced rebuild landed. */
export function tierMarginM(stalenessM: number, clumpCellM: number): number {
  return stalenessM + clumpCellM * Math.SQRT2;
}

export function patchTierDist(
  ix: number,
  iz: number,
  patchM: number,
  camX: number,
  camZ: number,
  marginM: number
): number {
  const x0 = ix * patchM;
  const z0 = iz * patchM;
  const dx = Math.max(x0 - camX, 0, camX - (x0 + patchM));
  const dz = Math.max(z0 - camZ, 0, camZ - (z0 + patchM));
  return Math.max(0, Math.hypot(dx, dz) - marginM);
}

/** Is a patch inside a kind's draw distance `farM`? (the report: "pop
 * at ~5 m" + "never use this sudden popup technique".) The answer must be yes
 * while ANY of its blades can still be seen, so it uses the NEAREST point minus
 * `marginM` (tierMarginM: the camera's walk between rebuilds + the clump pull),
 * exactly like patchTierDist. Testing the CENTRE dropped 8 m turf patches
 * (farM 8) while their near edge was 2-4 m out: fully opaque blades vanished in
 * one frame. With this, a patch only leaves the list once every blade is past
 * farM, where the shader's vKeep dissolve has already taken it to 0. */
export function patchInRange(
  ix: number,
  iz: number,
  patchM: number,
  camX: number,
  camZ: number,
  farM: number,
  marginM: number
): boolean {
  return patchTierDist(ix, iz, patchM, camX, camZ, marginM) <= farM;
}

/** Width compensation: a patch drawing `share` of its slots widens each survivor
 * by 1/sqrt(share) (capped) so the ground stays covered while the count falls.
 * The shader's twin is `min(uWidthBoostMax, inversesqrt(share))`. */
export function widthBoost(share: number, cfg: GrassKindTuning): number {
  return clamp(1 / Math.sqrt(Math.max(share, 1e-3)), 1, cfg.widthBoostMax);
}

/* ── Per-tier blade FORM ─────────────────────────────
 * `tierFor` decides HOW MANY slots a patch draws; this decides what one slot LOOKS
 * LIKE there. Both live here, away from three.js, because the VERTEX BUDGET is the
 * reason for the split and has to be testable without a GPU or a shader. */

/** The blade's ROWS in `up` units, 0 = the ground, 1 = the nominal tip (the shader
 * multiplies by TIP_UP). tier 0 gets a multi-segment
 * curve so the pow() bend + tip droop land as a smooth arc. Rows DENSER NEAR THE TIP -
 * the bend/splay/droop terms all curve
 * hardest in the upper half, and with even rows more than half of that arc was
 * drawn as ONE straight segment: the blade bent visibly at row 0.75 (the
 * walk_ground "kink"). 0/.3/.55/.72/.85/.94/1 puts ~55 % of the arc inside the
 * last two segments, where the curvature actually lives. The far tiers stay a
 * single quad: at three pixels tall a curve is invisible, and the vertex
 * budget is the whole point. */
export const ROWS_FLAT = [0, 1];
export const ROWS_CURVE = [0, 0.3, 0.55, 0.72, 0.85, 0.94, 1];
/* The TURF kind: three segments, 3 fans - shorter than the blade
 * curve but still bent, and cheaper per blade than tier 0. */
export const ROWS_TURF = [0, 1 / 3, 2 / 3, 1];
/* C: the LEAF fan
 * (aFan = 3) is a short side shoot running out of the stem - it reads its C1
 * quadratic arc off TWO segments, so 7 rows on it bought nothing but vertices.
 * The stem fans keep ROWS_CURVE; the leaf runs ROWS_LEAF. This is the CPU twin
 * of makeBladeGeo's `leafRows` arm in grassSystem. */
export const ROWS_LEAF = [0, 0.5, 1];

/** One instance is a TUFT of `FAN` blades: `aFan` = 0,1,2 gives the shader
 * its 120-degree fan, its own yaw jitter and its own height, so a patch of 4096 slots
 * reads as a clumpy meadow instead of 4096 identical sticks. The blade LATTICE, the
 * density draw and the thinning test stay ONE per slot, so a tier change still THINS
 * the field in place instead of re-rolling it. The NEAR tier alone adds a fourth,
 * short side shoot (`aFan` = 3, the LEAF: R1e runs it out of the stem between two fan
 * blades), because inside the first tier's radius a tuft is big enough on screen to
 * read its branching; farther out `fansForTier` keeps cutting the fan as the tier does. */
export const FAN = 3;
export const FAN_NEAR = 4;
/** Fans per tier (the frame was 8.3 M triangles and the far
 * rings paid for it). A tier-2 patch sits 48-80 m out, where one blade is 2-3 px tall
 * and the fan's three directions are not separable on screen; two fans still break the
 * slot's silhouette, and one carries whatever tier exists past that. No anisotropy:
 * `grass.vert.glsl` rotates the whole tuft by a per-slot random yaw before the fan
 * angles are added, so dropping a fan removes a blade, not a direction. */
export function fansForTier(tier: number, nCurve = 1, tuftK = 0): number {
  // tuft fans (`?gTuft=K`): the curved near tiers draw K stem blades from the
  // root; the FLAT tiers keep the FAN ladder (the row-snap LOD is what touches those).
  const stem = tuftK > 0 ? tuftK : FAN;
  if (tier === 0) return stem + 1; // + the LEAF fan
  if (tier < nCurve) return stem; // a curved tier past 0 (no leaf)
  const k = tier - nCurve; // index among the FLAT tiers
  if (k === 0) return FAN;
  return k === 1 ? 2 : 1;
}

/** how many leading tiers draw the curved near form.
 * Tier 0 always does; later tiers opt in with `curve: true` and must follow it
 * without a gap (a flat tier between curved ones would swap the form twice). */
export function curveTiers(cfg: GrassKindTuning): number {
  let n = 1;
  while (n < cfg.tiers.length && cfg.tiers[n]!.curve) n++;
  return n;
}

/** CP2.2b R2 (planner 05:30): a row ladder built as `t_i = 1 - (1 - i/n)^tipExp`.
 * The blade is a POLYLINE of its arch, so the rows are where the kinks are, and
 * `tipExp > 1` packs them toward the tip, where the arch has spent most of its
 * turn. Endpoints are exact (0 and 1) and the sequence is monotone for any
 * positive exponent. The real arm builds this; the unarmed arm builds the shipped
 * constants, so live geometry never passes through here. */
export function rowsTipHeavy(count: number, tipExp: number): number[] {
  const n = Math.max(1, count - 1);
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(1 - (1 - i / n) ** tipExp);
  return out;
}

/** CP2.2b R2: the ladder of the NEAR lattice (the `kindNear` field, ~9.6 m). It
 * ships on ROWS_TURF - 4 rows - which is the shortest ladder in the game and the
 * only blade the eye stands inside, so it is where an elbow is unmistakable: real
 * mode gives it `extra` more rows while it sits under `minRows`, on the same
 * tip-heavy spacing. Mid and far tiers never come through here. */
export function rowsNearReal(tipExp: number, extra: number, minRows: number): number[] {
  return rowsTipHeavy(ROWS_TURF.length < minRows ? ROWS_TURF.length + extra : ROWS_TURF.length, tipExp);
}

/** The row ladder tier `tier` is built from (CPU twin of makeTier).
 * `curveRows` is the real-mode replacement for the curved near ladder (CP2.2b);
 * the FLAT tiers keep ROWS_FLAT whatever the mode. The row COUNT is what every
 * vertex and index count downstream reads, and the real ladder keeps it, so a
 * tier's buffer size does not move. */
export function rowsForTier(
  tier: number,
  nCurve = 1,
  curveRows: readonly number[] = ROWS_CURVE
): readonly number[] {
  return tier < nCurve ? curveRows : ROWS_FLAT;
}

/** Vertices one slot costs on tier `tier`: fans x rows x 2 width columns, where
 * tier 0's LEAF fan costs ROWS_LEAF rows instead of the stem's curve.
 * Past tier 1 the fan, not the rows, is what falls: `fansForTier`. */
export function vertsPerSlotForTier(tier: number, nCurve = 1, tuftK = 0): number {
  if (tier === 0)
    return ((tuftK > 0 ? tuftK : FAN) * ROWS_CURVE.length + ROWS_LEAF.length) * 2;
  return fansForTier(tier, nCurve, tuftK) * rowsForTier(tier, nCurve).length * 2;
}

/** The fade windows that make a tier swap invisible. Tier t draws for dNear
 * in [b[t], b[t+1]) (tierFor), and every blade of a tier-t patch sits at
 * d >= b[t] + bladeMarginM (patchTierDist subtracts the walk + bake margin;
 * blades are pulled in by at most clumpCell*sqrt(2) - the margin covers it).
 * A form a tier LOSES on entry may fade over [k b[t], b[t] + bladeMarginM]:
 * complete by the first blade the new tier can host, so the swap happens on
 * blades that already look like the next tier. The leaf
 * (grass fan 3) fades down its stem (bladeStem shootFade, ends at r0). Kinds
 * without the drop get a window past any draw distance (no-op). */
export function formFadeRanges(
  cfg: GrassKindTuning,
  bladeMarginM: number
): { lin: [number, number]; fan2: [number, number]; fan3: [number, number] } {
  const b = tierDistances(cfg);
  const n = curveTiers(cfg); // tiers 0..n-1 draw ROWS_CURVE, tier n starts flat
  const off: [number, number] = [1e6, 1e6 + 1];
  // first tier entered that no longer draws `fan` (fansForTier drops there)
  const dropTier = (fan: number): number => {
    for (let t = 1; t < b.length; t++) if (fansForTier(t, n) <= fan) return t;
    return -1;
  };
  const win = (t: number, k: number): [number, number] =>
    t < 1 ? off : [k * b[t]!, b[t]! + bladeMarginM];
  return {
    lin: n < b.length ? [0.6 * b[n]!, b[n]!] : off,
    fan2: win(dropTier(2), 0.75),
    fan3: win(dropTier(3), 0.6)
  };
}
