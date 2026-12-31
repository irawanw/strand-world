/* trailUniforms.ts - put the worn path in front of the ground shader
 * (docs/G13_HABITAT.md 4 H2).
 * Purpose: the composition carries the path as DATA (a polyline plus a width
 * rule); the ground fragment shader reads it as uniforms (shaders/lib/trail.glsl).
 * This file is the only translator between the two, and it also answers the same
 * question on the CPU for the scatter, so the dirt the ground paints and the
 * grass the sward refuses to grow sit on one path.
 * Inputs: `habitatLabComposition()` / `habitatLabTrail(seed)` (null unless
 * `?habitatLab=1` armed the plot), `MATERIALS_V1` for the row indices and the
 * per-row `trailGain`, and the world seed for the CPU width wobble.
 * Outputs: writes U.uTrail* (count 0 when nothing is armed, which the shader
 * turns into a literal 0.0 added to every score - the shipped ground unchanged),
 * Invariant: the CPU readers (grass, forbs) call world/habitat/trail.ts
 * `trailInfluence` on the same shape, so both sides ask one question of one path.
 * Invariants: called ONCE before the first frame (app/groundArms.ts), like the
 * other pre-material arms; nothing here allocates per frame. The polyline is
 * truncated to TRAIL_MAX segments - the composition test asserts the shipped
 * path fits.
 * How to change safely: the shader's row slots are INDICES into MATERIALS_V1, so
 * inserting a material in the middle of that table moves the path's dirt; the
 * lookup here is by `id`, so the table may be reordered freely. When the field
 * (H6) needs more than TRAIL_MAX segments, replace the shader's segment array
 * with a mask texture baked from world/habitat/trail.ts - do not grow the loop. */
import { habitatLabComposition, habitatLabTrail, habitatTrailRows } from '../../config/habitatLab';
import { TRAIL_MAX, trailCapsuleHalfM, type TrailShape } from '../../world/habitat/trail';
import { MEADOW_TRAIL_STYLE } from '../../config/habitat/compositions/meadowSlopeTrail';
import { U } from '../shared/uniforms';
import {
  MATERIAL_VARIANTS_V1,
  trailScanSlice,
  trailScanTable,
  zeroTrailScans
} from '../../config/materialVariants';
import { MATERIALS_V1 } from '../../config/materials';
import { refreshGroundTables } from '../materials/groundTables';
import { trailModeOnly } from '../../config/habitat/trailMode';

/* F3h FINDING (executor, planner 14:25 order): the tint pair below is left OFF on purpose.
 * An unterminated block comment in HEAD had already commented it out, so every accepted shot
 * since F2 was shot with uTrailDirtTint at its identity default; switching it on multiplies
 * the dirt by dirtTint (2.95, 2.9, 2.55) - a colour change the review has never seen. */
/** Docs for the shader uniforms this function fills (moved out of the function body): */
/** The worn half width of EACH segment: the shape's table (world/habitat/trail.ts `trailShapeOf`), which is the same table the CPU
 * scatter reads, so the dirt and the shortened sward pinch and taper together. `uTrailWidth.x` stays the mean for the debug readout and
 * as the value a segment with no table entry falls back to. */
/** F0 (planner 06:10): both ENDS of every segment, from the shape's VERTEX table. The shader interpolates between them, so its radius at
 * a vertex is the vertex's own number from both sides and the union of capsules is continuous at the fork - which is what the single
 * number per segment could not do. */

/* P3f (planner 01:45): the box the shaders skip. Grown by EVERYTHING that can widen the
 * reach - the wobble on the half width, the bay, the outer edge ramp, the graze band and
 * the kill's ramp - so a point outside it cannot be touched by any segment. That is what
 * makes the skip a speed change and not a look change: the shader's own per-segment test
 * (L1) rejects the same points, only 28 times later. Zero-length path leaves it unset. */
function setTrailAabb(shape: TrailShape, st: typeof MEADOW_TRAIL_STYLE): void {
  const pts = shape.points;
  if (pts.length < 4) {
    U.uTrailBox.value.set(0, 0, 0, 0);
    return;
  }
  let minX = pts[0]!;
  let maxX = pts[0]!;
  let minZ = pts[1]!;
  let maxZ = pts[1]!;
  let half = 0;
  for (let i = 0; i + 1 < pts.length; i += 2) {
    if (pts[i]! < minX) minX = pts[i]!;
    if (pts[i]! > maxX) maxX = pts[i]!;
    if (pts[i + 1]! < minZ) minZ = pts[i + 1]!;
    if (pts[i + 1]! > maxZ) maxZ = pts[i + 1]!;
    const hv = shape.vertexHalfM?.[i >> 1] ?? 0;
    if (hv > half) half = hv;
  }
  if (half <= 0) half = (shape.widthMinM + shape.widthMaxM) * 0.5 * 0.5;
  /* Every term that can move a border outward, not just the kill: the damp band and its
   * wander, the bay's amplitude and its narrow-side scale, the rag and grit scales the
   * relief adds, and one bay wavelength - the first version counted only the kill and the
   * graze, and the strip vanished (strip check 0.973 vs floor 0.755, c1, b162). */
  const reach =
    half * (1 + Math.abs(shape.wobbleM)) +
    Math.abs(st.bayM) + shape.edgeM + st.trailGraze.widthM + st.trailKill.rampM +
    st.trailDamp.widthM + st.trailDamp.noiseM + st.bayAmpScaleM + st.bayAmpMinFrac +
    st.ragScaleM + st.gritScaleM + st.pathWavelengthM;
  U.uTrailBox.value.set(minX - reach, minZ - reach, maxX + reach, maxZ + reach);
}

