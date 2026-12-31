/* glslUniforms.ts - bind the shared `U` uniforms a resolved GLSL chunk declares.
 *
 * Purpose: a material that includes a shared chunk (fertile ground: lib/vegLight.glsl
 * pulls fog, sky, clouds and shadow) declares dozens of uniforms. Copying their
 * current values would freeze them at build time, so we hand over `U`'s own
 * uniform objects: every one is written once per frame by its owning system.
 * Inputs: the resolved GLSL source and the material's own uniform bag.
 * Outputs: a bag with one entry per declared uniform that `U` knows.
 * Invariants: a locally supplied name always wins (the material owns it); a name
 * that is neither local nor in `U` is left out, so three reports it as unset
 * instead of silently uploading zero - the same contract as shaderUniforms.test.
 * How to change safely: add the uniform to `U` (shared/uniforms.ts), not here.
 */
import type * as THREE from 'three';
import { U } from './uniforms';

const DECL = /^\s*uniform\s+\w+\s+(\w+)\s*(?:\[[^\]]*\])?\s*;/gm;

/** Local uniforms plus every `U` uniform the GLSL declares, by name. */
export function bindSharedUniforms(
  glsl: string,
  local: Record<string, THREE.IUniform>
): Record<string, THREE.IUniform> {
  const out: Record<string, THREE.IUniform> = { ...local };
  const shared = U as unknown as Record<string, THREE.IUniform | undefined>;
  for (const m of glsl.matchAll(DECL)) {
    const name = m[1]!;
    if (out[name]) continue;
    const u = shared[name];
    if (u) out[name] = u;
  }
  return out;
}
