/* seaPassRunner.ts - the sea's two offscreen passes, per frame and at boot.
 *
 * Purpose: the refraction and reflection targets (./sceneBuffers.ts) are full
 * scene renders with their own hide lists and reach tricks; waterSurface.ts
 * delegates them here (moved out of the closure in R11,
 * docs/REFACTOR_HANDOFF.md 4) so the surface file keeps only the mesh, the
 * grid and the step.
 * Inputs: the renderer/scene/camera, the buffers, the sea uniform bag (the
 * interface flags are written here), the world-depth lattice (the range
 * test), and the surface mesh itself - the one object BOTH passes must hide.
 * Outputs: `refreshHide` (hide lists, rebuilt only when the knob or the
 * registry moves), `renderFrame` (App calls it before composing the frame, so
 * the buffers hold THIS frame's opaque scene when water.frag samples them)
 * and `prewarm` (one full pass pair behind the loading screen).
 * Invariants:
 * - The surface must never appear in its own buffers (refraction would sample
 *   itself, reflection would mirror itself), hence the mesh in both lists.
 * - The groups registered in `shared/seaPassHidden.ts` are dropped by TIER -
 *   green stuff because it is sub-texel at 0.35, the sky dome because
 *   `water.frag` paints the same analytic sky into the holes, and the
 *   sea-opaque scatter (rocks/trees/palms) kept for the MIRROR but not for the
 *   seabed (`hiddenTiersFor` carries the measured reason).
 * - `WATER_V1.passesContent` picks the tiers; the two lists are rebuilt when
 *   it, or a registration, changes - never per frame in the steady state.
 * - The mirror's scatter reach cut (`applySeaPassReach`) is undone before
 *   anything else in the frame draws - keep the null call paired.
 * How to change safely: both passes are priced by their own GPU segments
 * (`sea.refract`, `sea.reflect`); re-run the sea bench and the golden gate.
 * All helpers are module-level functions over an explicit state record, so no
 * single closure exceeds the file's function cap. */
import * as THREE from 'three';
import { EV, frameRec } from '../../debug/frameRec';
import { WATER_V1 } from '../../config/water';
import type { SeaPassContent } from '../../config/waterPasses';
import { applySeaPassReach, collectSeaPassDynamicHide, seaPassHidden, seaPassVersion } from '../shared/seaPassHidden';
import type { GpuPassTimer } from '../../debug/gpuTimer';
import type { SeaUniforms } from './seaUniforms';
import type { SeaBuffers } from './sceneBuffers';
import { cameraForward } from './sceneBuffers';
import { JUMP_M, passWeight } from './seaPassFade';
import { U } from '../shared/uniforms';
import type { WorldDepth } from './worldDepth';
import type { WebGPURenderer } from 'three/webgpu';

export interface SeaPassRunner {
  /** This frame's two passes + the interface flags the surface samples. */
  renderFrame(): void;
  /** One full pass pair at boot (pipeline creation included). */
  prewarm(): void;
}

interface SeaPassOpts {
  renderer: THREE.WebGLRenderer | WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.Camera;
  buffers: SeaBuffers;
  u: SeaUniforms;
  gpu: GpuPassTimer | null;
  worldDepth: WorldDepth;
  selfMesh: THREE.Mesh;
  /** L1(b): true while the occlusion query has PROVEN no sea pixel is on
   * screen. Both passes are full scene renders for pixels nobody sees, so a
   * proven-hidden sea turns them off (the buffers keep the last frame). */
  seaHidden: () => boolean;
}

/** Mutable per-runner state: the two hide lists (mesh first) + memo knob. */
interface SeaPassState {
  refract: THREE.Object3D[];
  reflect: THREE.Object3D[];
  content: SeaPassContent | null;
  version: number;
  /** Fade of the passes (./seaPassFade.ts), with the last frame's clock and eye. */
  weight: number;
  timeS: number;
  eye: THREE.Vector3;
}

const scratchSize = new THREE.Vector2();

function refreshSeaHide(st: SeaPassState, content: SeaPassContent): void {
  if (st.content === content && st.version === seaPassVersion()) return; // neither the knob nor the registry moved
  const refract = seaPassHidden(content, 'refraction'), reflect = seaPassHidden(content, 'reflection');
  st.version = seaPassVersion();
  st.content = content;
  st.refract.length = 1;
  st.reflect.length = 1;
  for (const x of refract) st.refract.push(x);
  for (const x of reflect) st.reflect.push(x);
}

function sizeBuffers(o: SeaPassOpts): void {
  const size = o.renderer.getDrawingBufferSize(scratchSize);
  o.buffers.setSize(size.x, size.y, WATER_V1.refraction.scale, WATER_V1.reflection.scale);
}

/** Both passes are FULL scene renders, so they only run where water is close
 * enough for the mirror and the seabed sample to matter - `passesRangeM` of a
 * real water cell, not merely a frustum ray that meets the infinite plane
 * y = seaLevel somewhere within 4 km (which is true whenever the camera looks
 * downhill, so both passes ran at every inland pose). sceneBuffers' own
 * frustum test still has to agree the plane is on screen. No border rule here
 * (0): a horizon two kilometres out is fog colour and is not worth two full
 * scene renders. */