export function applyTrailUniforms(): void {
  const shape = habitatLabTrail();
  const rows = habitatTrailRows();
  if (!shape || !rows) {
    zeroTrailUniforms();
    return;
  }
  const pts = shape.points;
  const segs = U.uTrailSeg.value;
  let n = 0;
  for (let i = 0; i + 3 < pts.length && n < TRAIL_MAX; i += 2) {
    segs[n]!.set(pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!);
    n++;
  }
  U.uTrailCount.value = n;
  setTrailAabb(shape, MEADOW_TRAIL_STYLE);
  const halves = U.uTrailHalfAB.value;
  for (let i = 0; i < TRAIL_MAX; i++) {
    halves[i]!.set(
      i < n ? trailCapsuleHalfM(shape, i, 0) : 0,
      i < n ? trailCapsuleHalfM(shape, i, 1) : 0
    );
  }
  U.uTrailWidth.value.set(
    (shape.widthMinM + shape.widthMaxM) * 0.25,
    shape.wobbleM,
    shape.edgeM
  );
  U.uTrailSlots.value.set(rows.dirtRow, rows.pebbleRow);
  U.uTrailGain.value.set(rows.dirtGain, rows.pebbleGain);
  const st = MEADOW_TRAIL_STYLE; // the dirt surface, from the composition sibling config (lab-only: the branch above zeroes it)
  // P3j item 4 (planner 03:38): the dark border is the trail's own edge damp. A measurement
  // mode arms BOTH gains at 0 - with `edgeGain == 0` the shader skips the damp block.
  const edgeK = trailModeOnly() ? 0 : st.edgeDamp;
  U.uTrailStyle.value.set(st.centreLift, edgeK, st.mottle, st.rut);
  U.uTrailStyle2.value.set(st.grit, st.bayM, st.pathWavelengthM, st.rutOffsetFrac);
  U.uTrailDirtPlateau.value = st.corePlateauFrac;
  U.uTrailOwnBand.value = st.ownBand;
  U.uTrailSoil.value.set(st.soilAlbedo[0], st.soilAlbedo[1], st.soilAlbedo[2]);
  U.uTrailSoilK.value = st.soilMix;
  // R-F2 (planner 07:16): the tint reaches the shader, never the shared material
  // F3h FINDING: the pair below is DEAD code, kept off on purpose - see the header.
  // U.uTrailDirtTint.value.set(tint?.[0] ?? 1, tint?.[1] ?? 1, tint?.[2] ?? 1); // see header
  const rules = habitatLabComposition()?.trail; // F1: the CPU sward rule numbers, also in front of the blade shader
  U.uTrailGrass.value.set(rules?.coreKillFrac ?? 0, rules?.edgeShortFrac ?? 0);
  U.uTrailStyle3.value.set(st.edgeRagFrac, st.ragScaleM, st.gritScaleM);
  U.uTrailStyle5.value.set(st.baySeedM, st.bayOct2Ratio, st.bayAmpScaleM, st.bayAmpMinFrac);
  U.uTrailBayNarrowK.value = st.bayNarrowK;
  U.uTrailKillRampM.value = st.trailKill.rampM;
  U.uTrailGraze.value.set(st.trailGraze.minFrac, st.trailGraze.widthM, st.trailGraze.noisePeriodM);
  U.uTrailGrain.value.set(st.trailGrain.cellM, st.trailGrain.rotRad, st.trailGrain.offsetM, st.trailGrain.toneGain);
  U.uTrailGrainTone.value = st.trailGrain.toneM;
  U.uTrailDamp.value.set(
    st.trailDamp.widthM, st.trailDamp.minK, st.trailDamp.noiseM, trailModeOnly() ? 0 : st.trailDamp.gain
  );
  setSurfaceUniforms(st);
  /* P3j item 2 (planner 03:38) TRIED AND PUT BACK behind this guard. The row gate in
   * groundLayers.glsl is `gTrail.edge > coverMin`, and `gTrail.edge` is not the strip: arming
   * the table in a measurement mode repainted the dirt and pebble rows WORLD-WIDE - trail vs
   * `?tk=TRAILSCAN` at c1 meanAbs 10.7 over the whole frame, 390k px above 12, over ground
   * with no path in it; control box 0.20/0.40/0.21 against a 0.04/0.15/0.04 live floor, left
   * half 3.5/4.9/2.5. A warm scanned tread needs a real tread test inside groundSlice. */
  if (!trailModeOnly()) setTrailScanUniforms(st, rows.dirtRow, rows.pebbleRow);
  setTrailScanTread(st, rows.dirtRow);
}

