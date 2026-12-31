/* habitatRockIndex.ts - hand the habitat lab a distance-to-rock field built from
 * the SAME stones the world plants (docs/G13_HABITAT.md 4 H4).
 *
 * Purpose: the rock skirt (world/habitat/skirt.ts) is only honest if the ring it
 * draws sits around the boulders the player can walk to. So the lab does not get
 * a second placement rule or a hand-placed prop: this builds a `CellScatter` for
 * the rock kind exactly the way `vegStreamSystem.ts` builds its own - same seed,
 * same DEM, same `MaterialFields`, same `SCATTER_V1.rock` - and hands the result
 * to `setHabitatRockField`.
 *
 * Inputs: `SystemDeps` (seed + the DEM map, if any) at rock-system construction.
 * Outputs: one call to `setHabitatRockField`, the two `U.uSkirt*` gains, and a
 * 0.5 m ring window bound to `U.uSkirtMask` - or nothing at all when the lab is
 * closed, which is the whole point: an unarmed build never runs a line of this.
 *
 * Invariants:
 * - inert unless `habitatLabOn()`; the shipped world pays nothing,
 * - the nominal model list is a stand-in, not a guess about content: `generateCell`
 *   draws ONE rng number for the model pick, so the count and the sizes cannot
 *   move a placement (they feed the sink depth and the crumb floor only). One
 *   model of a rock's own size therefore places rocks exactly where the game does,
 * - the height field is built the same way the rock system builds its own, so the
 *   index and the renderer cannot disagree about where a rock's foot is,
 * - the GPU's ring window (rockSkirtMask.ts) is refilled ONLY from the rock
 *   system's rebuild hook and only once the camera has walked out of the middle
 *   half of it, so standing still costs nothing and an unarmed build pays no
 *   frame work at all. The mask is 4 KB and lives for the page: the lab is a dev
 *   tool, not a runtime feature.
 *
 * How to change safely: if `generateCell` ever reads a model size BEFORE it picks
 * the next position, this stand-in stops being exact - re-read that function, then
 * pass the real manifest sizes here (the rock system has them once the assets
 * land). `reachM` must stay at least the composition's `ringMaxM`, and so must the
 * mask's window, or the ring is cut off at the edge of what the index will answer. */
import { HABITAT_ASSETS_V1, type HabitatAsset, type HabitatSlot } from '../../config/habitat/assets';
import { habitatRockFoot } from '../../config/habitat/labLayerScore';
import { ROCK_MODELS, type RockModelSize } from '../../config/habitat/rockModels';
import { SCATTER_V1 } from '../../config/scatter';
import { WATER_V1 } from '../../config/water';
import {
  habitatLabComposition,
  habitatLabOn,
  habitatLabSkirt,
  habitatSkirtGains,
  setHabitatRockField
} from '../../config/habitatLab';
import { createHeightField } from '../../world/height/createField';
import { MaterialFields } from '../../world/materials/fields';
import { createRockScatter } from '../../world/scatter/flora';
import { createRockIndex } from '../../world/scatter/rockIndex';
import type { ModelSize } from '../../world/scatter/scatter';
import type { SystemDeps } from '../../app/systemDeps';
import { U } from '../shared/uniforms';
import { RockSkirtMask } from './rockSkirtMask';

/** The sizes the lab packs its rocks with.
 *
 * R2b (planner 01:17) replaced the old single stand-in model with the manifest's
 * OWN list, because the foot ring has to start at the stone's real edge: an
 * instance's model index only means something if the index list is the same list
 * the renderer picks meshes from. `generateCell` draws one rng number for the
 * model pick whatever the count is, so the placements do not move; what changes
 * is that each rock now carries the model the game would have given it, and
 * therefore its footprint radius. */
/** The asset slot's model list as scatter sizes: a footprint radius is half an
 * across-measure, and the two must come from the same row. */
function labRockSizes(models: readonly RockModelSize[]): readonly ModelSize[] {
  return models.map((m) => ({ heightM: m.heightM, acrossM: m.radiusM + m.radiusM }));
}

/** The ring window the ground and the blades read; null until the lab arms it. */
let skirtMask: RockSkirtMask | null = null;

