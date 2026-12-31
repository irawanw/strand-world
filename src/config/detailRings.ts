/* detailRings.ts - ONE view-detail distance, in metres, for terrain, grass and rocks
 * (the user's "everything full detail to 200 m, less at 200-400,
 * less again at 400-600").
 *
 * Purpose: the debug panel's old "terrain detail (lod k)" slider moved only the
 * quadtree split, and the visible relief is decided by the height-cut blend bands
 * (HEIGHT_V1.fullToMid* / midToLow*), which it never touched - so the slider looked
 * dead. Here one number `ringM` (R) sets every distance that decides detail:
 *   terrain mesh   1 m vertex step to R, 2 m to 2R, 4 m to 4R ... (LOD_V1.k = R/128;
 *                  quadtree rings must double - a node twice the size needs a ring
 *                  twice as wide, or neighbours differ by two levels and crack)
 *   THE RULE: "when you see rock the terrain must be seen in
 *   detail; when terrain is blur, no rock no grass" - so inside R everything is
 *   sharp and populated, the terrain blurs only over R..1.5R, and every prop has
 *   faded out by R:
 *   terrain relief full height to R, full->mid over R..1.5R, mid->low 1.5R..2.5R
 *   ground texture full tile + texture to R; over R..1.5R the tile grows to its far
 *                  scale and fades to the stored mean colour (zero fetches past
 *                  1.5R). Layer COUNT (4 -> 2 -> 1 by 0.45R) is a cost cut, not a
 *                  blur: the winning layer keeps its texture.
 *   grass / tufts  drawn to min(R, GRASS_BLADE_MAX_M), dissolving over the last 25 %
 *   rocks          drawn to R (fade 0.85R..R), simple model past 0.6R, pebbles 0.2R
 *   shrubs         mesh to 0.3R, baked card to R, LOD dissolve over 0.3R..0.4R
 *   trees          mesh to 0.4R, 8-view impostor to 4R (the far silhouette, so it
 *                  is the second deliberate exception to "no props past R")
 *   sea            the grid's FINE ring ladder to 0.5R (a coarse tail carries the rest,
 *                  baked at boot); the refraction/reflection passes run only near real
 *                  water, and an out-of-range sea mesh is not drawn at all
 * Inputs: R in metres. Outputs: mutates HEIGHT_V1, LOD_V1, GRASS_V1, SCATTER_V1 in
 * place (every reader takes them live, per frame) and the shared uniforms.
 * Invariants: the WORKER bakes keep the module defaults (they import the configs
 * without this file), so the defaults in those configs must equal ringsFor(200);
 * detailRings.test.ts asserts that. Bands nest: R <= 2R <= 3R.
 * How to change safely: change the ratios here only, then re-run the test and look
 * at the wide + vista + veg_walk shots. */
import { HEIGHT_V1, LOD_V1 } from './terrain';
import { GRASS_V1 } from './grass';
import { SCATTER_V1 } from './scatter';
import { SPLAT_V1 } from './splat';
import { WATER_V1 } from './water';

export const DETAIL_RINGS = { ringM: 200 };
/** The hard ceiling on real blades and tufts, metres. Raised 80 -> 100 so the
 * hillside keeps real blades to the distance the review's "bare green felt"
 * complaint reaches - past it the ground carries the colour with the
 * under-grass tint PLUS a streak normal and a yellow sheen, so the felt at
 * least catches light like a mown slope.
 * Blades are the ONE prop that must NOT reach R: a blade at 100 m is under a
 * pixel wide, and the tier ladder's far ring must never out-draw the near rings.
 * The rule "props <= first blur" still holds - the cap only ever pulls a
 * distance IN. */
export const GRASS_BLADE_MAX_M = 100;

/** PT.10h ARM B: `?gFar=<m>` raises the blade ceiling for the session (a bench
 * arm trading the ?gThin budget for distance; blades never get wider).
 * Default = GRASS_BLADE_MAX_M; ringsFor reads the live value. */