function passesNear(o: SeaPassOpts): boolean {
  return (
    WATER_V1.enabled &&
    o.worldDepth.hasWaterNear(o.camera.position.x, o.camera.position.z, WATER_V1.passesRangeM)
  );
}

/** The pass's static hide list plus this frame's dynamic one (terrain tiles wholly on the
 * wrong side of the sea plane). Reuses one scratch array; empty work when the pass is off. */
const dynScratch: THREE.Object3D[] = [];
function withDynamic(base: readonly THREE.Object3D[], pass: 'refraction' | 'reflection', on: boolean): THREE.Object3D[] {
  dynScratch.length = 0;
  for (const x of base) dynScratch.push(x);
  if (on) collectSeaPassDynamicHide(pass, WATER_V1.seaLevelM, dynScratch);
  return dynScratch;
}

function drawRefraction(o: SeaPassOpts, st: SeaPassState, on: boolean): void {
  o.gpu?.begin('sea.refract');
  o.buffers.renderRefraction({ scene: o.scene, camera: o.camera, seaLevelM: WATER_V1.seaLevelM, enabled: on,
    hide: withDynamic(st.refract, 'refraction', on) });
  o.gpu?.end();
}

/** The mirror, with the scatter reach cut paired around the draw. */
function drawReflection(o: SeaPassOpts, st: SeaPassState, reflOn: boolean): void {
  o.gpu?.begin('sea.reflect');
  // The mirror may draw the scatter (rocks, trees, palms), but only near the shore.
  // The streams pack every instance inside their draw ring - rocks and trees out to
  // 400 m - and one instanced draw per variant cannot be culled per instance for a
  // second camera, so the whole ring would be re-vertex-shaded into a target that is
  // 0.35 of the canvas: measured 12.0 ms against 1.9 ms with the scatter hidden
  // (`sea_shore`, 3060, 1080p high). At 0.35 a 6 m palm is ~2 texels wide
  // by ~120 m, so nothing beyond the reach was ever visible. The cut is a COUNT on the
  // existing buffers and is undone before anything else in the frame draws.
  if (reflOn) applySeaPassReach(WATER_V1.passesScatterReachM);
  o.buffers.renderReflection({ scene: o.scene, camera: o.camera, seaLevelM: WATER_V1.seaLevelM, enabled: reflOn,
    hide: withDynamic(st.reflect, 'reflection', reflOn) });
  dynScratch.length = 0; // it must not keep a habitat the player has left
  if (reflOn) applySeaPassReach(null);
  o.gpu?.end();
}

/** Interface flags + camera constants the surface shader samples this frame. */
function syncPassFlags(o: SeaPassOpts, weight: number): void {
  const b = o.buffers.info();
  const w = weight * b.reach;
  o.u.uRefractOn.value = b.refractionDrawn ? w : 0;
  o.u.uReflOn.value = b.reflectionDrawn ? w : 0;
  // P2g per-frame columns: which sea pass actually drew (the mirror's reach cut
  // around the tree stream is the suspect; the bit says whether it ran at all).
  frameRec.mark(b.refractionDrawn ? EV.SEA_REFR : 0);
  frameRec.mark(b.reflectionDrawn ? EV.SEA_REFL : 0);
  const persp = o.camera as THREE.PerspectiveCamera;
  o.u.uNearFar.value.set(persp.near, persp.far);
  o.u.uTanHalfFov.value = Math.tan(persp.fov * Math.PI / 360);
  cameraForward(o.camera, o.u.uCamForward.value);
}

export function createSeaPassRunner(o: SeaPassOpts): SeaPassRunner {
  const st: SeaPassState = {
    refract: [o.selfMesh],
    reflect: [o.selfMesh],
    content: null, version: -1,
    weight: 0,
    timeS: 0,
    eye: new THREE.Vector3(Infinity, 0, 0)
  };

  return {
    renderFrame() {
      refreshSeaHide(st, WATER_V1.passesContent);
      // Which pass (if any) draws this frame - see WATER_V1.passesAlternate.
      o.buffers.beginFrame(WATER_V1.passesAlternate);
      sizeBuffers(o);
      const inRange = passesNear(o);
      const eye = o.camera.position;
      const now = U.uTime.value;
      st.weight = passWeight(st.weight, inRange, now - st.timeS, eye.distanceTo(st.eye) > JUMP_M);
      st.timeS = now;
      st.eye.copy(eye);
      const near = (inRange || st.weight > 0) && !o.seaHidden();
      drawRefraction(o, st, near && WATER_V1.refraction.enabled);
      // P2g suspect arm: `noreflect` skips the mirror pass (and its reach cut).
      drawReflection(o, st, near && WATER_V1.reflection.enabled && !frameRec.seaReflOff());
      syncPassFlags(o, st.weight);
    },
    prewarm() {
      sizeBuffers(o);
      const pass = {
        scene: o.scene,
        camera: o.camera,
        seaLevelM: WATER_V1.seaLevelM,
        hide: st.refract
      };
      o.buffers.renderRefraction({ ...pass, enabled: WATER_V1.refraction.enabled });
      o.buffers.renderReflection({
        ...pass,
        enabled: WATER_V1.reflection.enabled,
        hide: st.reflect
      });
    }
  };
}
