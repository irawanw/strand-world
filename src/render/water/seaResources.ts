/* seaResources.ts - the sea's boot-time allocations, split out of the system.
 * Purpose: build the FFT sim, the caustic field, the two camera-centred grids,
 * the depth/shore/world-depth maps, the offscreen buffers and the uniform bag
 * once, and hand them to WaterSurfaceSystem. Kept separate so the system file
 * stays about the per-frame step and each factory here stays one screen long.
 * Inputs: the renderer (the sim renders into its own targets), the world seed,
 * the DEM source (null = pure procedural), and WATER_V1.
 * Outputs: the resource record plus `makeSeaView` (the params.seaMesh state).
 * Invariants: the caustic samplers are bound into U here, once; the grids are
 * built at the configured angular density and the half density; every map is
 * created with the same WATER_V1 knobs the step reads.
 * How to change safely: keep the record in sync with WaterSurfaceSystem's
 * fields; dispose() there owns every object returned here. */
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { WATER_V1 } from '../../config/water';
import { urlParam } from '../../core/urlQuery';
import { registerSeaDraw } from './seaParity';
import { U } from '../shared/uniforms';
import { createOceanSim } from './oceanSim';
import { createSeaCaustics } from './caustics';
import { createDepthMap } from './depthMap';
import { createShoreMap } from './shoreMap';
import { createWorldDepth } from './worldDepth';
import { createSeaBuffers } from './sceneBuffers';
import { bakeFoamTexture } from './foamTexture';
import { createSeaUniforms } from './seaUniforms';
import type { SeaViewState } from './seaConfigSync';
import { buildGrid } from '../../third_party/ultra-water/OceanSurface';
import type { DemSource } from '../../world/dem/demMap';

/** Everything the sea allocates at boot: the sim, the shore/world depth maps,
 * the two grids, the offscreen buffers and the uniform bag. Split out of the
 * constructor so each piece stays one screen long. */
export function createSeaResources(
  renderer: THREE.WebGLRenderer | WebGPURenderer,
  seed: number,
  dem: DemSource | null,
  backend: 'webgl' | 'webgpu' = 'webgl'
): {
  sim: ReturnType<typeof createOceanSim>;
  caustics: ReturnType<typeof createSeaCaustics>;
  angular: number;
  grids: [THREE.BufferGeometry, THREE.BufferGeometry];
  depth: ReturnType<typeof createDepthMap>;
  shore: ReturnType<typeof createShoreMap>;
  worldDepth: ReturnType<typeof createWorldDepth>;
  buffers: ReturnType<typeof createSeaBuffers>;
  foamTex: THREE.Texture;
  u: ReturnType<typeof createSeaUniforms>;
} {
  const sim = createOceanSim(renderer, seed, backend);
  // The caustic field reads cascade 2's slopes, so it is built on the same
  // sim; its two targets are fixed, so the samplers are bound once.
  const caustics = createSeaCaustics(renderer, sim, backend);
  // Harness-only: with ?seaOnly=sim the frame's stepCaustics is skipped, so the
  // dump hook drives one pass at a fixed sim time for the numeric gate.
  const causticsDraw = (): void => {
    // ?seaSun=x,y,z pins the light for a numeric dump (the live key direction
    // may be below the horizon, which would take the night white-clear latch).
    const s = urlParam('seaSun');
    const sun = s ? new THREE.Vector3(...s.split(',').map(Number)).normalize() : U.uKeyDir.value;
    caustics.update(sun);
  };
  registerSeaDraw('causticsNear', causticsDraw);
  registerSeaDraw('causticsDeep', causticsDraw);
  U.uCaustics.value = caustics.uniforms.uCaustics.value;
  U.uCausticsDeep.value = caustics.uniforms.uCausticsDeep.value;
  // Two grids, full and half angular density (the reference's own switch):
  // swapping them is one pointer assignment, so a camera climbing off the
  // water costs nothing. `angular` is a tunable (URL `?angular=`) so the
  // density can be timed on the 3060 without a rebuild; the reference ships 384.
  const angular = WATER_V1.grid.angular;
  // `waveOuterM` ("sea draw distance 0.5R") is baked into the vertices, so it
  // is read ONCE here and never re-read: a GUI knob for it would need a
  // geometry rebuild mid-frame. Past it the grid is coarse by design and the
  // shader band-limits by TAIL_STEP instead of the fine ladder's pitch.
  const waveOuterM = WATER_V1.grid.waveOuterM;
  const grids: [THREE.BufferGeometry, THREE.BufferGeometry] = [
    buildGrid(angular, waveOuterM),
    buildGrid(angular / 2, waveOuterM)
  ];
  const { depth, shore, worldDepth } = createSeaFields(seed, dem);
  // The two offscreen passes the interface needs (`./sceneBuffers.ts`) and the
  // foam bubble sheet (`./foamTexture.ts`). Both are allocated at boot: the sea
  // can come into view on any frame, and a first-use allocation would be a
  // visible hitch.
  const buffers = createSeaBuffers(renderer);
  // O4: the WebGPU foam bake is now ported, so both backends bake the real sheet
  // at boot. The old ?seaOnly=sim blank 1x1 hid an uncompilable GLSL bake; the
  // numeric gate needs the actual 1024^2 RGBA8 from each backend instead.
  const foamTex = bakeFoamTexture(renderer, backend);
  const u = createSeaUniforms({ sim, depth, worldDepth, buffers, foamTex, angular, waveOuterM });
  return { sim, caustics, angular, grids, depth, shore, worldDepth, buffers, foamTex, u };
}

