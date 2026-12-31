/* vegKindShadowCast.ts - a streamed vegetation kind as a shadow caster (RL1 CP1.4).
 * Purpose: the trees and the shrubs throw their shadows. Both kinds stream per cell, so
 * a caster here is a PROVIDER over the stream's current buckets plus the shared depth
 * variant of their materials (`render/shadow/shadowCasters`), which is what a rock does
 * from scatterSystem.ts. It lives in its own file because the same code serves every kind
 * that opts in, and the two kind specs then differ by one line of data.
 * Inputs: one entry per LOD that casts, declared by the kind's VegKindSpec; the stream,
 * handed over by VegStreamSystem once its buckets exist (they start empty - the provider
 * is re-read every pass, so registering before the assets land is fine).
 * Outputs: entries in render/shadow/shadowCasters, drawn by shadowSystem each cascade.
 * Invariants: nothing registers unless `?real=1` AND the kind's `shadow.casters` flag, so
 * a live page pays nothing; the depth material is made once per main material and cached
 * for the life of the page (the pass swaps materials every frame and must not allocate);
 * `alphaTex` names the coverage sampler of THAT lod - a bush mesh cuts on the leaf sprite
 * and its distant card on the baked atlas, and `leafGated` says whether the mesh also
 * carries solid bark, which must never be cut (see shadowDepth.frag.glsl).
 * How to change safely: a kind that casts solid geometry (a palm trunk, CP1.5) passes
 * `alphaTex: null` and needs no cut at all; if a lod must stop casting, drop its entry -
 * never leave a registered caster whose provider yields meshes still on the shadow layer. */
import * as THREE from 'three';
import { realOn } from '../../config/realism';
import { resolveGlsl } from '../shared/glslIncludes';
import { realKilled } from '../shared/realDefines';
import { depthMaterialFor, registerCaster } from '../shadow/shadowCasters';
import type { CellStream } from './cellStream';
import shadowDepthSrc from '../../shaders/shadowDepth.frag.glsl?raw';

const SHADOW_DEPTH_FRAG = resolveGlsl(shadowDepthSrc);

/** `?rk=TREE` / `?rk=BUSH` / `?rk=IMPOSTOR` / `?rk=PALM` also switch that kind's caster off.
 * A caster is not a shader term - no define reaches it - so the kill is read here, once, at
 * boot, which is what makes the URL the attribution arm at f1 (trees alone, shrubs alone,
 * both, the billboards alone) (CP1.4, widened for CP1.5).
 * It shipped reading `killDefines` with the default `KILL_` prefix and matched nothing -
 * 34 programs with the kill on the URL, 31 with the config flag off - so the read now goes
 * through `realKilled`, which owns the real-mode prefix for both CPU-side arms. */
export function vegCastKilled(name: 'TREE' | 'BUSH' | 'IMPOSTOR' | 'PALM'): boolean {
  return realKilled(name);
}

/** One LOD of a kind, as a caster. */
export interface VegKindShadowCaster {
  /** the `REAL_V1.shadow.casters` flag that owns this kind (false = no registration) */
  readonly enabled: () => boolean;
  /** only buckets whose geometry name ends with this draw into the maps (`_mesh`) */
  readonly nameSuffix: string;
  /** the coverage sampler to cut on, or null when the geometry is solid */
  readonly alphaTex: string | null;
  /** true when the same mesh holds solid bark and alpha-cut leaf cards */
  readonly leafGated: boolean;
  /** bitmask of cascades, bit i = cascade i (`shadowCasters.NEAR_CASCADES`) */
  readonly cascades: number;
}

/** Register one LOD of a streamed kind; a no-op on a live URL or a killed flag. */
export function armVegKindShadowCaster(stream: CellStream, c: VegKindShadowCaster): void {
  if (!realOn() || !c.enabled()) return;
  const depthCache = new Map<THREE.Material, THREE.ShaderMaterial>();
  const defines: Record<string, string> = {};
  if (c.alphaTex !== null) defines['ALPHA_TEX'] = c.alphaTex;
  if (c.leafGated) defines['ALPHA_LEAF'] = '';
  registerCaster({
    provider: () => [...stream.drawMeshes()].filter((m) => m.geometry.name.endsWith(c.nameSuffix)),
    depthFor: (m) =>
      depthMaterialFor(m as THREE.ShaderMaterial, depthCache, SHADOW_DEPTH_FRAG, defines),
    cascades: c.cascades
  });
}
