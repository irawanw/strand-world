/* grass.ts - the GPU grass + moss-tuft knobs: patch grid, blade shape,
 * density rules, LOD tiers and the cost caps.
 *
 * Model (TERRAIN_GUIDE 15/17): grass is drawn per PATCH (a `patchM` square of a
 * world-anchored grid) out to `farM`, and NO blade is stored. The vertex shader
 * derives blade `slot` of patch P from a hash of (patch index, slot), so the
 * same place grows the same blades forever and a rebuild costs one float per
 * patch. What the CPU does send per patch is a `gridN`x`gridN` sample of the
 * ground under it (the three R2 cut channels, the grass density, the ground's own
 * colour and the moss density), packed into a small float atlas.
 *
 * Units: metres, seconds, degrees, linear colour.
 *
 * How to change safely:
 * - `blades` x `patches` IS the vertex cost. The tiers are nested: tier k draws
 *   the first `blades_k` entries of a bit-reversed permutation of the near set,
 *   so a patch that changes tier THINS instead of re-shuffling every blade (a
 *   re-shuffle pops the whole field as you walk). `grid` (the blade lattice) is
 *   therefore the same for every tier and must equal sqrt(bladesNear).
 * - `farM` must stay >= the last tier's `distM`, or that tier is never drawn;
 *   and >= `fadeM`, or the dissolve starts before the field ends.
 * - `densityByLayer` keys are config/materials `MatId`s; the value is that
 *   layer's share of the winner's weight times its grassiness. A missing key
 *   reads as 0, which is how a new material stays bare until someone decides.
 * - `patches` (the atlas capacity) caps the draw distance: a field of radius R
 *   needs about pi*R^2/patchM^2 patches; over-capacity patches are dropped
 *   farthest-first, so the near ground is never the victim.
 */

export * from './grass/grassTypes';
export type { NearBoost } from './grass/nearBoost';
export type { TonePull } from './grass/tone';
import type { GrassTuning } from './grass/grassTypes';
import { GRASS_KIND } from './grass/kindGrass';
import { TURF_KIND } from './grass/kindTurf';
import { NEAR_KIND } from './grass/kindNear';
import { MOSS_KIND } from './grass/kindMoss';
import { FAR_V1 } from './grass/far';
import { NEAR_V1 } from './grass/nearBoost';
import { TONE_V1 } from './grass/tone';

export const GRASS_V1: GrassTuning = {
  resampleGen: 0,
  enabled: true,
  patchM: 8,
  gridN: 9,
  densityScale: 1,
  // A dry spur keeps 40 % of its sward (soil and the stony dirt scan show between
  // tufts); full sward from moisture 0.5, which is the wet half of gentle land.
  dryThin: { lo: 0.1, hi: 0.5, floor: 0.4 },
  /* The forb tuck (grass.vert `uForbTuck`): the blade-height multiplier inside
   * the short-sward mask the forb system splats under every clump. The sight
   * line at eye 1.7 m over a blade of height h hides everything under it past
   * 1.42 h of distance, so this is what makes a head read from eye level: the
   * near sward is 0.25-0.95 m, and 0.4 drops the turf under a clump to
   * 0.10-0.38 m. Below 0.4 the clump sits in a visible mown ring; above 0.7 the
   * head is buried again. */
  moistHeight: [1, 1],
  dryTip: [0.25, 0.07],
  tonePatchM: 0,
  /* Read only while tonePatchM > 0, which the shipped world never is, so these are
   * the lab's numbers and the shipped pixels do not move. */
  toneWarpFrac: 0.5,
  toneFeatherScale: 3.5,
  toneFeatherGain: 0.6,
  toneStraw: [1.45, 1.3, 0.85],
  toneStrawK: 0,
  forbTuckFrac: 0.4,
  /* 2600 blocks (9x9 texels each, ~1 MB): covers the debug panel's 300 m far
   * slider (pi*316^2/64 = 4900 would be the full disc; the frustum keeps about
   * half). The default 60 m ring uses ~180 of them. */
  atlasBlocks: 2600,
  patchesPerFrame: 8,
  patchBudgetMs: 3,
  rebuildDistM: 2,
  rebuildTurnDeg: 10,
  bakeWalkM: 2,
  settleM: 24,
  testPatchM: 60,
  qualityScale: { low: 0.35, medium: 0.65, high: 1 },
  dryRamp: [-0.22, 0.3],
  /* 18 % of blades straw as a per-blade share on lush
   * ground, at most 40 % in the driest patch; floor:blade factor starts at
   * 1.0 and is calibrated ONCE at hill_near 70-80 m (docs §7). */
  strawShare: [0.18, 0.4],
  floorBladeGain: 1.0,
  /* the blade's ambient up-bias, the `k` in `normalize(n + (0,k,0))` (grass/bladeFragLight).
   * A blade is a thin tube: half of it faces the ground, and without the bias the ground half
   * reads the dark soil bounce. 1.5 is the value the shader carried as a literal since PV-b2;
   * RL1.7 CP1.7 turned it into a uniform so real mode can deepen the sward's interior
   * (REAL_V1.sward.ambientUpBias) - the live page must keep THIS number or the field's
   * brightness moves (docs/TUNING.md, the CP1.7 rows). */
  bladeAmbientUp: 1.5,
  /* the meadow floor palette. Round-1 numbers
   * aimed the floor at ref-01's (61,73,39) but MEASURED (64,56,27) G/R 0.88 at
   * the user cam: the red straw x red thatch x warm 8.40 sun = the watermelon
   * again. Final (round 3): olive straw (G = R), greyer thatch, cap 0.22, and
   * a bluer, greener lush - the final G/R 1.15-1.25 needs albedo ~1.6-1.8
   * under this light (measured r2 (58,59,33) G/R 1.01 at cap 0.3).
   * Iterate THESE with shots, never the call sites (lib/meadow.glsl). */
  meadow: {
    lushColour: [0.055, 0.146, 0.055], // B = R albedo -> rendered B/R ~0.52 (was 0.07 B, minty)
    strawColour: [0.13, 0.128, 0.088], // olive straw: G = R, not tan
    thatchColour: [0.105, 0.09, 0.055], // grey-brown thatch, less red than ref's
    strawCap: 0.22,
    patchGain: 0.45,
    thatchMix: 0.12,
    value: 1.0,
  },
  tuftBladeR: 0.035,
  tuftHeights: [1, 0.85, 0.7],
  grass: GRASS_KIND,
  turf: TURF_KIND,
  near: NEAR_KIND,
  nearWindow: {
    /* the lattice
     * is an EXTRA camera-centred population (756 slots/m^2 inside 4.5 m), and
     * its dense pale tips read as a lit disc that follows the player - the
     * "torch circle". Off until a rework proves it invisible on a walk A/B. */
    enabled: false,
    windowM: 9.6,
    slots: 69696,
    jitterM: 0.05,
    /* 24 m tile, 64^2 texels (0.375 m): the window (9.6 m) fits with a 7.2 m
     * margin, so the rebake (triggered at 5.2 m from the tile centre) can
     * finish while the OLD tile still fully covers the window. */
    tileM: 24,
    tileN: 64,
    bakeBudgetMs: 2,
    maxAglM: 3.5
  },
  moss: MOSS_KIND,
  far: FAR_V1,
  nearBoost: NEAR_V1,
  tone: TONE_V1,
};
