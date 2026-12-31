/* waterSurface.ts - the sea: the displaced wave surface at the sea line, shaded by
 * a real FFT ocean.
 * Purpose: every basin where H < WATER_V1.seaLevelM must read as water instead
 * of a salt pan. Per the guide the depth look is NOT here - terrain.frag
 * paints the BED (it knows its own world Y), so this pass is only the surface:
 * a Fresnel mirror of the analytic sky, a wind-roughened glint and the simulated
 * wave normal (shaders/water.frag.glsl).
 * Structure: this file owns the mesh, the two grids and the per-frame step.
 * The uniform bag is ./seaUniforms.ts, the boot-time resources (sim, fields,
 * grids, buffers) are ./seaResources.ts, the config -> uniforms copy is
 * ./seaConfigSync.ts, the harness depth readback is ./seaDepthProbe.ts, and the
 * two offscreen passes run in ./seaPassRunner.ts.
 * Inputs: the camera (the quad follows it), the renderer + world seed (the FFT
 * simulation renders into its own targets on it), params (this system writes
 * `params.ocean`, the sea state `__STRAND.info()` shows), WATER_V1 (GUI-live) and
 * the wind slots of U (uWindDir/uWindSpeed/uGust) that render/wind.ts writes each
 * frame. It OWNS seven other slots of U - uSeaLevel, uWaterDeep, uWaterAbsorb and
 * uBedLight (the bed tint), plus uCaustics/uCausticsDeep/uCausticGain (the seabed's
 * light net) - and writes them every frame, the same one-writer pattern as the light
 * rig, so the terrain's bed can never disagree with the sea above it.
 * Outputs: one draw call for the surface plus the simulation's passes (one
 * spectrum bake on demand, one copy per cascade per update, one temporal blend);
 * transparent, depthWrite false, renderOrder 1 (three.js runs the transparent
 * pass after every opaque mesh, so the bed is already in the buffer when this
 * blends over it).
 * The seabed's light net is drawn by `render/water/caustics.ts`: the 12 m
 * cascade's slopes refracted onto three depth slices, which terrain.frag multiplies
 * into the DIRECT sun wherever the ground is under the sea line. Three small draws
 * of its own, outside the water pass, and the only thing the terrain now asks of
 * the sea beyond the body tint.
 * Waves: the state is a band-limited JONSWAP sea from the vendored FFT simulator
 * (`third_party/ultra-water/OceanSim.ts`, wrapped by `render/water/oceanSim.ts`):
 * four cascades of 256^2 slope/displacement texture pairs - 600 m swell, 85 m wind
 * sea, 12 m chop, 2.1 m capillary, a 300 s seamless loop - tiled at their own
 * length and summed in the fragment shader. The geometry carries the displacement
 * and the normal is the real simulated slope, which is what makes chop read as
 * chop instead of a striped gradient. Each cascade's mip chain is its own
 * band-limit and the alpha channels carry the squared slope, so the shader can
 * measure what the mips dropped and widen the sun glint by exactly that much: the
 * far sea becomes a rough mirror instead of moire, and no `fwidth` fade or
 * distance clamp is left in this file.
 * Model: the camera-centred POLAR GRID ported from the reference
 * (`third_party/ultra-water/OceanSurface.ts`): geometric ring radii so cells stay
 * square and screen density stays ~constant, 3 km of wave mesh, then one flat skirt
 * ring at 60 km that closes the horizon. The grid is re-centred in the VERTEX SHADER
 * by `cameraPosition.xz`, so its world matrix is identity and the wave phase - a
 * function of world XZ - cannot swim when the camera moves. Above
 * `grid.coarseFromM` the half-density grid is swapped in: from 60 m up the waves are
 * sub-pixel and the vertices are better spent elsewhere.
 * Invariants: the MEAN displaced height is still exactly `uSeaLevel` (the FFT field is
 * zero-mean), so the waterline does not climb the beach; the displacement is
 * band-limited to the local vertex spacing (`uCellStep`), and `cascadeDamp` fades it
 * out in the shallows and on land, which are the two mechanisms that keep a 300 m
 * swell from swimming over the sand. The depth it needs comes from
 * `world/depth/depthField.ts` via a worker (`workers/depthJob.ts`) - this file never
 * samples the height field on the render thread. Correctness against the bed is still
 * the depth test (land above the water line occludes the surface). `frustumCulled` is
 * off: the bounds of a camera-centred grid are meaningless. The wind scales the chop
 * cascades and the glint roughness only; it never moves the sea line.
 * How to change safely: per-body water must sit behind the same System
 * interface. Keep the four U slots so terrain.frag's bed blend survives the swap,
 * and keep the shader-side re-centring or the far shore starts swimming with the
 * player. */
