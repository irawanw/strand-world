/* tslUniformValue.ts - convert a THREE-style uniform value into something TSL
 * accepts. Purpose: grass, forb cards and near heads all bind the same shared
 * uniform bag into generated TSL nodes; one conversion keeps them identical.
 * Inputs: a uniform value (number, vector, colour, array, texture).
 * Outputs: the node-compatible value.
 * Invariants: colours become linear Vector3 (never a THREE.Color object).
 * How to change safely: add a case here, not in a material. */
import * as THREE from 'three';

export function bindable(v: unknown): unknown {
  if (v && typeof v === 'object' && (v as { isColor?: boolean }).isColor === true) {
    const c = v as unknown as { r: number; g: number; b: number };
    return new THREE.Vector3(c.r, c.g, c.b);
  }
  if (Array.isArray(v) && v.length === 4 && typeof v[0] === 'number')
    return new THREE.Vector4(v[0]!, v[1]!, v[2]!, v[3]!);
  if (Array.isArray(v) && v.length === 3 && typeof v[0] === 'number')
    return new THREE.Vector3(v[0]!, v[1]!, v[2]!);
  return v;
}

/** [name, node] of every value node a generated module exports. Built once: walking a module's
 *  whole export list for every material every frame cost 2 ms of a walk frame (12-31). */
export function valueNodes(mod: Record<string, unknown>): Array<[string, { value: unknown; isTextureNode?: boolean }]> {
  return Object.entries(mod).filter(([, n]) => n && typeof n === 'object' && 'value' in n) as never;
}
