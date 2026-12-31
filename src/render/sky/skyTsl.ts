/* skyTsl.ts — the analytic sky as a TSL node material.
 * Purpose: the WebGPU twin of `skyDome.ts` + `shaders/lib/sky.glsl`, so the
 * `?gpu=webgpu` path draws the same sky the GLSL path draws. Same model, same
 * constants, same shared uniform slots: only the language changed.
 * Inputs: the shared uniform object U (render/shared/uniforms.ts), written once per
 * frame by render/light.ts. The model itself now lives in `tsl/skyRadianceTsl.ts`
 * (WG2a extracted it so the terrain fog can call the SAME function); this file owns
 * the dome mesh and forwards `sync()`.
 * Outputs: one mesh in the scene (renderOrder -1, no depth test/write, no fog) and a
 * System whose update() copies the U slots and parks the dome on the eye.
 * Model: Preetham/Hoffman/Wimmer 1999 single-scattering sky with Rayleigh + Mie terms,
 * the three.js Sky.js constants, the 0.53 deg sun disc and the night blend (deep blue
 * floor, deterministic star cells, moon opposite the sun). sky.glsl's header carries the
 * derivation; the numbers are its numbers. verified the plate to 0.25-0.28/255.
 * Invariants: the emitted value is LINEAR radiance, and the renderer's own ACES tone
 * map + sRGB output is what <tonemapping_fragment> + <colorspace_fragment> do for the
 * GLSL dome.
 * CP3: the high cloud sheet (lib/clouds.glsl cloudOverSky high layer only) is
 * composited over the sky in cloudShadowTsl.cloudOverSkyTsl; `?clouds=0` clears
 * the cover on both backends.
 * How to change safely: change sky.glsl and skyRadianceTsl.ts together, or the two
 * backends draw different skies; judge with the `vista` plate on the 3060. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { normalize, positionLocal, select } from 'three/tsl';
import type { System } from '../../app/systems';
import { createSkyRadianceTsl } from '../tsl/skyRadianceTsl';
import { cloudOverSkyTsl, cloudScreenOnTsl } from '../tsl/cloudShadowTsl';
import { hideFromSeaPass } from '../shared/seaPassHidden';

const DOME_RADIUS_M = 100;

export function createSkyDomeTsl(
  scene: THREE.Scene,
  camera: THREE.Camera,
  /** `?sky=0`: build nothing, so a bench can price the dome by A/B. */
  enabled = true
): System {
  if (!enabled) return { name: 'skyDomeTsl', update: () => {} };
  const sky = createSkyRadianceTsl();

  const material = new MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false
  });
  // `positionLocal` is the object-space vertex position: on a sphere centred on the
  // eye that IS the view ray (the GLSL dome's `vDir`); the dome never rotates.
  const dir = normalize(positionLocal);
  // Screen clouds (WebGPU): the dome shows the clear sky; the screen apply pass
  // composites the clouds into the scene target. Otherwise the equirect map or
  // high sheet is composited here as before.
  const radiance = sky.radiance(dir).toVar();
  material.colorNode = select(cloudScreenOnTsl().greaterThan(0.5), radiance,
    cloudOverSkyTsl(radiance, dir));

  const geometry = new THREE.SphereGeometry(DOME_RADIUS_M, 32, 16);
  const mesh = new THREE.Mesh(geometry, material);
  // Hidden from the sea's mirror/refraction passes, like the GLSL dome (skyDome.ts):
  // the colour is the object-space position = the view ray only from the dome's
  // centre, and the mirror camera sits as far BELOW the sea as the eye is above, so it
  // drew the dome's lower half (near-white haze) opaque into the mirror -> a white far
  // sea on WebGPU. Hidden, the mirror keeps alpha 0 and water.frag paints the sky.
  hideFromSeaPass(mesh, 'sky');
  Object.assign(mesh, { renderOrder: -1, frustumCulled: false, matrixAutoUpdate: false }); // sky first
  scene.add(mesh);

  return {
    name: 'skyDomeTsl',
    update: () => {
      sky.sync();
      // park the dome on the eye: the camera must stay INSIDE it
      mesh.position.copy(camera.position);
      mesh.updateMatrix();
      mesh.updateMatrixWorld(true);
    },
    dispose: () => {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    }
  };
}
