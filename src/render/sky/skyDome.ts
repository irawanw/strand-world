/* skyDome.ts - the sky dome system (; draws the cloud sheet inside it).
 * Purpose: draw the analytic sky (shaders/lib/sky.glsl) behind everything,
 * including the 0.53 deg sun disc, and - at night - the deep-blue floor, the
 * hash star field and the moon. It replaces the old `scene.background` colour
 * path: because the dome goes through <tonemapping_fragment> like every other
 * material, sky and fully-fogged terrain land on one curve (the pre-tonemapped
 * background of P1.7 could only match it by mirroring ACES on the CPU).
 * Inputs: the shared uniform object U (render/shared/uniforms.ts), written by
 * render/light.ts before this system renders; the dome reads uSunDir,
 * uSkyParams, uSkyTune and uSkyMoon out of it.
 * Outputs: one draw call, renderOrder -1, no depth write.
 * Model: a sphere of radius 100 m that is moved onto the eye each frame (the
 * camera must be INSIDE it), with gl_Position.z = w pinning it to the far plane,
 * so its size never matters - the fragment direction is the object-space
 * position, which is exactly the view ray.
 * Invariants: the mesh lives in the scene from init to dispose (the shot harness
 * counts its draw call), it is never frustum-culled and never writes depth, so
 * the terrain always draws over it; uSunDir is the ASTRONOMICAL sun (the disc
 * and the sunset glow must sit where the sun is), not the night-blended key
 * light. A missing scene.add shows up as a black sky with black% ~= sky%.
 * How to change safely: the GLSL lives in shaders/skyDome.{vert,frag}.glsl,
 * resolved by shared/glslIncludes.ts, and includes lib/sky.glsl then
 * lib/clouds.glsl - the same pair terrain.frag and water.frag include, so the
 * horizon, the fog and the weather never diverge; judge with the sky_* shots. */
import * as THREE from 'three';
import { resolveGlsl } from '../shared/glslIncludes';
import { hideFromSeaPass } from '../shared/seaPassHidden';
import vertSrc from '../../shaders/skyDome.vert.glsl?raw';
import fragSrc from '../../shaders/skyDome.frag.glsl?raw';
import type { System } from '../../app/systems';
import { U } from '../shared/uniforms';

const DOME_RADIUS_M = 100;

const VERT = resolveGlsl(vertSrc);
const FRAG = resolveGlsl(fragSrc);

export function createSkyDome(
  scene: THREE.Scene,
  camera: THREE.Camera,
  /** `?sky=0`: build nothing, so a bench can price the dome by A/B. */
  enabled = true
): System {
  if (!enabled) return { name: 'skyDome', update: () => {} };
  const geo = new THREE.SphereGeometry(DOME_RADIUS_M, 32, 16);
  const mat = new THREE.ShaderMaterial({
    name: 'sky',
    vertexShader: VERT,
    fragmentShader: FRAG,
    // the same uniform instances the light rig writes: no per-frame copying,
    // so the dome can never draw a sky the terrain is not fogged into
    uniforms: U as unknown as Record<string, THREE.IUniform>,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1; // first: everything else paints over it
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  // The two offscreen sea passes do NOT need this mesh: `water.frag` calls the same
  // `skyRadiance` + `cloudOverSky` itself and paints it into both buffers wherever the
  // pass left a hole (the mirror is premultiplied, the refraction branch tests the far
  // plane, and this mesh never writes depth). Rasterising a full-screen raymarch into a
  // 0.35 target is pure cost, so it is registered as the `sky` tier and dropped for
  // `WATER_V1.passesContent = 'opaqueOnly'` (PF1b). `'full'` brings it back for the A/B.
  hideFromSeaPass(mesh, 'sky');

  return {
    name: 'sky',
    benchHide(hide: boolean): void {
      // one full-screen program for sky AND clouds, so this
      // one row of the cost table is both; hiding it leaves the clear colour behind.
      mesh.visible = !hide;
    },
    update(): void {
      // the camera must be inside the dome; the fragment direction comes from
      // the object-space position, so only the centre matters
      mesh.position.copy(camera.position);
      mesh.updateMatrix();
    },
    dispose(): void {
      scene.remove(mesh);
      geo.dispose();
    }
  };
}
