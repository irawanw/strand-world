/* rtTrees.ts — R4 step 2a (playbook §7): trees in the GAME WebGPU path, ?rt=1 only.
 * The NEAR mesh is the EXACT source the impostor atlas was baked from (oakAtlasSource in
 * buildOakPack.ts): one merged geometry with aPart (1 = leaf quad, 0 = wood) and the same
 * leafTex/leafColor/barkColor bakePackAtlas.ALBEDO_FRAG uses, so near and far match (C5).
 * Far proxy is still the cheap stand-in until 2b installs the impostor march.
 * Invariants: nothing added unless ?rt=1; complementary IGN dither (near+far=1); placement is
 * seeded from core/rng. How to change safely: keep the bake-source/material pair in lockstep
 * with bakePackAtlas.ALBEDO_FRAG and the variant's seed/heightM from OAK_VARIANTS. */
import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { registerCaster, ALL_CASCADES } from '../shadow/shadowCasters';
import { attribute, interleavedGradientNoise, screenCoordinate, select, step, texture, uniform, uv } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { System } from '../../app/systems';
import type { Config } from '../../core/config';
import type { DemSource } from '../../world/dem/demMap';
import { rand } from '../../core/rng';
import { createHeightField } from '../../world/height/createField';
import { loadPack } from '../veg/pack/packLoader';
import { oakAtlasSource } from '../veg/pack/buildOakPack';
import { OAK_VARIANTS } from '../veg/pack/bakePack';
import { hideFromSeaPass } from '../shared/seaPassHidden';

const GROVE = { count: 24, rMin: 12, rMax: 90, seed: 0x52540031 } as const;
const BAND_M = 12;
type FadeUniform = ReturnType<typeof uniform>;
const asFloat = (u: FadeUniform) => u as unknown as Parameters<typeof step>[1];

/** fade = 1 near, 0 far (playbook NEAR RULE height-scaled radius, 12 m band). */
export function nearFade(dist: number, height: number): number {
  const near = 30 * Math.min(1.2, Math.max(0.25, height / 16));
  return 1 - Math.min(1, Math.max(0, (dist - near) / BAND_M));
}

/** The bake's ALBEDO_FRAG as a NodeMaterial: leaf = leafColor * tex.rgb, wood = barkColor;
 *  leaf quads carry the silhouette in GEOMETRY (tex alpha is 255), so no alpha test is needed. */
function oakMaterial(src: ReturnType<typeof oakAtlasSource>, u: FadeUniform, keepNear: boolean): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const part = attribute('aPart', 'float') as Node<'float'>;
  const leaf = uniform(new THREE.Vector3(src.leafColor.r, src.leafColor.g, src.leafColor.b));
  const bark = uniform(new THREE.Vector3(src.barkColor.r, src.barkColor.g, src.barkColor.b));
  const tex = texture(src.leafTex, uv());
  m.colorNode = select(part.greaterThan(0.5), leaf.mul(tex.rgb), bark);
  const ign = interleavedGradientNoise(screenCoordinate.xy);
  m.opacityNode = keepNear ? step(ign, asFloat(u)) : step(asFloat(u), ign);
  return m;
}

interface Pair {
  near: THREE.Mesh; far: THREE.Mesh; pos: THREE.Vector3; h: number;
  nearU: FadeUniform; farU: FadeUniform;
  nearMat: MeshStandardNodeMaterial; farMat: MeshStandardNodeMaterial;
}