/** The three baked fields: fine depth (damps the waves in the shallows), shore
 * (breakers + swash) and the coarse whole-world depth (the far-coast damping). */
function createSeaFields(
  seed: number,
  dem: DemSource | null
): {
  depth: ReturnType<typeof createDepthMap>;
  shore: ReturnType<typeof createShoreMap>;
  worldDepth: ReturnType<typeof createWorldDepth>;
} {
  const depth = createDepthMap(seed, dem, () => ({
    texelN: WATER_V1.depth.texelN,
    extentM: WATER_V1.depth.extentM,
    rebakeM: WATER_V1.depth.rebakeM
  }));
  // The shore fields: travelling breakers and the swash they leave on the
  // sand. The height lattice the bake samples is the depth window's own
  // (`depth.texelN`), so the surf zone and `cascadeDamp` agree about where
  // the bed is.
  const shore = createShoreMap(seed, dem, () => ({
    texelN: WATER_V1.shoreMap.texelN,
    depthN: WATER_V1.depth.texelN,
    extentM: WATER_V1.shoreMap.extentM,
    rebakeM: WATER_V1.shoreMap.rebakeM,
    fadeS: WATER_V1.shoreMap.fadeS,
    coastDepthM: WATER_V1.shoreMap.coastDepthM
  }));
  // The coarse whole-world depth `cascadeDamp` reads PAST the fine window, so
  // a coast 1-3 km out is damped there too instead of taking full swell on top
  // of the shore trains (the white-fringe fix). One bake at boot, then static.
  const worldDepth = createWorldDepth(
    seed,
    dem,
    WATER_V1.worldDepth.extentM,
    WATER_V1.worldDepth.texelN
  );
  return { depth, shore, worldDepth };
}

/** The view state the config sync reports through params.seaMesh; the step owns it. */
export function makeSeaView(grids: [THREE.BufferGeometry, THREE.BufferGeometry]): SeaViewState {
  return {
    // True while the sea can be on screen at all. Written by step() from the
    // baked world-depth lattice; read by `benchHide` too, so the bench's
    // show/hide hook cannot re-expose an out-of-range sea for a frame.
    seaInRange: false,
    coarse: -1, // -1 forces the first assignment
    gridTris: [(grids[0]!.getIndex()!.count / 3) | 0, (grids[1]!.getIndex()!.count / 3) | 0],
    // CPU wall time of this system's own update, ~50-frame average: separates
    // our JS (uniform writes, the grid swap, the sim's pass submissions) from
    // the GPU time the bench measures as gpuMs.scene.
    updateMs: 0
  };
}

