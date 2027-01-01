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
 * The map wraps round the player (core/wrap.ts) and is baked again when they leave its middle or the
 * ground window slides; the shader reads it by world position either way.
 * A later bake eases in, so ground that got finer far away changes without a jump.
 * How to change safely: `groundShade()` and tsl/slopeKeyTsl.ts are the readers. */
import * as THREE from 'three';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import { bakeFields, createFieldPool } from '../../workers/fieldPool';
import type { FieldBake, FieldProgress } from '../../workers/fieldJob';
import type { WorkerPool } from '../../workers/pool';
import type { DemSource } from '../../world/dem/demMap';
import { createFieldStandIn, createFieldTexture } from './fieldTexture';
import { U } from '../shared/uniforms';
import { wrapCentre } from '../../core/wrap';
import { installSlopeKeyNormals } from '../shared/slopeKeyMap';

/** A new bake turns into view over this long, in steps this far apart, ms. */
const EASE = { ms: 2400, stepMs: 120 };
/** From this share of changed texels on it is another place: nothing to ease from. */
const ELSEWHERE = 0.4;

/** Moves the texture's bytes to `to`; the returned step says false once they are there. */
function startEase(tex: THREE.DataTexture, to: Uint8Array): (ms: number) => boolean {
  const from = (tex.image.data as Uint8Array).slice(), now = from.slice();
  const a = new Uint32Array(from.buffer), b = new Uint32Array(to.buffer, to.byteOffset, a.length);
  let count = 0;
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) count++;
  const at = new Uint32Array(count), t0 = performance.now();
  for (let k = 0, q = 0; k < a.length; k++) if (a[k] !== b[k]) at[q++] = k * 4;
  let last = count > ELSEWHERE * a.length ? -Infinity : t0;
  return (ms) => {
    if (ms - last < EASE.stepMs) return true;
    const u = last === -Infinity ? 1 : Math.min(1, (ms - t0) / EASE.ms);
    last = ms;
    for (const k of at) for (let c = k; c < k + 4; c++) now[c] = from[c]! + (to[c]! - from[c]!) * u + 0.5;
    tex.image.data = now as Uint8Array<ArrayBuffer>;
    tex.needsUpdate = true;
    return u < 1;
  };
}

export function createFieldLibrary(
  seed: number,
  params: Params,
  dem: DemSource | null = null,
  camera: THREE.Camera | null = null
): System {
  let pool: WorkerPool<FieldBake, FieldProgress> | null = createFieldPool(dem);
  let tex: THREE.DataTexture | null = null;
  let ease: ((ms: number) => boolean) | null = null;
  let centre: readonly [number, number] = [0, 0], busy = true, again = false;

  const publish = (bake: FieldBake): void => {
    if (!pool) return; // a late bake must not rebind after dispose()
    if (tex) ease = startEase(tex, bake.data); else U.uField.value = tex = createFieldTexture(bake);
    installSlopeKeyNormals(bake.normals);
    params.fieldMs = Math.round(bake.ms);
    params.fieldReady = true;
  };
  /** Bake the square around `centre`. */
  const bake = async (): Promise<void> => {
    if (!pool) return;
    busy = true;
    try {
      publish(await bakeFields(pool, seed, undefined, centre));
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      console.warn(`fieldLibrary: no moisture/canopy bake (${reason}); plain ground`);
    } finally { busy = false; }
    if (again) { again = false; void bake(); }
  };
  const p = camera?.position;
  if (p) centre = wrapCentre(centre, p.x, p.z);
  const ready = bake();
  dem?.onSlide?.(() => { if (busy) again = true; else void bake(); }); // the far part of the square now has finer ground

  return {
    name: 'field',
    ready,
    update(): void {
      if (ease?.(performance.now()) === false) ease = null;
      if (busy || !p) return;
      const next = wrapCentre(centre, p.x, p.z);
      if (next !== centre) { centre = next; void bake(); }
    },
    dispose(): void {
      pool?.dispose();
      pool = null;
      tex?.dispose();
      tex = null;
      U.uField.value = createFieldStandIn();
      params.fieldReady = false;
    }
  };
}