export function createRtTrees(
  scene: THREE.Scene, camera: THREE.PerspectiveCamera, config: Config, dem: DemSource | null
): System {
  const pairs: Pair[] = [];
  let disposed = false;
  const height = createHeightField(config.seed, dem?.map ?? null);
  const cuts = new Float32Array(3);

  void (async () => {
    try {
      await loadPack(`${import.meta.env.BASE_URL.replace(/\/$/, '')}/packs`, 'oak', 0);
      if (disposed) return;
      const variant = OAK_VARIANTS[0]!; // oak-0: seed 7, height 6 m
      const src = oakAtlasSource(variant.seed, variant.heightM);
      src.geometry.computeBoundingBox();
      const rawH = src.geometry.boundingBox!.max.y - src.geometry.boundingBox!.min.y;
      const by = src.geometry.boundingBox!.min.y; // bake origin is NOT the trunk base
      const scale = 12 / Math.max(rawH, 0.1); // to a 12 m oak in the scene
      const origin = new THREE.Vector3(-1828, 0, -3984);
      for (let i = 0; i < GROVE.count; i++) {
        const a = rand(GROVE.seed, 0x4f414b47, i, 0) * Math.PI * 2;
        const r = GROVE.rMin + (GROVE.rMax - GROVE.rMin) * Math.sqrt(rand(GROVE.seed, 0x4f414b47, i, 1));
        const x = origin.x + Math.cos(a) * r, z = origin.z + Math.sin(a) * r;
        height.cutsAt(x, z, cuts, 0);
        const y = cuts[0]!;
        if (y <= 0.8) continue;
        const p: Pair = {
          near: new THREE.Mesh(), far: new THREE.Mesh(), pos: new THREE.Vector3(x, y, z), h: 12,
          nearU: uniform(1), farU: uniform(1), nearMat: null!, farMat: null!
        };
        p.nearMat = oakMaterial(src, p.nearU, true);
        p.farMat = oakMaterial(src, p.farU, false);
        p.near = new THREE.Mesh(src.geometry, p.nearMat);
        // far proxy: same geometry/material family for now; 2b replaces it with the march.
        p.far = new THREE.Mesh(src.geometry, p.farMat);
        p.near.position.set(p.pos.x, p.pos.y - by * scale, p.pos.z);
        p.far.position.copy(p.near.position);
        p.near.scale.setScalar(scale); p.far.scale.setScalar(scale);
        scene.add(p.near, p.far);
        // X10SEA_R3 R1: the sea's refraction and mirrored passes draw TERRAIN ONLY here.
        // At 0.35 a 12 m oak is a few texels, and every tree is a full per-camera
        // instance rebuild; the mirror also had no way to cull the ring. Same tier as
        // the other sub-texel green (shared/seaPassHidden.ts).
        hideFromSeaPass(p.near, 'subTexel');
        hideFromSeaPass(p.far, 'subTexel');
        pairs.push(p);
      }
      // R4-P2: the same merged bake-source geometry casts into the sun's depth maps.
      // A plain depth NodeMaterial is enough: the silhouette is in the geometry (leaf
      // quads carry alpha=255), so no cutout/alpha-test variant is needed. registered
      // once at load; the provider yields the live mesh list (no per-frame allocation).
      const depthMat = new MeshBasicNodeMaterial({ colorWrite: false, side: THREE.DoubleSide });
      const casterMeshes: THREE.Mesh[] = []; // reused every pass: no per-frame allocation
      registerCaster({
        provider: () => {
          casterMeshes.length = 0;
          for (const p of pairs) casterMeshes.push(p.near, p.far);
          return casterMeshes;
        },
        depthFor: () => depthMat,
        cascades: ALL_CASCADES
      });
      console.log('[RT4] trees loaded', pairs.length, 'bake-source oaks');
    } catch (e) {
      console.warn('[RT4] tree bake source failed:', String(e).slice(0, 160));
    }
  })();

  return {
    name: 'rt-trees',
    update(): void {
      for (const p of pairs) {
        const f = nearFade(camera.position.distanceTo(p.pos), p.h);
        p.nearU.value = f; p.farU.value = f;
      }
    },
    dispose(): void {
      disposed = true;
      for (const p of pairs) { scene.remove(p.near, p.far); p.nearMat.dispose(); p.farMat.dispose(); }
    }
  };
}