import * as THREE from 'three';
import { createWaterMaterialTsl, setSlopeArrayTexture, syncWaterTsl } from './waterMaterialTsl';
import { WATER_V1 } from '../../config/water';
import { WIND_V1 } from '../../config/wind';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import { U } from '../shared/uniforms';
import { urlParam } from '../../core/urlQuery';
import { resolveGlsl } from '../shared/glslIncludes';
import { syncSeaConfig, type SeaViewState } from './seaConfigSync';
import { registerSeaTexture } from './seaParity';
import { probeSeaDepth } from './seaDepthProbe';
import { createSeaPassRunner } from './seaPassRunner';
import { SeaOcclusion, staleVerdict, type SeaOcclusionHandle } from './seaOcclusion';
import { SeaOcclusionWebGpu } from './seaOcclusionWebGpu';
import { registerSeaDraw } from './seaParity';
import type { WebGPURenderer } from 'three/webgpu';
import { createSeaResources, makeSeaView } from './seaResources';
import { cellStep } from '../../third_party/ultra-water/OceanSurface';
import type { DemSource } from '../../world/dem/demMap';
import type { GpuPassTimer } from '../../debug/gpuTimer';
import vertSrc from '../../shaders/water.vert.glsl?raw';
import fragSrc from '../../shaders/water.frag.glsl?raw';

const VERT = resolveGlsl(vertSrc);
const FRAG = resolveGlsl(fragSrc);

/** The sea surface system: the camera-centred wave grid, the CPU depth window
 * that damps it in the shallows, and the FFT sea state behind both
 * (`./oceanSim.ts`), plus the shore maps and the reflections. */
const webgpuDumpOn = (): boolean => urlParam('debug') !== null;

class WaterSurfaceSystem implements System {
  readonly name = 'water';
  /** The sea prices its own passes, so App leaves `render()` unwrapped. */
  readonly benchSelfTimed = true;

