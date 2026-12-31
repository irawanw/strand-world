/* realShadowDefines.ts - the shader defines a material needs to RECEIVE the sun's shadow
 * (RL1 CP1.6). Purpose: one place that says "this program compiles lib/shadow.glsl", so the
 * vegetation materials (grass, forbs, near heads) and the terrain cannot drift apart.
 * Inputs: nothing - it reads REAL_V1 and the URL. Outputs: `REAL_SHADOW` (killed by `?rk=shadow`)
 * and `SHADOW_PCF`, the tap count as a define, not a branch, so a live page never carries the
 * five-tap code. Invariants: empty object unless `?real=1` (a live URL compiles no shadow at
 * all); every entry comes from config, never a literal here. How to change safely: a material
 * that spreads this must also include lib/shadow.glsl under
 * `#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)`, or the uniform is declared and
 * never filled; a material that spreads it but never calls sunShadowAt compiles a dead fetch -
 * glsl_check does not catch that, so grep for the call before adding a material. */
import { REAL_V1, realOn } from '../../config/realism';
import { realDefines } from './realDefines';

export function realShadowDefines(): Record<string, string> {
  return {
    ...realDefines({ SHADOW: REAL_V1.shadow.enabled }),
    ...(realOn()
      ? {
          SHADOW_PCF: String(REAL_V1.shadow.pcf),
          // CP1.6: the vegetation tap count, its own knob because the grass fetch runs in the
          // vertex shader and cannot afford the terrain's kernel.
          SHADOW_VEG_PCF: String(REAL_V1.shadow.vegPcf)
        }
      : {})
  };
}
