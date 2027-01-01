/* cloudLab.ts - tunables for the Cloud Lab volumetric cloud layer.
 * Purpose: one record for the new STRAND cloud (Cloud Lab engine, MIT): which
 * formation, how it fills the world sky, where its local km frame sits in world
 * metres, its optical/extinction knobs, and how often the equirect layer map is
 * re-traced from the camera. render/clouds/lab/cloudLabSystem.ts reads it every
 * frame, so edits (debug panel or a later weather system) land live.
 * Units: world offsets in metres (originM = local km zero), density is a
 * multiplier on the family's extinction, wind scales advection time, flow is
 * Cloud Lab's shear/lift/swirl vector. mapWidth is the equirect texture width
 * in pixels; height is width/4 because the map covers only the upper hemisphere
 * at equal angular pixel size.
 * Invariants: `enabled` off or `?clouds=0` leaves the old cloud sheet code path
 * byte-identical (U.uCloudLabOn = 0); families 5 (stratocumulus) and 7 (sea) are
 * the blanket decks that mirror-repeat across the world; the other families are
 * localized formations at originM.
 * How to change safely: changing the family or seed rebuilds the form/field and
 * light volumes once; a sun direction change beyond 1 degree rebakes only the
 * light volume. Judge with the sky/cloud poses after a build, not by feel. */
import type { CloudLabFamily } from '../render/clouds/lab/cloudLabCatalog';

export interface CloudLabTuning {
  /** Master switch for the volumetric layer (the old sheet returns when off). */
  enabled: boolean;
  /** Cloud Lab family key; stratocumulus is the full-sky blanket deck. */
  family: CloudLabFamily;
  /** Deterministic form seed (Cloud Lab's own generator). */
  seed: number;
  /** Extinction multiplier on the family's 1/km constant. */
  density: number;
  /** How much of its sun a cloud takes from the ground: 1 = thick cloud, near 0 = a veil of ice. */
  shade: number;
  /** Boundary erosion strength (Cloud Lab default 1.38). */
  erosion: number;
  /** Advection time multiplier; 0 freezes the cloud motion. */
  wind: number;
  /** Cloud Lab flow vector: horizontal shear, thermal lift, vorticity. */
  shear: number;
  lift: number;
  swirl: number;
  /** Multiple-scattering fill multiplier. */
  scattering: number;
  /** Far-cloud haze threshold (1 = Cloud Lab's authored 0.0062/km curve). */
  haze: number;
  /** Ray-march detail: 0 fast, 1 detail, 2 stills. */
  quality: 0 | 1 | 2;
  /** Equirect layer map width in pixels (height = width / 4). */
  mapWidth: number;
  /** Equirect layer map width while the WebGPU screen-space pass draws the
   * clouds: the map is then only the sea mirror / far fog fallback, so half
   * the width is enough and cuts its trace cost 2.5x. */
  mapWidthScreen: number;
  /** Target GPU ms per frame for the map band trace; the ray budget adapts
   * (halves when the recent mean ran slower, x1.5 when under half the target). */
  mapMsBudget: number;
  /** Hard cap on rows per map band: bounds the spike when a budget grown on
   * cheap high-elevation rows wraps into the expensive horizon rows. */
  mapMaxRows: number;
  /** Layer-map refresh rate (Hz): each texel re-traces once per 1/updateHz on
   * average, spread over frames as row bands. 0 = only on bake/camera move. */
  updateHz: number;
  /** Camera-move re-trace threshold in metres (used when updateHz is 0). */
  moveM: number;
  /** World position in metres of the cloud-local km origin. Y puts the cloud
   * base above the terrain; X/Z shift a localized formation, or phase the deck. */
  originX: number;
  originY: number;
  originZ: number;
  /** A5 one-sun: uTrace.direct and uTrace.sky use the shared light rig's
   * U.uKeyColor / U.uSkyColor verbatim (no separate sun/sky gain factors).
   * Only the ground-bounce fill keeps a scale, since it is an indirect term. */
  bounceGain: number;
}

export const CLOUD_LAB_V1: CloudLabTuning = {
  enabled: true,
  family: 'stratocumulus',
  seed: 18,
  density: 1.0,
  shade: 1,
  erosion: 1.38,
  wind: 1.0,
  shear: 0.36,
  lift: 0.55,
  swirl: 0.32,
  scattering: 1.0,
  haze: 1.0,
  quality: 1,
  mapWidth: 4096,
  mapWidthScreen: 2048,
  mapMsBudget: 0.4,
  mapMaxRows: 8,
  updateHz: 1,
  moveM: 25,
  originX: 0,
  originY: 900,
  originZ: 0,
  bounceGain: 0.35,
};
