/* groundArms.ts - the ground/grass experiment arms applied before the first
 * terrain material is built. App.ts calls `applyPreMaterialArms` once, early.
 * These set module-level state in render/terrain/terrainMaterial.ts (shader
 * defines and default-off uniforms) and bake the shell tip field, so they MUST
 * run before createTerrainMaterial. Extracted from App.ts to keep that file
 * under the structure_check line cap.
 * Inputs: the parsed `Config`. Outputs: module state consumed by the terrain
 * material; no return.
 * Invariant: every arm defaults off, so with no URL flags nothing here changes
 * the shipped look (flags-off golden byte-identical). */
import { createShellTexture } from '../render/tsl/shellTipField';
import { applyTrailUniforms } from '../render/terrain/trailUniforms';
import {
  setGroundCheap, setGroundCover, setGroundShell, setGroundTone, setGroundUnder, setTerrainDebugShaders
} from '../render/terrain/terrainMaterial';
import { COVER_V1 } from '../config/grass/coverArm';
import { UNDER_V1 } from '../config/grass/understory';
import { shellToneK, toneFor } from '../config/grass/tone';
import { applyPerfLookOverrides } from '../config/perfLook';
import { realOn } from '../config/realism';
import type { Config } from '../core/config';

/** Set the terrain debug variants and the ground shell / understory / cover /
 * shade arms from the parsed config. Call ONCE, before the first material. */
export function applyPreMaterialArms(config: Config): void {
  /* RL0.1 (planner 08:09, docs/realism/README.md 5): the realism mode is decided ONCE at
   * boot and never re-read, and the page says which one it is - the check CP0.1 names. It
   * lives here, not in App.ts, because App.ts is at the structure_check line cap and this
   * function already owns "apply what the URL armed before any material is built". */
  console.log(`[real] ${realOn() ? 'on' : 'off'}`);
  // the worn path of the armed habitat-lab plot (docs/G13_HABITAT.md 4 H2);
  // a no-op - count 0, shader adds 0.0 - whenever the lab is closed
  applyTrailUniforms();
  // terrain debug variants compile only when the URL asks for them
  setTerrainDebugShaders(config.debugView > 0 || config.off > 0 || config.wg2ab > 0);
  // the ship-level look switches (config/perfLook.ts): one block, read by the
  // grass and terrain materials when they are built, so a URL value is the only
  // thing that moves them. resScale/antialias stay on `Config` (the renderer is
  // built from it); the mirrors here keep the block complete for the shaders.
  applyPerfLookOverrides({
    resScale: config.res,
    antialias: config.gAA,
    bladeMaxWidthM: config.gMaxW,
    bladeMaxRatio: config.gMaxR,
    bladeMinPxScale: config.gMinPx,
    bladeRoundScale: config.gRound,
    bladeFoldScale: config.gFold,
    groundDetailM: config.gDetailM,
    hFovMaxDeg: config.hfov
  });
  // ground shell (`?gShell=1`, `?gFar=1`, `?gUnder=1`): bake its tip field
  // before the first terrain material; the far mode bakes blade strokes
  // instead of cones; `?gUnder` pulls the shell band under the near blades.
  // `?gNear` paints no ground (the shell band read copy-paste/lamp-lit).
  // `?gTone` is NOT in this condition: the floor-tone pull (line 42) is a
  // uniform-only arm, and gTone ships non-zero, so listing it here baked G_SHELL
  // and the tiled POM carpet into every ship build.
  // RP4 (planner 08:45): the real ground shell was tied to the clump-card hand-over
  // (CP2.10); with the cards deleted the shell runs only on the ?g* flags (pre-CP2.10).
  if (config.gShell > 0 || config.gFar > 0 || config.gUnder > 0)
    setGroundShell(createShellTexture(config.gFar > 0 || config.gUnder > 0),
      config.gUnder > 0 ? UNDER_V1.band : undefined,
      config.gTone > 0 ? shellToneK(config.gTone) : undefined);
  if (config.gUnder > 0)
    setGroundUnder([UNDER_V1.tipMix, UNDER_V1.gapMix, UNDER_V1.rangeM]);
  // grass-cover cost arm (`?gCover=1`, docs/G8_PERF.md L3): uniform-only, so it
  // costs nothing until the flag is on.
  if (config.gCover > 0)
    setGroundCover(COVER_V1.coverThresh, COVER_V1.nearM, COVER_V1.farM);
  // cheap-ground cost arm (`?gCheap=1`): inside the blade ring, a dense-sward
  // pixel is the stored floor colour only - prices the ground work the blades hide.
  if (config.gCheap > 0)
    setGroundCheap(COVER_V1.cheapRadiusM, COVER_V1.cheapCoverThresh);
  // floor tone pull (`?gTone`): the ground's bladeMeanCol gets the SAME albedo
  // pull the blades get, so the floor under the sward agrees with them
  // (docs/G9_SEAMLESS_GRASS.md item 1). `?gTone=0` -> (1,1,1) -> off, floor untouched.
  setGroundTone(config.gTone > 0 ? toneFor(config.gTone).bladePullK : null);
}