let grassBladeMaxM = GRASS_BLADE_MAX_M;
export function setGrassBladeMaxM(m: number): void {
  grassBladeMaxM = Math.max(1, m);
}
export function grassBladeMaxMNow(): number {
  return grassBladeMaxM;
}

export interface RingDistances {
  lodK: number;
  fullToMidNearM: number;
  fullToMidFarM: number;
  midToLowNearM: number;
  midToLowFarM: number;
  grassFarM: number;
  grassFadeM: number;
  rockLodM: number;
  rockDrawM: number;
  rockFadeM: number;
  rockCrumbM: number;
  /** Shrubs: the generated shrub is ~1 200 triangles (400 leaf quads + twigs). At
   * 60 m a 1.5 m shrub is ~22 px tall at 1080p, which is exactly where those quads
   * stop paying for themselves - the far band held 91% of the shrubs and 65% of the
   * frame's triangles.
   * So the mesh hands over to its own baked 2-quad cross card at `bushLodM` and the
   * card carries it to R, fading over the last `bushFadeM`. Both forms are packed in
   * `[bushLodM, bushLodM + bushLodCrossfadeM]` and dither against each other, so the
   * hand-over is a dissolve and not a pop. */
  bushLodM: number;
  bushLodCrossfadeM: number;
  bushDrawM: number;
  bushFadeM: number;
  bushCrumbM: number;
  /** Trees: the mesh is only worth its triangles close up, so it hands over
   * at 0.4R and the impostor carries the tree out to 2 km whatever the ring is
   * (TERRAIN_GUIDE 15 "trees 0-2 km, impostors past ~300 m"; the fix:
   * 4R = 800 m left the far slopes of `veg_grove_far` bare). Past the point where
   * the instance cap runs out the field simply thins, nearest-first, so a bigger
   * draw radius costs nothing where the world is open. `treeCrumbM` is where a
   * tree too thin to read stops being packed. */
  treeLodM: number;
  treeDrawM: number;
  treeFadeM: number;
  treeCrumbM: number;
  /** The sea. `seaWaveOuterM` is where the sea grid's fine
   * ring ladder ends and its coarse tail starts - 0.5 R, because a wave out there is
   * under a pixel - and `seaPassRangeM` how near real water must be for the refraction
   * and planar-reflection passes to run at all. DEVIATION for the passes: the agreed * 0.5 R (100 m) would switch the sea's optics off while the water is still plainly
   * readable (the mirror reads to ~200 m, see render/water/sceneBuffers.ts), so this is
   * R; the inland saving it was meant for is unaffected - the poses that motivated it
   * sit 6 km from the coast. */
  seaWaveOuterM: number;
  seaPassRangeM: number;
  layersNearM: number;
  layersMidM: number;
  layersOutM: number;
  avgFromM: number;
  avgToM: number;
  farScaleToM: number;
}

