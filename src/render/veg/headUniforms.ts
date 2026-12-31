/* headUniforms.ts - the uniform-shape helpers every near-head material needs.
 * Purpose: put the config-number-to-vector plumbing in ONE place. The alternative was
 *   the same three lines in each head material, which the structure check counts as a
 *   duplicated block and which drifts the moment one material's helper is fixed.
 * Inputs: plain numbers and LINEAR colour triples from src/config/forbNearHead*.ts.
 * Outputs: { value } records ShaderMaterial takes as uniforms.
 * Invariants: nothing is defaulted except a missing colour channel (0), and colours
 *   pass through untouched - the renderer's colour management, not this file, decides
 *   what "linear" means on screen.
 * How to change safely: add a helper here rather than copying one into a material. */
import * as THREE from 'three';
import { hzDefines } from '../../lod/horizonRule';

/** four numbers as one vec4 uniform */
export const v4 = (a: number, b: number, c: number, d: number): { value: THREE.Vector4 } => ({
  value: new THREE.Vector4(a, b, c, d)
});

/** one LINEAR colour triple as a vec3 uniform */
export const col = (rgb: readonly number[]): { value: THREE.Vector3 } => ({
  value: new THREE.Vector3(rgb[0] ?? 0, rgb[1] ?? 0, rgb[2] ?? 0)
});

/** the one material shape every near head wears: the forb field's shared U bag
 * underneath this head's own uniforms, double-sided, with the odd extra flag (the
 * yarrow's petal cut needs alphaToCoverage). Written once because every head wants
 * the same bag underneath, and four copies of that line is how two materials drift. */
export function headMaterial(
  name: string,
  vertexShader: string,
  fragmentShader: string,
  forbUniforms: Record<string, THREE.IUniform>,
  uniforms: Record<string, THREE.IUniform>,
  extra: Partial<THREE.ShaderMaterialParameters> = {}
): THREE.ShaderMaterial {
  const { defines, ...rest } = extra;
  return new THREE.ShaderMaterial({
    name,
    vertexShader,
    fragmentShader,
    side: THREE.DoubleSide,
    uniforms: { ...forbUniforms, ...uniforms } as unknown as Record<string, THREE.IUniform>,
    ...rest,
    // `?hz=1`: the horizon-rule POC (lod/horizonRule.ts); {} otherwise
    defines: { ...hzDefines(), ...(defines ?? {}) }
  });
}
