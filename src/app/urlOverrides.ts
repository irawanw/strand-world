/* urlOverrides.ts - URL switches that write global config BEFORE any system
 * builds its materials (so they must run before createSystems).
 *
 *   ?sea=0            no sea quad / FFT; shared water slots stay written
 *   ?angular=N        sea grid vertices per ring
 *   ?wdbg=1..7        the sea's own debug view
 *   ?glint=0          sea glitter multiplier off
 *   quality=low       no planar reflection (a second full scene render)
 *   ?refr=0 ?refl=0   the two offscreen sea passes, each alone
 *   ?seapass=...      what those passes draw (full | opaqueOnly | bare)
 *   ?dbg=N            ground debug view; ?off=bits, ?wg2ab=bits: A/B switches
 *   ?flat=m&stageMask=bits  ground cost probe (flat past m; only listed stages)
 *   ?cover=0          no grass and no scatter (blame the splat or the cover)
 *   ?grass=0          grass only off (with cover on) - isolates grass vs scatter cost (C6)
 *   ?scatter=0        scatter only off (with cover on) - complementary C6 A/B arm
 *   ?clouds=0         no sheet, no low bank, no bank fog
 * The dev panel edits the same config slots live. */
import type { Config } from '../core/config';
import { CLOUD_V1 } from '../config/clouds';
import { GRASS_V1 } from '../config/grass';
import { SCATTER_V1 } from '../config/scatter';
import { WATER_V1 } from '../config/water';
import { U } from '../render/shared/uniforms';

function applyWaterOverrides(config: Config): void {
  WATER_V1.enabled = config.sea;
  if (config.seaAngular !== null) WATER_V1.grid.angular = config.seaAngular;
  WATER_V1.debug = config.waterDebug;
  if (config.waterGlint !== null) WATER_V1.glint = config.waterGlint;
  if (config.quality === 'low') WATER_V1.reflection.enabled = false;
  WATER_V1.refraction.enabled = config.waterRefraction;
  WATER_V1.reflection.enabled = config.waterReflection && WATER_V1.reflection.enabled;
  if (config.seaPassContent !== null) WATER_V1.passesContent = config.seaPassContent;
}

export function applyUrlOverrides(config: Config): void {
  applyWaterOverrides(config);
  U.uDebugView.value = config.debugView;
  U.uOffMask.value = config.off;
  U.uWg2Ab.value = config.wg2ab;
  U.uFlatPast.value = config.flatPast;
  U.uTrailBumpK.value = config.trailBumpK; // P2a: the strip relief variants
  U.uStageMask.value = config.stageMask;
  // ?cover is the master (old semantics unchanged); ?grass / ?scatter split it into
  // independent C6 cost arms so the 38 ms cover bundle can be attributed per kind.
  GRASS_V1.enabled = config.cover && config.grass;
  SCATTER_V1.enabled = config.cover && config.scatter;
  if (!config.clouds) {
    CLOUD_V1.cover = 0;
    CLOUD_V1.lowCover = 0;
    CLOUD_V1.bankFogDensityM = 0;
  }
}