/** Everything the path is, switched off: the shipped page and an unarmed lab. The ground
 * block is repacked here too, because the scanned tread lives in that table. */
function zeroTrailUniforms(): void {    U.uTrailCount.value = 0;
    U.uTrailBox.value.set(0, 0, 0, 0);
    U.uTrailSlots.value.set(-1, -1);
    U.uTrailGain.value.set(0, 0);
    U.uTrailStyle.value.set(0, 0, 0, 0);
    U.uTrailStyle2.value.set(0, 0, 0, 0);
    U.uTrailStyle4.value.set(0, 0, 0, 0);
    U.uTrailStyle5.value.set(0, 0, 0, 0);
    U.uTrailBayNarrowK.value = 0;
    U.uTrailKillRampM.value = 0;
    U.uTrailGraze.value.set(0, 0, 0);
    U.uTrailGrain.value.set(0, 0, 0, 0);
    U.uTrailGrainTone.value = 0;
    U.uTrailDamp.value.set(0, 0, 0, 0);
    U.uTrailPebble.value.set(0, 0);
    U.uTrailBump.value.set(0, 0, 0, 0); // P2a: no armed composition, no strip relief
    U.uTrailDirtPlateau.value = 1;
    U.uTrailSoil.value.set(0, 0, 0);
    U.uTrailSoilK.value = 1;
    U.uTrailDirtTint.value.set(1, 1, 1, 0);
    U.uTrailGrass.value.set(0, 0);
    U.uTrailOwnBand.value = 1;
    U.uTrailStyle3.value.set(0, 1, 0);
  U.uMatTrailScan.value = zeroTrailScans(); // no armed composition, no scanned tread
  refreshGroundTables();
}

/** Hand the strip's dirt and pebble rows their scanned ground (`uMatTrailScan`, see
 * shaders/ground/groundLayers.glsl `groundSlice`). The table is part of the ground's
 * uniform block, so it is repacked here and nowhere else. */
/** P3k (planner 04:15): the scanned TREAD, armed only in a measurement mode. The strip's whole
 * colour problem is that the flat `uTrailSoil` fill replaces only `soilMix` of the ground, and
 * the ground under the killed sward is dark olive - so the tread gets scanned dirt on top,
 * mixed by the CORE, inside the path frame only. `uTrailDirtTint` carries it
 * (slice + 1, tile m, colour gain, normal gain); identity (1, 1, 1, 0) is NOT armed, which
 * is the shipped page and the lab. A slice the pack does not carry leaves the term off. */
function setTrailScanTread(st: typeof MEADOW_TRAIL_STYLE, dirtRow: number): void {
  const slice = trailModeOnly() && dirtRow >= 0 ? trailScanSlice(st.trailScans.dirtAsset) : -1;
  const packed = MATERIALS_V1.length + MATERIAL_VARIANTS_V1.length;
  if (slice < 0 || slice >= packed) {
    U.uTrailDirtTint.value.set(1, 1, 1, 0);
    U.uTrailScanTint.value.set(0, 1, 1.0e3, 0);
    return;
  }
  U.uTrailDirtTint.value.set(
    slice + 1,
    MATERIALS_V1[dirtRow]!.tileM,
    st.treadColourK,
    st.treadNormalK
  );
  U.uTrailScanTint.value.set(st.treadDesatK, st.treadLiftK, st.farFadeStartM, st.narrowHalfM);
}

function setTrailScanUniforms(
  st: typeof MEADOW_TRAIL_STYLE,
  dirtRow: number,
  pebbleRow: number,
  coverMin: number = st.trailScans.coverMin
): void {
  U.uMatTrailScan.value = trailScanTable(
    [
      { row: dirtRow, asset: st.trailScans.dirtAsset },
      { row: pebbleRow, asset: st.trailScans.pebbleAsset }
    ],
    coverMin
  );
  refreshGroundTables();
}

/** What the ground shader was handed, for `window.__HAB.stats()`: the shot tools
 * read this back instead of guessing whether the lab armed the path at all. */
/** What the walked tread is MADE of, as the shader sees it: the pebble bodies and the
 * strip's own lit relief (`shaders/lib/trailBump.glsl`). Both are 0 unarmed. */
function setSurfaceUniforms(st: typeof MEADOW_TRAIL_STYLE): void {
  U.uTrailStyle4.value.set(st.dampGain, st.dampScaleM, st.pebbleGain, st.pebbleScaleM);
  U.uTrailPebble.value.set(st.pebbleDark, st.pebbleBump);
  U.uTrailBump.value.set(st.bumpGainM, st.bumpScaleM, st.bumpFadeNearM, st.bumpFadeFarM);
}

export function trailUniformDebug(): Record<string, number | number[]> {
  return {
    segments: U.uTrailCount.value,
    halfWidthM: U.uTrailWidth.value.x,
    wobbleM: U.uTrailWidth.value.y,
    edgeM: U.uTrailWidth.value.z,
    slots: U.uTrailSlots.value.toArray(),
    gains: U.uTrailGain.value.toArray(),
    style: U.uTrailStyle.value.toArray(),
    style2: U.uTrailStyle2.value.toArray()
  };
}