/** Every detail distance for a ring of R metres. */
export function ringsFor(ringM: number): RingDistances {
  return {
    // k < 1 lets neighbours differ by two levels; past 2.5 (1 m vertices to 320 m)
    // the fine tiles never finish streaming (detail=800 timed out the wide shot) and
    // the coarse parents stay on screen - the slider looked dead at its top end.
    lodK: Math.min(2.5, Math.max(1, ringM / 128)),
    fullToMidNearM: ringM,
    fullToMidFarM: 1.5 * ringM,
    midToLowNearM: 1.5 * ringM,
    midToLowFarM: 2.5 * ringM,
    grassFarM: Math.min(ringM, grassBladeMaxMNow()),
    grassFadeM: 0.25 * Math.min(ringM, grassBladeMaxMNow()),
    rockLodM: 0.6 * ringM,
    rockDrawM: ringM,
    rockFadeM: 0.15 * ringM,
    rockCrumbM: 0.2 * ringM,
    /* the shrub mesh used to run to ringM (`lodM == drawM`),
     * which made it the most expensive thing in the frame. It now hands over at
     * 0.3 ringM - a shrub there is ~22 px tall, and the card is a baked picture of that
     * same mesh, shot from its two sides - and the card runs to ringM. */
    bushLodM: 0.3 * ringM,
    bushLodCrossfadeM: 0.1 * ringM,
    bushDrawM: ringM,
    bushFadeM: 0.3 * ringM,
    bushCrumbM: 0.2 * ringM,
    treeLodM: 0.4 * ringM,
    treeDrawM: Math.max(4 * ringM, 2000),
    /* 0.2 ringM (was 0.75 ringM): inside this band a tree is drawn TWICE (mesh + billboard,
     * the V1b crossfade), so the band is paid for in mesh triangles; V1b2 cut it to
     * 40 m at ringM = 200 once the mip-aware alpha cut removed the need for a wide one. */
    treeFadeM: 0.2 * ringM,
    treeCrumbM: 0.6 * ringM,
    seaWaveOuterM: 0.5 * ringM,
    seaPassRangeM: ringM,
    layersNearM: 0.25 * ringM,
    layersMidM: 0.35 * ringM,
    layersOutM: 0.45 * ringM,
    avgFromM: ringM,
    avgToM: 1.5 * ringM,
    farScaleToM: 1.5 * ringM
  };
}

/** Writes R's distances into the live configs, then `sync` (render/terrain/
 * cutsUniform.ts syncDetailUniforms, when the renderer exists) copies them into
 * the shared uniforms. */
export function applyDetailRings(ringM: number, sync?: () => void): void {
  const r = ringsFor(ringM);
  DETAIL_RINGS.ringM = ringM;
  LOD_V1.k = r.lodK;
  HEIGHT_V1.fullToMidNearM = r.fullToMidNearM;
  HEIGHT_V1.fullToMidFarM = r.fullToMidFarM;
  HEIGHT_V1.midToLowNearM = r.midToLowNearM;
  HEIGHT_V1.midToLowFarM = r.midToLowFarM;
  for (const kind of [GRASS_V1.grass, GRASS_V1.moss]) {
    kind.farM = r.grassFarM;
    kind.fadeM = r.grassFadeM;
  }
  SCATTER_V1.rock.lodM = r.rockLodM;
  SCATTER_V1.rock.drawM = r.rockDrawM;
  SCATTER_V1.rock.fadeM = r.rockFadeM;
  SCATTER_V1.rock.crumbCutoffM = r.rockCrumbM;
  SCATTER_V1.bush.lodM = r.bushLodM;
  SCATTER_V1.bush.lodCrossfadeM = r.bushLodCrossfadeM;
  SCATTER_V1.bush.drawM = r.bushDrawM;
  SCATTER_V1.bush.fadeM = r.bushFadeM;
  SCATTER_V1.bush.crumbCutoffM = r.bushCrumbM;
  SCATTER_V1.tree.lodM = r.treeLodM;
  SCATTER_V1.tree.drawM = r.treeDrawM;
  SCATTER_V1.tree.fadeM = r.treeFadeM;
  SCATTER_V1.tree.crumbCutoffM = r.treeCrumbM;
  const g = SPLAT_V1.render;
  g.layersNearM = r.layersNearM;
  g.layersMidM = r.layersMidM;
  g.layersOutM = r.layersOutM;
  g.avgFromM = r.avgFromM;
  g.avgToM = r.avgToM;
  g.farScaleToM = r.farScaleToM;
  // The sea. `waveOuterM` is baked into the vertices, so waterSurface reads it
  // ONCE at boot and only `passesRangeM` follows the slider live.
  WATER_V1.grid.waveOuterM = r.seaWaveOuterM;
  WATER_V1.passesRangeM = r.seaPassRangeM;
  sync?.();
}
