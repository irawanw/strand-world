/* shaderPreload.ts - compile every program the world can draw BEFORE the
 * loading screen ends (CPU2,: "the loading screen ends
 * only after renderer.compileAsync(...) has finished for all materials").
 * Why: three compiles a program on its FIRST DRAW. The scatter buckets and
 * their materials exist once the assets land, but nothing draws them until
 * the camera streams cells - so on the old path the rock/bush/tree/palm
 * programs compiled DURING flight (one 1470 ms frame at t=2-4 s; the 11-02
 * trace counted 77 programs created after boot). `compileAsync` goes through
 * KHR_parallel_shader_compile when the driver offers it, so the compiles run
 * off the render thread while the loading screen is still up.
 * There are no shadow/depth variants to cover: the project never enables
 * `renderer.shadowMap`, so the main program is the only program per material.
 * Inputs: the live scene + camera + system list, AFTER every system `ready`
 * (the assets and materials must exist; `prewarm()` builds the draw buckets).
 * Outputs: a promise App.ready waits on, plus the program census for the log.
 * Invariants: draws nothing; runs once; a system whose meshes are built
 * lazily MUST implement System.prewarm or its program compiles mid-frame.
 * How to change safely: keep this after `Promise.all(systems.ready)`; a new
 * draw-kind with lazy meshes adds `prewarm`, nothing else.
 */
import type * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { System } from '../app/systems';

export interface PreloadReport {
  /** GL programs resident when the preload finished. */
  programs: number;
  /** wall ms the preload took (parallel compiles: usually < 1 s). */
  ms: number;
}

/** Build every lazily-created draw bucket, then compile the whole scene.
 * Resolves even if a `prewarm` throws (a broken kind must not hang `ready`;
 * the harness's console-error check catches the failure instead). */
export async function preloadShaders(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  systems: readonly System[]
): Promise<PreloadReport> {
  const t0 = performance.now();
  for (const s of systems) {
    try {
      s.prewarm?.();
    } catch (e: unknown) {
      console.warn(`[preload] ${s.name} prewarm failed:`, e);
    }
  }
  // compileAsync = compile() + wait on every material's program, using
  // KHR_parallel_shader_compile (three r186, three.module.js:17552).
  await renderer.compileAsync(scene, camera);
  /* ANGLE/Vulkan creates the BACKEND pipeline at the first DRAW, not at
   * compileAsync - measured 11-02 (cpu2_fix1/cpu2_nosea): with
   * `programsAfterBoot = 0` the flight still paid 450-1400 ms `three` frames
   * when the first cells packed and the first grass/tree draws happened.
   * So draw everything ONCE here, with the loading screen still up: every
   * mesh the world can ever show (the scatter/grass buckets carry one zero
   * record each, since ANGLE skips pipeline creation for 0-instance draws)
   * gets its pipeline built now. */
  const forced: THREE.Object3D[] = [];
  scene.traverse((o): void => {
    if ((o as THREE.Mesh).isMesh && !o.visible) {
      o.visible = true;
      forced.push(o);
    }
  });
  renderer.render(scene, camera);
  /* Systems whose FIRST real render is expensive (the sea: its offscreen
   * passes) run AFTER the forced draw: the passes re-render this same full
   * scene into their own render targets, and ANGLE keys a pipeline by
   * (program, attachments), so every scene program needs its offscreen
   * variant too (measured: `r:water` 833 ms on the first frame that drew the
   * passes against a populated scene, even with the passes prewarmed against
   * the empty boot scene). */
  for (const s of systems) {
    try {
      s.prewarmRender?.();
    } catch (e: unknown) {
      console.warn(`[preload] ${s.name} prewarmRender failed:`, e);
    }
  }
  for (const o of forced) o.visible = false;
  const report = { programs: renderer.info.programs?.length ?? 0, ms: performance.now() - t0 };
  console.info(`[preload] ${report.programs} programs compiled in ${report.ms.toFixed(0)} ms`);
  return report;
}

/** FIX B3: WebGPU compiles its WGSL pipeline on the FIRST DRAW, not at graph
 * construction. `terrain.farTemplateWarm` holds the idle no-bump terrain
 * material (used only when the camera is > 60 m above ground); compile it and
 * draw it once BEFORE ready resolves so crossing the altitude gate swaps an
 * already-built pipeline with zero hitch. */
export async function preloadGpuTemplate(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera
): Promise<void> {
  const t0 = performance.now();
  const warm = scene.getObjectByName('terrain.farTemplateWarm');
  if (!warm) return;
  /* Compile ONLY the warm mesh (scene passed as targetScene for its lights).
   * compileAsync(scene, ...) recompiled every material in the world (950k-record
   * impostor fields, grass, ...) and kept the loading screen up ~72 s on the 3060;
   * compileAsync builds the WebGPU pipeline itself, so no extra full render. */
  warm.visible = true;
  await renderer.compileAsync(warm, camera, scene);
  warm.visible = false;
  console.info(`[preload] far terrain template warmed in ${(performance.now() - t0).toFixed(0)} ms`);
}