/** Called once, from `createScatterSystem`. No-op with the lab closed. */
export function armHabitatRockIndex(deps: SystemDeps): void {
  if (!habitatLabOn()) return;
  const comp = habitatLabComposition();
  const foot = habitatRockFoot(comp?.rockSkirt.rockSlot ?? '');
  /* the index must reach the WIDER of the two rings or one of them gets a hard
   * border at the edge of what the index will answer */
  const ringMaxM = Math.max(comp?.rockSkirt.ringMaxM ?? 0, foot?.ringM ?? 0);
  if (ringMaxM <= 0) return;
  const seed = deps.config.seed;
  const height = createHeightField(seed, deps.dem?.map ?? null);
  const probe = {
    height,
    fields: new MaterialFields(seed, height),
    seaLevelM: WATER_V1.seaLevelM
  };
  const cfg = SCATTER_V1.rock;
  /* R2b (planner 01:17): the ring is stated from the stone's EDGE, so the index
   * needs a footprint - and it needs the RIGHT one, per model, which is why this
   * file now packs with the asset slot's own model list instead of a stand-in.
   * `generateCell` draws one rng number for the model pick whatever the count, so
   * the placements do not move; each rock simply carries the model the renderer
   * would have given it, and therefore its radius. The reach grows by the widest
   * footprint a cell box could otherwise hide. */
  const slot = (comp?.rockSkirt.rockSlot ?? '') as HabitatSlot;
  const asset: HabitatAsset | undefined = HABITAT_ASSETS_V1[slot];
  const models = asset?.models ?? ROCK_MODELS;
  const radii = models.map((m) => m.radiusM);
  const scatter = createRockScatter(seed, models.length, labRockSizes(models), probe, cfg);
  setHabitatRockField(
    createRockIndex(scatter, {
      cellM: cfg.cellM,
      maxPerCell: cfg.maxPerCell,
      reachM: ringMaxM + Math.max(...radii, 0) * cfg.scaleMax,
      radiiM: radii,
      scaleMax: cfg.scaleMax
    })
  );
  skirtMask = new RockSkirtMask();
  U.uSkirtMask.value = skirtMask.texture;
  const gains = habitatSkirtGains();
  U.uSkirtRaise.value = gains.raise;
  U.uSkirtSoil.value = gains.soil;
  if (foot) {
    U.uSkirtLean.value = foot.leanFrac;
    U.uSkirtShade.value = foot.shadeFrac;
    U.uSkirtDirt.value = foot.dirtFrac;
    U.uSkirtDirtTint.value.set(foot.tint[0], foot.tint[1], foot.tint[2]);
    U.uSkirtTuck.value = foot.tuckFrac;
  }
}

/** R2d (planner 02:35): what the ring actually holds, for `__STRAND.skirtProbe()`
 * - the window it is anchored to and the brightest byte in each channel. A mask
 * that was never filled reads 0/0, which separates "no bytes" from "bytes the
 * shader cannot see". */
export function habitatSkirtDebug(): {
  armed: boolean;
  originX: number;
  originZ: number;
  sizeM: number;
  maxR: number;
  maxG: number;
  channels: number;
} | null {
  const mask = skirtMask;
  if (!mask) return null;
  let maxR = 0;
  let maxG = 0;
  for (let i = 0; i < mask.data.length; i += mask.channels) {
    const r = mask.data[i] ?? 0;
    const g = mask.data[i + 1] ?? 0;
    if (r > maxR) maxR = r;
    if (g > maxG) maxG = g;
  }
  return {
    armed: true,
    originX: mask.originX,
    originZ: mask.originZ,
    sizeM: mask.sizeM,
    maxR,
    maxG,
    channels: mask.channels
  };
}

/** Slide the ring window with the camera. Called from the rock system's rebuild
 * hook - which fires when the streamed cells change, i.e. when the camera has
 * actually moved - so this is not per-frame work, and with the lab closed the
 * mask is null and the call is one test. */
export function updateHabitatSkirtMask(camX: number, camZ: number): void {
  const mask = skirtMask;
  if (!mask) return;
  /* R2c (planner 01:53): the window uniform is written on EVERY frame the camera
   * reaches here, BEFORE any test about refilling. It used to live inside the
   * refill branch, so a mask that had never needed a reanchor - or one armed
   * after the first frame - left `uSkirtWin` at its default (0,0,32): the shader
   * then sampled a window 1800 m away from the camera and the ring multiplied by
   * nothing, however good the bytes were. The caller (`cellStream.update`) calls
   * this hook every frame, so this is a vector write, not a fill. */
  U.uSkirtWin.value.set(mask.originX, mask.originZ, mask.sizeM);
  const shape = habitatLabSkirt();
  /* the cheap distance test: `needsReanchor` is four comparisons against the
   * window's own bounds shrunk by a quarter of its width (MASK_SIZE_M / 4 in
   * `render/shared/maskWindow.ts`), so a camera standing still costs nothing and
   * a camera that has drifted to the window's edge slides the whole window with
   * it - in the game as much as on the bench, which is why this is at the source
   * and not in the harness. */
  if (!shape || !mask.needsReanchor(camX, camZ)) return;
  mask.reanchor(camX, camZ);
  const foot = habitatRockFoot(habitatLabComposition()?.rockSkirt.rockSlot ?? '');
  /* the foot ring is measured from the stone's EDGE - the index now answers edge
   * distance - so it starts at 0 and runs out over `footRingM` (planner 01:17),
   * with a ragged outer border rather than a compass stroke. */
  mask.fill(
    shape,
    foot ? { ringMinM: 0, ringMaxM: foot.ringM, jitterFrac: foot.jitterFrac, breakFrac: foot.breakFrac } : undefined
  );
  U.uSkirtWin.value.set(mask.originX, mask.originZ, mask.sizeM);
  mask.upload();
}
