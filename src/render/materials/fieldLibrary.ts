/* fieldLibrary.ts - bake the ground field and publish it.
 * Purpose: the System that owns `U.uField`. One worker pass per seed turns
 * world/materials/fields.ts (moisture, canopy) into an 8-bit texture the terrain
 * shader samples by world position, so the splat rules have their two field
 * inputs without a GLSL re-implementation of CPU noise (AGENTS: shaders sample
 * what the CPU produced).
 * Inputs: the world seed, `params` for telemetry, and the elevation window
 * the moisture and canopy rules are evaluated against.
 * Outputs: `U.uField` holds the bake (or the 1x1 stand-in), plus
 * `params.fieldMs` / `params.fieldReady` for `__STRAND.info()`.
 * Invariants: `U.uField` ALWAYS holds a texture, so the sampler is never null;
 * `ready` resolves whether or not the bake succeeded - a world without a moisture
 * map is a plain-grass world, and the shot harness must not hang on a worker
 * error. Nothing writes the slot except here (and dispose).
 * Cost: one worker, about 0.5 s at SPLAT_V1.render.fieldTexelN; it runs beside
 * the terrain streaming and does not touch the per-frame upload budget.
 * How to change safely: if the bake ever needs to follow the camera (a bigger
 * world than one texture), this stays the only owner - the change is a set of
 * tiles plus a world->texel transform uniform, and `groundShade()` is the only
 * reader. */
import * as THREE from 'three';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import { bakeFields, createFieldPool } from '../../workers/fieldPool';
import type { FieldBake, FieldProgress } from '../../workers/fieldJob';
import type { WorkerPool } from '../../workers/pool';
import type { DemSource } from '../../world/dem/demMap';
import { createFieldStandIn, createFieldTexture } from './fieldTexture';
import { U } from '../shared/uniforms';

export function createFieldLibrary(
  seed: number,
  params: Params,
  dem: DemSource | null = null
): System {
  let pool: WorkerPool<FieldBake, FieldProgress> | null = createFieldPool(dem);
  let tex: THREE.Texture | null = null;
  let disposed = false;

  const publish = (bake: FieldBake): void => {
    if (disposed) return; // a late bake must not rebind after dispose()
    tex = createFieldTexture(bake);
    U.uField.value = tex;
    params.fieldMs = Math.round(bake.ms);
    params.fieldReady = true;
  };

  const ready: Promise<void> = (async () => {
    if (!pool) return;
    try {
      publish(await bakeFields(pool, seed));
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      console.warn(`fieldLibrary: no moisture/canopy bake (${reason}); plain ground`);
    } finally {
      pool?.dispose();
      pool = null;
    }
  })();

  return {
    name: 'field',
    ready,
    update(): void {
      /* the field is static for a seed; nothing per frame */
    },
    dispose(): void {
      disposed = true;
      pool?.dispose();
      pool = null;
      tex?.dispose();
      tex = null;
      U.uField.value = createFieldStandIn();
      params.fieldReady = false;
    }
  };
}
