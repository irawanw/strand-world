/* grassTint.ts - RL2.4b: the olive blade tint (user 09:40 chose it from the CP2.4b pair).
 * Inputs: the armed state of `?rk=TINT` and REAL_V1.grass.color. Outputs: the two
 * uniforms the blade albedo mixes with. Invariants: disarmed or killed, uTintK is 0,
 * which is the identity mix - live and `?rk=TINT` are the pre-olive green.
 * How to change safely: the hue is the user's call; change `GRASS_COLOR_REAL` only with
 * a c1 + m1 pair the user has seen. */
import * as THREE from 'three';
import { GRASS_COLOR_OFF } from '../../config/realismGrass';
import { REAL_V1 } from '../../config/realism';
import { realGroupArmed } from '../shared/realDefines';

export function tintUniforms() {
  const armed = realGroupArmed('TINT');
  const c = armed ? REAL_V1.grass.color : GRASS_COLOR_OFF;
  return {
    uTintToward: { value: new THREE.Color(c.tintToward[0], c.tintToward[1], c.tintToward[2]) },
    uTintK: { value: armed ? c.tintK : 0 }
  };
}
