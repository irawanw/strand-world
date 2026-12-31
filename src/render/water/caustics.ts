/* caustics.ts - the seabed's light net: wave caustics by area-ratio splatting.
 * Port of ultra-water's `src/water/Caustics.js` (MIT, recorded in
 * THIRD_PARTY_NOTICES.md); the GLSL lives in shaders/causticsPass.{vert,frag}.glsl and
 * the read side in shaders/lib/caustics.glsl, per this project's shader convention.
 * Purpose: a grid over the 12 m cascade's period is refracted through the wave's slopes
 * onto planes at 1.5, 4 and 10 m depth, and every landed triangle writes
 * (undisturbed area / landed area) into that depth's channel. Because the mesh is
 * watertight the splatted energy is exactly the tile area, so the field's MEAN is 1:
 * it multiplies the sun instead of adding light, which is what lets the terrain use it
 * at any hour with no exposure compensation (the ref's "area-ratio splatting", after
 * Evan Wallace's WebGL water).
 * Inputs: the OceanSim handle (cascade 2's slope texture, re-pointed every update) and
 * the sun direction (towards the sun, from the light rig). Outputs: two mipmapped,
 * tiling textures - near slice R16F 512^2 (2.3 cm per texel), deep slice RG16F 256^2
 * (4 m and 10 m) - plus the `uCaustics`/`uCausticsDeep` uniform slots the terrain
 * material binds, and `uCausticGain` for the terrain's mix (0 = no net).
 * Invariants: with the sun below the horizon the targets are cleared to WHITE once and
 * nothing is drawn, so the multiplier is 1.0 and a night bed is not striped; the same
 * holds when `WATER_V1.caustics.enabled` is false. The pass runs OUTSIDE the terrain's
 * render, writes its own targets and restores the previous render target, clear colour
 * and alpha - it must not leak renderer state into the frame.
 * Cost: three meshes (140^2, 78^2, 48^2 verts) drawn additively into MSAA targets,
 * ~0.3 ms on a desktop GPU (the ref's own timer), then two mip chains per frame.
 * How to change safely: the slice/target numbers here are baked into the constants of
 * lib/caustics.glsl (texels per metre, the three depths). Change them here, then the
 * chunk, in that order - a mismatch shows as a grey or doubled net, not an error. */
import * as THREE from 'three';
import { N } from '../../third_party/ultra-water/OceanSim';
import { WATER_V1 } from '../../config/water';
import { realKilled } from '../shared/realDefines';
import type { OceanSimHandle } from './oceanSim';
import { createSeaCausticsTsl } from './causticsTsl';
import { TILE_M, TARGETS, SLICES, causticsUniforms, addCausticsMesh, drawCausticsTargets } from './causticsShared';
import type { WebGPURenderer } from 'three/webgpu';
import vertSrc from '../../shaders/causticsPass.vert.glsl?raw';
import fragSrc from '../../shaders/causticsPass.frag.glsl?raw';

export interface SeaCausticsUniforms {
  uCaustics: { value: THREE.Texture };
  uCausticsDeep: { value: THREE.Texture };
}

export interface SeaCaustics {
  /** Bind these into the terrain material; the values never change. */
  uniforms: SeaCausticsUniforms;
  /** Once per frame, AFTER the sea's own update, with the sun pointing AT the sun. */
  update(sunDir: THREE.Vector3): void;
  /** Wall time of the last pass, smoothed (ms of CPU submission). */
  readonly ms: number;
  dispose(): void;
}

class SeaCausticsSystem implements SeaCaustics {
  readonly uniforms: SeaCausticsUniforms;