  private readonly sim;
  private readonly caustics;
  private readonly grids: [THREE.BufferGeometry, THREE.BufferGeometry];
  private readonly depth;
  private readonly shore;
  private readonly worldDepth;
  private readonly buffers;
  private readonly u;
  private readonly mat: THREE.Material;
  private readonly mesh: THREE.Mesh;
  private readonly gpu;
  private readonly angular;
  private readonly foamTex;
  private readonly view: SeaViewState;
  private readonly configDeps;
  private readonly passRunner;
  /** L1(b): occlusion proof that no sea pixel is on screen (one frame late). */
  private readonly occlusion: SeaOcclusionHandle;
  /** The last occlusion verdict, for the pass gate and `benchHide`. */
  private seaProvenHidden = false;
  /** Time accumulated while hidden, paid out at the slow tick. */
  private hiddenT = 0;
  /** True while the bench prices the frame with the sea SURFACE out of the
   * scene draw; the sim and the offscreen passes keep running. */
  private hidden = false;
  /** The camera view the current proven-hidden verdict was proved for, and
   * its age in seconds: the stale check (`staleHidden`) re-arms when this
   * view is no longer the live one (11-06 stuck-sea repro). */
  private readonly hiddenCam = new THREE.Vector3();
  private readonly hiddenFwd = new THREE.Vector3();
  private hiddenAgeS = 0;
  private readonly tmpFwd = new THREE.Vector3();
  private slopeArray: THREE.DataArrayTexture | null = null;
  private slopeCopiedAt = -1;
  private slopeLevels = 0;
  private slopeMipsChecked = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly renderer: THREE.WebGLRenderer | WebGPURenderer,
    seed: number,
    params: Params,
    dem: DemSource | null = null,
    /** App's GPU segment timer; when present the sea reports its own passes
     * (`sea.sim`, `sea.shore`, `sea.caustics`, `sea.refract`, `sea.reflect`)
     * instead of one opaque `r:water` row. */
    gpu: GpuPassTimer | null = null,
    /** W3: the surface material backend. The CPU passes are identical. */
    backend: 'webgl' | 'webgpu' = 'webgl'
  ) {
    this.gpu = gpu;
    const res = createSeaResources(renderer, seed, dem, backend);
    this.sim = res.sim;
    this.caustics = res.caustics;
    this.angular = res.angular;
    this.grids = res.grids;
    this.depth = res.depth;
    this.shore = res.shore;
    this.worldDepth = res.worldDepth;
    this.buffers = res.buffers;
    this.foamTex = res.foamTex;
    this.u = res.u;
    // `?reflflip=0` is the A/B escape for the S1 seam gate: it restores the old
    // row order without rebuilding, so both arms of a pair share one build.
    const flip = urlParam('reflflip');
    this.u.uReflFlipV.value = (flip === null ? (backend === 'webgpu' ? 1 : 0) : Number(flip) !== 0) ? 1 : 0;
    if (backend === 'webgpu') {
      const N = 256, LAYERS = 4, LEVELS = Math.floor(Math.log2(N)) + 1;
      const arr = new THREE.DataArrayTexture(new Uint16Array(N * N * LAYERS * 4), N, N, LAYERS);
      arr.type = THREE.HalfFloatType;
      arr.format = THREE.RGBAFormat;
      arr.minFilter = THREE.LinearMipmapLinearFilter;
      arr.magFilter = THREE.LinearFilter;
      arr.wrapS = THREE.RepeatWrapping;
      arr.wrapT = THREE.RepeatWrapping;
      arr.anisotropy = (renderer as WebGPURenderer).getMaxAnisotropy();
      arr.generateMipmaps = true; // allocation only: Textures.js sizes the chain from it
      arr.needsUpdate = true;
      (renderer as WebGPURenderer).initTexture(arr);
      // P1: WebGPUBackend.js regenerates ALL array layers' mips after EVERY level-0
      // copyTextureToTexture when generateMipmaps is on (WebGPUTexturePassUtils loops
      // the layers), so our per-cascade loop rebuilt the chain from a mix of this
      // frame's and last frame's mip0 -> coarse, blocky slope filtering. The copy loop
      // fills every level itself, so nothing may regenerate after init.
      arr.generateMipmaps = false;
      this.slopeArray = arr;
      registerSeaTexture('texArray', arr);
      setSlopeArrayTexture(arr);
      this.slopeLevels = LEVELS;
    }
    this.mat = backend === 'webgpu'
      ? createWaterMaterialTsl(this.u as unknown as Record<string, { value: unknown }>)
      : new THREE.ShaderMaterial({
          name: 'sea.surface',
          vertexShader: VERT,
          fragmentShader: FRAG,
          uniforms: this.u as unknown as Record<string, THREE.IUniform>,
          transparent: true,
          depthWrite: false, // the bed must stay visible under a shallow shelf
          side: THREE.DoubleSide // a camera below the surface still sees water
        });

    this.mesh = new THREE.Mesh(this.grids[0]!, this.mat);
    this.mesh.renderOrder = 1; // after the opaque terrain, before any later overlay
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    scene.add(this.mesh);

    this.view = makeSeaView(this.grids);
    this.configDeps = { u: this.u, sim: this.sim, depth: this.depth, shore: this.shore, buffers: this.buffers, params, view: this.view };
    // Published at construction too - the terrain system updates before this
    // one, so frame 1 would otherwise tint the bed with the U defaults.
    syncSeaConfig(this.configDeps);
    this.occlusion = backend === 'webgpu'
      ? new SeaOcclusionWebGpu(renderer as WebGPURenderer, this.mesh)
      : new SeaOcclusion((renderer as THREE.WebGLRenderer).getContext() as WebGL2RenderingContext, this.mesh);
    this.passRunner = createSeaPassRunner({
      renderer,
      scene,
      camera,
      buffers: this.buffers,
      u: this.u,
      gpu,
      worldDepth: this.worldDepth,
      selfMesh: this.mesh,
      seaHidden: (): boolean => this.seaProvenHidden
    });
    // Harness-only: with ?seaOnly=sim the frame's offscreen passes are skipped.
    // prewarm() renders BOTH buffers (no pass alternation) for the O5 dump.
    for (const name of ['sceneTarget', 'sceneDepth', 'reflTarget'])
      registerSeaDraw(name, () => this.passRunner.prewarm());
  }

  benchHide(hide: boolean): void {
    this.hidden = hide;
    this.mesh.visible = !hide && WATER_V1.enabled && this.view.seaInRange && !this.seaProvenHidden;
  }

  /** Debug readback of the sea's depth field for the lens-patch hunt;
   * harness/debug only (`__STRAND.seaProbe`), no per-frame cost. */
  depthProbe(x: number, z: number): ReturnType<typeof probeSeaDepth> {
    return probeSeaDepth(this.u, this.depth.info().bakes, this.worldDepth.info().bakes, x, z);
  }

  /** Sim time banked by the fixed steps since the last rendered frame. */
  private pendingDt = 0;

  /** Fixed-step hook: only BANKS the time. Below 60 fps the loop runs 2-3 catch-up steps
   * per rendered frame, and each used to run the whole sea step (FFT, slope-array copies,
   * caustics, shore) - every result but the last was never drawn (fastshot profile 12-13:
   * ~9 % of the main thread). `render()` steps once with the summed dt. */
  update(dt: number): void {
    this.pendingDt += dt;
  }

  /** The two offscreen passes, before App composes the frame: App calls every
   * system's render() and only then its own renderer.render, so the buffers
   * hold THIS frame's opaque scene when water.frag samples them. */
  render(): void {
    if (this.pendingDt > 0) {
      const t0 = performance.now();
      this.step(this.pendingDt);
      this.pendingDt = 0;
      this.view.updateMs += (performance.now() - t0 - this.view.updateMs) * 0.02;
    }
    if (urlParam('seaOnly') === 'sim') return;
    this.passRunner.renderFrame();
    // the main scene draw follows (App renders after every system's render());
    // only THAT draw of the mesh may carry the occlusion query
    this.occlusion.arm();
  }

  /** Pay the sea's one-time boot costs behind the loading screen instead of on
   * the first frame that sees water. The normal `render()` recomputes every
   * flag from scratch next frame, so forcing them ON once cannot leak state. */
  prewarmRender(): void {
    if (!WATER_V1.enabled) return;
    if (urlParam('seaOnly') !== 'sim') this.passRunner.prewarm();
    this.sim.update(1 / 60);
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    for (const g of this.grids) g.dispose();
    this.mat.dispose();
    this.depth.dispose();
    this.shore.dispose();
    this.worldDepth.dispose();
    this.occlusion.dispose();
    this.sim.dispose();
    this.caustics.dispose();
    this.buffers.dispose();
    this.foamTex.dispose();
  }

  private step(dt: number): void {
    syncSeaConfig(this.configDeps);
    syncWaterTsl();
    this.stepShore(dt);
    // `?sea=0` (config/water.ts): skip the sea's OWN work only. The shared
    // slots above are already written, so terrain.frag's bed tint is identical
    // either way and a bench A/B measures exactly the quad plus the FFT
    // pipeline.
    if (!WATER_V1.enabled) {
      this.sim.state.windMps = WIND_V1.speedMps;
      this.sim.state.windDirDeg = WIND_V1.dirDeg;
      this.mesh.visible = false;
      return;
    }
    // The sea is a camera-centred plane with a 60 km skirt and the heaviest
    // fragment shader in the project, and inland it drew every frame anyway -
    // almost all of it depth-rejected UNDER the ground, so the shading was
    // thrown away. Water exists only where the ground is below `seaLevelM`,
    // which is exactly what the baked world-depth lattice answers (to one 32 m
    // cell, cached per cell). Past `grid.cullRangeM` of any water the mesh is
    // off; the sim and the shore fields keep running, because a frozen wave
    // field would pop the moment the coast appears. The world border counts as
    // water within `edgeKeepM`: past the edge of the world there is no terrain
    // either, so the sea plane IS the horizon (that is what the `terrain_edge`
    // pose looks at), and `cullRangeM` alone would erase it.
    this.view.seaInRange = this.worldDepth.hasWaterNear(
      this.camera.position.x,
      this.camera.position.z,
      WATER_V1.grid.cullRangeM,
      WATER_V1.grid.edgeKeepM
    );
    // L1(b): near water but behind a hill, every fragment of the mesh used to
    // die under the ground - the query proves that one frame late, and while
    // it holds, the mesh, both offscreen passes and the full-rate sim/caustics
    // stand down. Leaving water range re-arms the verdict (a sticky "hidden"
    // must never follow the camera onto a new coast).
    // A proven-hidden verdict belongs to the view that proved it: a hidden
    // mesh draws no query, so the verdict can never refresh itself (user
    // 11-06: look down into grass, look back up - the sea stayed gone).
    // Re-arm BEFORE reading the verdict so the mesh draws THIS frame.
    if (this.seaProvenHidden && this.staleHidden()) this.occlusion.reset();
    const occluded = !this.occlusion.visible();
    if (!this.view.seaInRange) this.occlusion.reset();
    if (occluded) this.trackHidden(dt);
    this.seaProvenHidden = occluded;
    this.mesh.visible = !this.hidden && this.view.seaInRange && !occluded;
    // X10SEA_R3 cost arm: `?seahide=1` skips only the SURFACE draw (sim, shore and
    // both offscreen passes keep running), so "the mesh's own GPU cost" separates
    // from "the sea system's". Debug only.
    if (urlParam('seahide') === '1') this.mesh.visible = false;
    if (this.mesh.visible) {
      this.hiddenT = 0;
      this.stepSim(dt);
      this.stepCaustics();
    } else {
      // slow tick: the wave phase keeps time (a frozen field would pop the
      // moment the coast reappears) at `slowTickS` intervals instead of 60 Hz
      this.hiddenT += dt;
      if (this.hiddenT >= WATER_V1.hidden.slowTickS) {
        this.stepSim(this.hiddenT);
        this.stepCaustics();
        this.hiddenT = 0;
      }
    }
    this.stepGrid();
    // The depth window follows the camera, off-thread; the uniforms keep
    // pointing at the bytes that ARE loaded until a newer window lands.
    this.depth.update(this.camera.position.x, this.camera.position.z, WATER_V1.seaLevelM);
  }

  /** The first hidden frame stores the view the verdict was proved for;
   * later hidden frames age it. `staleHidden` re-arms when that view is no
   * longer live (11-06 stuck-sea repro, see seaOcclusion invariants). */
  private trackHidden(dt: number): void {
    if (this.seaProvenHidden) this.hiddenAgeS += dt;
    else {
      this.hiddenCam.copy(this.camera.position);
      this.camera.getWorldDirection(this.hiddenFwd);
      this.hiddenAgeS = 0;
    }
  }

  /** Is the proven-hidden verdict stale for the live camera? */
  private staleHidden(): boolean {
    const moved = this.camera.position.distanceTo(this.hiddenCam);
    this.camera.getWorldDirection(this.tmpFwd);
    return staleVerdict(this.hiddenAgeS, moved, this.tmpFwd.dot(this.hiddenFwd), WATER_V1.hidden);
  }

  /** The shore fields and the world depth run even with `?sea=0`: the beach's
   * wet line belongs to the terrain, so disabling the sea's own passes must not
   * erase it (and the cost A/B then measures the sea, not the shore, exactly as
   * before). */
  private stepShore(dt: number): void {
    this.gpu?.begin('sea.shore');
    this.shore.update(dt, this.camera.position.x, this.camera.position.z, WATER_V1.seaLevelM);
    this.worldDepth.update(WATER_V1.seaLevelM);
    this.gpu?.end();
  }

  /** The live occlusion verdict for the harness (`__STRAND.info().seaHidden`,
   * the seam gate's sea-pop check). True only while a completed
   * query proved zero sea pixels on screen for the CURRENT view. */
  seaHidden(): boolean {
    return this.seaProvenHidden;
  }

  /** Harness-only (S1): the planar mirror's sampling transform and target size.
   * This is the matrix `water.frag` multiplies world (x, seaLevel, z) by; a
   * straight seam in the reflection is diagnoseable from whether its UVs leave
   * [0,1] or its w changes sign across the seam. No live-frame effect. */
  mirrorInfo(): Record<string, unknown> {
    const m = this.buffers.uniforms.uReflMatrix.value.elements;
    return {
      texMatrix: Array.from(m).map((v) => +v.toFixed(6)),
      reflectionDrawn: this.buffers.info().reflectionDrawn
    };
  }

  /** Advance the sea and re-point the cascade samplers at the textures this
   * update wrote (OceanSim ping-pongs them; the Texture objects are stable). */
  private stepSim(dt: number): void {
    this.gpu?.begin('sea.sim');
    this.sim.update(dt);
    // P2 parity probe (?simClock=1): sim seconds per real second, both backends.
    if (urlParam('simClock') !== null) {
      const c = (this as unknown as { clockLog?: number[] }).clockLog ??= [];
      if (c.length === 0) c.push(performance.now(), 0, 0);
      c[1] = (c[1] ?? 0) + dt;
      c[2] = (c[2] ?? 0) + 1;
      if ((c[2] ?? 0) >= 120) {
        const real = (performance.now() - c[0]!) / 1000;
        console.log('O5B P2 [SIMCLOCK]', 'simSec', c[1]!.toFixed(3), 'realSec', real.toFixed(3),
          'ratio', (c[1]! / Math.max(real, 1e-6)).toFixed(3), 'steps', c[2]);
        (this as unknown as { clockLog?: number[] }).clockLog = [];
      }
    }
    this.gpu?.end();
    this.u.uSlope0.value = this.sim.slope[0];
    this.u.uSlope1.value = this.sim.slope[1];
    this.u.uSlope2.value = this.sim.slope[2];
    this.u.uSlope3.value = this.sim.slope[3];
    if (webgpuDumpOn()) for (let c = 0; c < 4; c++) registerSeaTexture(`texSlope${'ABCD'[c]}`, this.sim.slope[c] as THREE.Texture);
    // The WebGPU material reads one 2D-array texture; copy every cascade's
    // slope into its own layer at every mip level (same bytes, no resample).
    // Copy only after the FFT actually ran: it updates every `fft.framesPerUpdate` frames,
    // and on the other frames the slopes are unchanged - each copy is its own submit
    // (36 per frame, ~20 % of the coast cam's main thread, fastshot profile 12-13).
    const simRan = this.sim.state.updates !== this.slopeCopiedAt;
    if (this.slopeArray && simRan) {
      this.slopeCopiedAt = this.sim.state.updates;
      const r = this.renderer as WebGPURenderer;
      if (urlParam('debug') !== null && !this.slopeMipsChecked) {
        this.slopeMipsChecked = true;
        const b = r.backend as unknown as { get: (t: THREE.Texture) => { texture: { mipLevelCount: number } } };
        const mips = b.get(this.sim.slope[0] as THREE.Texture).texture.mipLevelCount;
        if (mips !== this.slopeLevels) console.error(`[sea] slope source mips ${mips} != array levels ${this.slopeLevels}`);
      }
      for (let c = 0; c < 4; c++) for (let l = 0; l < this.slopeLevels; l++) {
        const n = 256 >> l;
        r.copyTextureToTexture(this.sim.slope[c] as THREE.Texture, this.slopeArray,
          new THREE.Box2(new THREE.Vector2(0, 0), new THREE.Vector2(n, n)),
          new THREE.Vector3(0, 0, c), l, l);
      }
    }
    this.u.uDisp0.value = this.sim.displacement[0];
    this.u.uDisp1.value = this.sim.displacement[1];
    this.u.uDisp2.value = this.sim.displacement[2];
  }

  /** The seabed's net, after the sim so it splats this frame's slopes; the sun
   * is the light that shades the bed (uKeyDir), so the net cannot disagree
   * with it. */
  private stepCaustics(): void {
    if (urlParam('seaOnly') === 'sim') return;
    this.gpu?.begin('sea.caustics');
    this.caustics.update(U.uKeyDir.value);
    this.gpu?.end();
  }

  /** The grid's own frame: height above the water line decides both the
   * density and how far the rings are pushed out (the reference's
   * `max(1, y / 2)`). */
  private stepGrid(): void {
    const eyeAboveM = Math.abs(this.camera.position.y - WATER_V1.seaLevelM);
    const nextCoarse = eyeAboveM > WATER_V1.grid.coarseFromM ? 1 : 0;
    if (nextCoarse !== this.view.coarse) {
      this.view.coarse = nextCoarse;
      this.mesh.geometry = this.grids[this.view.coarse]!;
      this.u.uCellStep.value = cellStep(this.view.coarse === 1 ? this.angular / 2 : this.angular);
    }
    this.u.uGridScale.value = Math.max(1, eyeAboveM / WATER_V1.grid.ringScaleM);
  }
}

export function createWaterSurface(
  ...args: ConstructorParameters<typeof WaterSurfaceSystem>
): System {
  return new WaterSurfaceSystem(...args);
}
