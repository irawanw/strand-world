/* grassLight.ts - CP2.5 (docs/realism/R2_grass.md CP2.5): the sward's LIGHT, as uniforms.
 * Purpose: hand the blade shader the three terms one group owns - the transmission lobe
 * (shaders/grass/bladeBacklight.glsl), the tip sheen and the transmit tint - from ONE
 * config object, `REAL_V1.grass.light`, which also owns CP1.7's cavity numbers.
 * Inputs: the blade kind's own `look` (config/grass/bladeDetail.ts), because the live
 * `uBack` triple belongs to the kind, not to the realism file.
 * Outputs: `uBack`, `uSheen`, `uTransmitTint` and RL2.13's `uSpecFade` (the lobe footprint
 * window in px), spread into EVERY blade/moss/near material
 * like the detail bag in grassMaterial.ts - a declared uniform the material never sets
 * reads garbage, and garbage in `uTransmitTint` would blacken every transmitted lumen.
 * Invariants: on a live page and under `?rk=SWARD`, `uSheen.x` is 0, `uTransmitTint` is
 * (1,1,1) and `uBack` is the look's own triple, so all three shader terms are exact
 * identities and the OFF build is bit-for-bit the build before CP2.5. `sheenExp` is 1
 * rather than 0 off so the `pow` never gets a zero exponent even if a gain is raised alone.
 * The cavity numbers are NOT in this bag: they are VALUES read where they are used
 * (grassKindUniforms.ts, grassMaterial.ts `swardShade()`, materials/groundUniformGroups.ts).
 * How to change safely: the group's switch is `realGroupArmed('SWARD')` - CP1.7's name,
 * kept when the group moved so the compiled half (`REAL_SWARD`/`KILL_REAL_SWARD`, which the
 * ground's cavity floor uses) and this CPU half stay ONE arm; adding a second kill name
 * here would split the group in two again. */
import * as THREE from 'three';
import { GRASS_LIGHT_OFF, type GrassLightTuning } from '../../config/realismGrass';
import { SPEC_FADE_PX } from '../../config/realismGrassFootprint'; // RL2.13 lobe window
import type { BladeLook } from '../../config/grass/bladeDetail';
import { REAL_V1 } from '../../config/realism';
import { realGroupArmed } from '../shared/realDefines';

export function lightUniforms(look: BladeLook) {
  /* One arm, three terms. Note the moss kind ships `backGain` 0 (config/grass/bladeDetail.ts):
   * unarmed it transmits nothing, in the real arm it joins the sward's glow - the same
   * decision the group already makes for the cavity, and `?rk=SWARD` puts both back. */
  const L: GrassLightTuning | null = realGroupArmed('SWARD') ? REAL_V1.grass.light : null;
  const tint = L ? L.transmitTint : GRASS_LIGHT_OFF.transmitTint;
  return {
    uBack: {
      value: new THREE.Vector3(
        L ? L.backLobeExp : look.backPow,
        L ? L.backGain : look.backGain,
        L ? L.backTipShare : look.backTip
      )
    },
    uSheen: {
      value: new THREE.Vector2(
        L ? L.sheenGain : GRASS_LIGHT_OFF.sheenGain,
        L ? L.sheenExp : GRASS_LIGHT_OFF.sheenExp
      )
    },
    uTransmitTint: { value: new THREE.Color(tint[0], tint[1], tint[2]) },
    /* RL2.13: the lobe footprint window (px of blade width). Read ONLY under
     * `REAL_SPEC && !KILL_REAL_SPEC` (shaders/grass/bladeFootprint.glsl), so on a live
     * page the program never declares it and three finds no active uniform. */
    uSpecFade: { value: new THREE.Vector2(SPEC_FADE_PX[0], SPEC_FADE_PX[1]) }
  };
}
