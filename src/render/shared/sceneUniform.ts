/* sceneUniform.ts - TSL uniforms that hold ONE value for the whole scene.
 * Purpose: a plain uniform() lives in three's per-OBJECT group, so every draw compares and re-uploads
 *   it; the terrain alone re-sent its rule tables and sun/fog/shadow values for each tile of each pass
 *   (12-31). These sit in the renderGroup: one shared buffer, refreshed once per render() call.
 * Inputs: the initial value. Outputs: a uniform node, used exactly like uniform().
 * Invariants: only for values written once per frame or between passes. A value that changes from one
 *   draw to the next in the same pass (a material's own bag, onBeforeRender) must stay uniform().
 * How to change safely: if a value looks one draw stale, it is per draw: move it back to uniform(). */
import { renderGroup, uniform, uniformArray } from 'three/tsl';

interface Grouped { setGroup(g: unknown): unknown }

export const sceneUniform = ((v: never) => {
  const u = uniform(v);
  (u as unknown as Grouped).setGroup(renderGroup);
  return u;
}) as unknown as typeof uniform;

export const sceneUniformArray = ((v: never, type: never) => {
  const u = uniformArray(v, type);
  (u as unknown as Grouped).setGroup(renderGroup);
  return u;
}) as unknown as typeof uniformArray;
