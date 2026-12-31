/* config/grass/aerial.ts - the AERIAL ALBEDO (docs/realism/R2_FIX.md FIX.1c, planner 21:50).
 *
 * Purpose: above `AIR_FADE_V1.farM` the blades, the cards and the parallax shell stand
 *   down and the ground carries the sward on its own (groundStandIn + the shell's
 *   composite). FIX.1 pulled that ground to the card ATLAS MEAN
 *   (`clumpAtlasMeanU()`, the coverage-weighted colour of a baked clump), and FIX.1b
 *   measured what that costs: at a cam with real clearance the sward reads 0.44 of
 *   live at 60 m, 0.47 at 120 m, 0.40 straight down, and compiling the shell stage out
 *   (which removes the pull) lifts it to 0.795 - the atlas mean is the DARK side, not
 *   the bright one the FIX.1 step-3 note assumed. So the aerial look is an ALBEDO
 *   problem, and this group is the one dial that answers it: what colour the ground is
 *   pulled to, and how hard.
 * Outputs: `REAL_V1.grass.aerial.albedo`, read once at boot by
 *   `render/shared/aerialAlbedo.ts`, which publishes the two uniforms the pulls use
 *   (`uAerialAlbedo`, `uAerialAlbedoK`). Nothing here is read per pixel.
 * Invariants: `source: 'mean'` with `k: 0.5` IS the shipped FIX.1 look (byte-identical:
 *   the same Vector3 the shell already mixes to, at the same weight), so the default of
 *   this group cannot move a plate - the arms move it. `k` 0 turns both aerial pulls
 *   off, which is FIX.1b's `?rk=CARDS`-for-the-ground arm. And `uAir` is 0 at eye
 *   level, so no value of this group touches a walking plate or the live page
 *   (live never compiles the terms).
 * How to change safely: the three sources are measured numbers, not tastes -
 *   `mean` = the boot bake's atlas mean, `tips` = the same atlas over the lit TIP rows
 *   only (clumpCardSpec.ts `tipFloorPx`, alpha-weighted), `live` = the fixed vec3
 *   below with the plate row it came from. A new source means a new measured row in
 *   docs/realism/R2_FIX.md FIX.1c, then one case in `aerialAlbedoTarget()`.
 * Arms (bench only, docs/realism/R2_FIX.md FIX.1c step 3): `?aerSrc=mean|tips|live`
 *   picks the source and `?aerK=0..2` the pull weight; absent = the shipped values, so
 *   a golden URL never sees an arm. */

/** Which colour the aerial ground is pulled to (FIX.1c step 1). */
export type AerialAlbedoSource = 'mean' | 'tips' | 'live';

export interface GrassAerialTuning {
  /** The aerial albedo pull: colour + weight. */
  readonly albedo: {
    /** `mean` = today's `clumpAtlasMeanU()` (FIX.1, shipped).
     * `tips` = the atlas mean over the lit TIP rows only (top of the sward silhouette
     * inside each card, alpha-weighted) - the lit side of the same atlas.
     * `live` = the fixed `live` vec3 below. */
    readonly source: AerialAlbedoSource;
    /** Pull weight at full fade: the shell mixes `k * uAir`, the stand-in
     * `k * uAir * siK`. **1 = the shipped FIX.1 pull**: measured 11-13 22:10 at aer2b,
     * the two sites do NOT share today's weight - the stand-in pulls at `siK * uAir`
     * (1.0) while the shell pulls at `0.5 * uAir`, and at `uAir` = 1 the shell's
     * composite is already multiplied by `1 - uAir`, so the stand-in is the live term.
     * One k at 1 therefore reproduces the shipped plate byte-for-byte (aer2b sward
     * lum 46.18, the FIX.1b shipped number); 0.5 would weaken the pull to 0.625 of
     * live. 0 = no pull at all. */
    readonly k: number;
    /** `source: 'live'`: live's own aerial sward mean, LINEAR light. Measured
     * 11-13 22:05 off the FIX.1b live plate `bench/review/rl2fix1b/aer2b_live.png`
     * (the sward mask of `tools/aer_disc.py`: G > B + 8, G > R + 8, lum < 200, the
     * top 30 % sky band cropped): sRGB (94.63, 112.96, 49.60), sward luminance
     * 104.49 - the same number as the FIX.1b table's live row - decoded to linear
     * with the sRGB transfer. CAVEAT for the planner: this is a RENDERED live
     * colour (light + fog + grade inside it) used as an ALBEDO target, which is why
     * it is an arm and not the obvious ship. */
    readonly live: readonly [number, number, number];
  };
}

/** FIX.1c shipped group: the lit TIP rows at full pull. Measured 11-13 22:35 on the
 * three re-issued aerial cams - real/live 0.976 (aer2b, 60 m), 0.975 (aer3b, 120 m),
 * 0.884 (aerDb, straight down) against the 0.85-1.05 gate, dash share 0.96x / 0.98x /
 * 0.86x live against the 1.5x gate. The shipped FIX.1 look is `source: 'mean'` at
 * k 1 (0.44 / 0.47 / 0.40 - that is the darkness FIX.1b measured). */
export const GRASS_AERIAL_REAL: GrassAerialTuning = {
  albedo: {
    source: 'tips',
    k: 1,
    live: [0.1135, 0.165, 0.0314]
  }
};

/** The URL arm bag for this group (bench only; absent = the shipped numbers). */
export interface AerialArms {
  /** `?aerSrc=mean|tips|live` */
  source: AerialAlbedoSource | null;
  /** `?aerK=<0..2>` */
  k: number | null;
}

/** Parse the aerial arms out of a search string. Junk is null (= the config value),
 * never a nudge, so a typo shows up as the shipped look and not as a mystery plate. */
export function aerialArmsFrom(search: string): AerialArms {
  const p = new URLSearchParams(search);
  const src = (p.get('aerSrc') ?? '').trim().toLowerCase();
  const k = Number.parseFloat(p.get('aerK') ?? '');
  return {
    source: src === 'mean' || src === 'tips' || src === 'live' ? src : null,
    k: Number.isFinite(k) && k >= 0 && k <= 2 ? k : null
  };
}
