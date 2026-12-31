/* systemDeps.ts - the constructor inputs every world system shares.
 * Purpose: one typed record for the scene, camera, renderer, params, config and
 * DEM source that `createSystems` hands to the atmosphere, surface and ground-cover
 * factories. Before this, every factory repeated the same six-parameter list, so a
 * change to the list had to be made in six places (and the structure gate flagged
 * the copies).
 * Inputs: built once per App in `app/systems.ts`; the fields are the SAME objects
 * the old positional calls passed, never copies.
 * Outputs: a type only. A factory may destructure what it needs; a system that
 * needs more (the veg pool, the frame budget, the GPU timer) still takes those as
 * explicit extra parameters, because they are per-App choices, not world state.
 * Invariants: `dem` is null when no survey grid was fetched (the pure procedural
 * world); nothing here is mutated after construction.
 * How to change safely: add a field only when more than one factory needs it; keep
 * the order in `createSystems` and the object literal in step so a mis-wired call
 * is a type error. */
import type * as THREE from 'three';
import type { Config } from '../core/config';
import type { DemSource } from '../world/dem/demMap';
import type { Params } from './params';
import type { GpuGovernor } from '../lod/gpuGovernor';

export interface SystemDeps {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  params: Params;
  config: Config;
  dem: DemSource | null;
  /** OAK4-H: the one shared screen-error scale, driven by the frame-time governor. */
  governor: GpuGovernor;
}
