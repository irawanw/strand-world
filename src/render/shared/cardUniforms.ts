/* cardUniforms.ts - the CP2.9a clump-card uniforms, kept out of the big
 * shared-uniforms object (file-size rules) and spread into `U` beside the
 * trail carrier. Values are set by render/grass/clumpCardAtlas.ts when the
 * atlas publishes; GLSL twins: grass/bladeUniforms.glsl (REAL_CARDS). */
import * as THREE from 'three';
import { uAir as airUniform } from './airFade';
import { uAerialAlbedo as aerialAlbedoUniform, uAerialAlbedoK as aerialAlbedoKUniform } from './aerialAlbedo';

export const cardUniforms = {
  /** Blade cut band (startM, fullM, endM - endFadeM, endM); zeros until the
   * atlas publishes, so `?rk=CARDS` and a failed bake leave the blades whole. */
  uCardCut: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** BAKE-only per-blade yaw randomiser (grass/bladeFrame.glsl); 0 live. */
  uBakeYawK: { value: 0 },
  /** R2 FIX.1 aerial fade (config/grass/air.ts): the ONE object, shared by
   * reference with every material that spreads `...U`, so the card system's
   * single per-frame write reaches the blade, card and ground programs.
   * Not constructed here - a second object would be a second, silent source.
   * Written as `key: value` because src/render/materials/shaderUniforms.test.ts
   * reads this file textually to prove the shaders' uniforms are all set. */
  uAir: airUniform,
  /** R2 FIX.1c aerial albedo (config/grass/aerial.ts): the colour the ground's
   * `uAir` terms pull to, and its weight. One object each, shared by reference like
   * `uAir`, published once at boot by render/shared/aerialAlbedo.ts. Read only under
   * REAL_CARDS, and only inside terms multiplied by `uAir` - so eye level and live
   * never see a value of this dial. */
  uAerialAlbedo: aerialAlbedoUniform,
  uAerialAlbedoK: aerialAlbedoKUniform
};