  private readonly targets: THREE.WebGLRenderTarget[];
  private readonly slope: { value: THREE.Texture | null } = { value: null };
  private readonly sun = { value: new THREE.Vector3(0, 1, 0) };
  private readonly scenes: THREE.Group[] = TARGETS.map(() => new THREE.Group());
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly camera = Object.assign(new THREE.Camera(), { updateProjectionMatrix() {} }); // the pass's vertex ignores every matrix
  private readonly clearColour = new THREE.Color();
  private flat = false;
  /** Wall time of the last pass, EMA (the public `ms` getter rounds it). */
  private msEma = 0;
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly sim: OceanSimHandle
  ) {
    this.targets = TARGETS.map(
      ({ res, format }) =>
        new THREE.WebGLRenderTarget(res, res, {
          type: THREE.HalfFloatType,
          format,
          // Folds are far thinner than a texel: each sliver adds by coverage, which is
          // what stops the caustic lines breaking into dots.
          samples: 4,
          minFilter: THREE.LinearMipmapLinearFilter,
          magFilter: THREE.LinearFilter,
          wrapS: THREE.RepeatWrapping,
          wrapT: THREE.RepeatWrapping,
          generateMipmaps: true,
          depthBuffer: false
        })
    );
    this.uniforms = causticsUniforms(this.targets);
    this.buildSlices();
    this.update(this.sun.value); // a flat 1.0 before the first frame
  }

  /** One additive splat mesh per slice, sharing the slope and sun uniform objects so
   * one per-frame write reaches every material. */
  private buildSlices(): void {
    for (const [slice, { depth, target, channel, cells, margin }] of SLICES.entries()) {
      const mat = new THREE.RawShaderMaterial({
        name: `sea.caustics${slice}`,
        glslVersion: THREE.GLSL3,
        vertexShader: vertSrc,
        fragmentShader: fragSrc,
        uniforms: {
          uSlope: this.slope,
          uSun: this.sun,
          uTileM: { value: TILE_M },
          uRes: { value: TARGETS[target].res },
          uDepth: { value: depth },
          uCells: { value: cells },
          // the slope mip whose texels match this grid's cells
          uLod: { value: Math.max(0, Math.log2(N / cells)) },
          uMargin: { value: (margin - 1) / cells },
          uMask: { value: new THREE.Vector3().setComponent(channel, 1) }
        },
        // folds past the focus land flipped
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor
      });
      addCausticsMesh({ scenes: this.scenes, geometries: this.geometries, materials: this.materials },
        target, cells, margin, mat);
    }
  }

  update(sunDir: THREE.Vector3): void {
    const t0 = performance.now();
    // Night, or the switch off: one white clear is the whole story (multiplier 1), and
    // the `flat` latch keeps us from re-clearing every frame of a night walk.
    // RL2.11c: `?rk=CAUSTICS` is the attribution arm - the CPU-side plate with the pass off,
    // so the shore band shows what sits under the caustic sheet (realDefines.realKilled).
    const lit =
      sunDir.y > 0 && WATER_V1.enabled && WATER_V1.caustics.enabled && !realKilled('CAUSTICS');
    if (!lit && this.flat) return;
    this.flat = !lit;
    const r = this.renderer;
    const prevRT = r.getRenderTarget();
    const face = r.getActiveCubeFace();
    const mip = r.getActiveMipmapLevel();
    const prevAlpha = r.getClearAlpha();
    r.getClearColor(this.clearColour);
    this.sun.value.copy(sunDir).normalize();
    this.slope.value = this.sim.slope[2]!;
    drawCausticsTargets(r, this.targets, this.scenes, this.camera, lit);
    r.setRenderTarget(prevRT, face, mip);
    r.setClearColor(this.clearColour, prevAlpha);
    this.msEma += (performance.now() - t0 - this.msEma) * 0.1;
  }

  get ms(): number {
    return +this.msEma.toFixed(3);
  }

  dispose(): void {
    for (const rt of this.targets) rt.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}

/** Backend facade: the WebGPU twin mirrors the same two targets, additive blend
 *  and night latch; the CPU pass and the slope/sun inputs are shared. */
export function createSeaCaustics(renderer: THREE.WebGLRenderer | WebGPURenderer,
  sim: OceanSimHandle, backend: 'webgl' | 'webgpu' = 'webgl'): SeaCaustics {
  return backend === 'webgpu'
    ? createSeaCausticsTsl(renderer as WebGPURenderer, sim)
    : new SeaCausticsSystem(renderer as THREE.WebGLRenderer, sim);
}
