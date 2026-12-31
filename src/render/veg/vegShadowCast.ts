/* vegShadowCast.ts - the flowers as shadow casters (RL1 CP1.6, docs/realism/R1_light_shadow.md).
 * Purpose: put the forb field and the near-head meshes into the sun's depth maps, so a dandelion
 * throws a stem shadow and the sward around it darkens. It lives here, not in forbSystem.ts /
 * nearHeadSystem.ts, because both of those files sit at the structure_check line cap; both
 * groups are public on purpose so this file can walk them.
 * Inputs: the two systems, once, at boot, from app/systems.ts.
 * Outputs: two entries in render/shadow/shadowCasters, drawn by shadowSystem every pass.
 * Invariants: nothing registers unless `?real=1` AND `REAL_V1.shadow.casters.forb`, so a live
 * page pays nothing; cascade 0 only - a forb is under a metre tall and cascade 2's 0.42 m texel
 * would spend a whole map on a speck; the depth material is made per main material and cached
 * for the life of the page because the pass swaps materials every frame and must not allocate;
 * stems, leaves and heads are geometry, not alpha-tested cards, so the shared
 * shadowDepth.frag variant works unchanged. How to change safely: the pass sets the caster
 * layer bit and restores the material itself, and the renderer skips an invisible object, so
 * neither is checked here; if a species ever grows an alpha card, its caster needs an ALPHA_TEX
 * depth variant or it will cast a full quad. */
import * as THREE from 'three';
import { REAL_V1, realOn } from '../../config/realism';
import { resolveGlsl } from '../shared/glslIncludes';
import { depthMaterialFor, registerCaster } from '../shadow/shadowCasters';
import shadowDepthSrc from '../../shaders/shadowDepth.frag.glsl?raw';
import type { ForbSystem } from './forbSystem';
import type { NearHeadSystem } from './nearHeadSystem';

const SHADOW_DEPTH_FRAG = resolveGlsl(shadowDepthSrc);

/** Cascade 0 only (bit 0 = the near split): the only map where a flower resolves. */
const NEAR_CASCADE_ONLY = 1;

function meshesOf(group: THREE.Group): THREE.Mesh[] {
  return group.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh);
}

/** Register both flower draws as casters; a no-op on a live URL. */
export function armVegShadowCasters(forb: ForbSystem, heads: NearHeadSystem): void {
  if (!realOn() || !REAL_V1.shadow.casters.forb) return;
  for (const group of [forb.group, heads.group]) {
    const depthCache = new Map<THREE.Material, THREE.ShaderMaterial>();
    registerCaster({
      provider: () => meshesOf(group),
      depthFor: (m) => depthMaterialFor(m as THREE.ShaderMaterial, depthCache, SHADOW_DEPTH_FRAG, {}),
      cascades: NEAR_CASCADE_ONLY
    });
  }
}
