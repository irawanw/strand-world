/* heroSystem.ts (TB1) - plant the hero pair from the composition slot
 * (`?hero=1`, docs/arch/TB1_BRIEF.md): ONE hero oak (ez-tree oak_medium) and
 * four hero bushes (bush_3) in the meadow by the start cam, shaded by the
 * HERO programs (PBR bark, per-leaf hue jitter, back-light - lib/heroShade.glsl).
 *
 * Why its own system: a hand-ful of props needs none of the cell stream - no
 * buckets, no crossfade, no bake. The hero is ALWAYS the full mesh (the brief:
 * "hero far = same rule" as the P2 tree3d path, which at the meadow IS the
 * mesh), and it appears only on its URL, so the shipped page builds nothing
 * here and the golden set cannot move.
 *
 * Inputs: SystemDeps (scene/camera/renderer/config/dem). Outputs: two draws,
 * two real-mode shadow casters, one boot log line.
 *
 * Invariants:
 * - the instance record is the shipped 13-float layout (world/scatter/scatter.ts
 *   INSTANCE_STRIDE): aCuts carries the planted base (cut channels MINUS the
 *   kind's sink), so the hero stands on the drawn ground by the same rule as
 *   every streamed plant (the PV-a rule).
 * - the tree program compiles { TREE3D, HERO } with the leaf caps pinned open
 *   (uLeafCap 1, uLeafCurve beyond the world): every leaf is kept, nothing
 *   thins, and the AO pair + per-leaf normals are the shipped near bucket's -
 *   the brief's "crown AO stays, leaf normals stay".
 * - the fades are pinned beyond the world: the hero never dissolves mid-air.
 * How to change safely: positions/shape/look live in config/hero.ts; this file
 * only wires. A new uniform goes into buildMaterials() (one bag, both
 * programs). */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { resolveGlsl } from '../shared/glslIncludes';
import { U } from '../shared/uniforms';
import { makeFadeUniforms } from '../shared/vegFade';
import { makeVegMaterial, createVegGroundRig } from './vegGroundRig';
import { treeShared, syncTreeLook, type TreeShared } from './treeMaterial';
import { syncBushLook, type BushShared } from './bushMaterial';
import { BUSH_BARK } from './bushAssets';
import { registerCaster, depthMaterialFor, ALL_CASCADES } from '../shadow/shadowCasters';
import { vegCastKilled } from './vegKindShadowCast';
import { REAL_V1, shadowPassesOn } from '../../config/realism';
import { SCATTER_V1 } from '../../config/scatter';
import { createHeightField } from '../../world/height/createField';
import { HERO_V1 } from '../../config/hero';
import { HERO_PLANT_CROWN, type OakCrown } from '../../config/oakLab';
import { loadHeroAssets, type HeroAssets } from './heroAssets';
import treeVertSrc from '../../shaders/tree.vert.glsl?raw';
import treeFragSrc from '../../shaders/tree.frag.glsl?raw';
import bushVertSrc from '../../shaders/bush.vert.glsl?raw';
import bushFragSrc from '../../shaders/bush.frag.glsl?raw';
import shadowDepthSrc from '../../shaders/shadowDepth.frag.glsl?raw';
import type { System } from '../../app/systems';
import type { SystemDeps } from '../../app/systemDeps';

/** The URL switch (the brief: default OFF until the user says ship). Read the
 * same way `t3hide` is read in treeSystem.ts - a bench slot, not a Config
 * field: the live Config surface stays frozen for anything hero-only. */
export function heroOn(): boolean {
  return typeof location !== 'undefined' && new URLSearchParams(pageSearch()).get('hero') === '1';
}

/** The 13-float instance record (world/scatter/scatter.ts INSTANCE_STRIDE). */
import { I } from '../shared/instLayout';
export { I };

export function writeProp(
  buf: Float32Array, i: number, x: number, z: number,
  cuts: Float32Array, sink: number, yaw: number, scale: number
): void {
  const o = i * I.STRIDE;
  buf[o + I.XZ] = x;
  buf[o + I.XZ + 1] = z;
  buf[o + I.CUTS] = cuts[0]! - sink;
  buf[o + I.CUTS + 1] = cuts[1]! - sink;
  buf[o + I.CUTS + 2] = cuts[2]! - sink;
  buf[o + I.ROT] = Math.cos(yaw);
  buf[o + I.ROT + 1] = Math.sin(yaw);
  buf[o + I.ROT + 2] = 0; // meadow slot: no lean (the ground is open)
  buf[o + I.ROT + 3] = 0;
  buf[o + I.PARAMS] = scale;
  buf[o + I.PARAMS + 1] = 1; // tint 1: the hero wears its own colours
  buf[o + I.PARAMS + 2] = 0; // model index: one geometry per draw
  buf[o + I.BIRTH] = 0; // born at boot: fully revealed within revealS seconds
}

/** One instanced geometry over the shipped attribute contract (the same
 * interleaved record vegBucketGeometry builds, minus the stream). */
export function instanceGeo(
  src: THREE.BufferGeometry, extras: readonly string[], data: Float32Array, name: string
): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  geo.name = name;
  geo.index = src.index;
  for (const n of ['position', 'normal', 'uv', ...extras]) {
    const a = src.getAttribute(n);
    if (a) geo.setAttribute(n, a);
  }
  const ib = new THREE.InstancedInterleavedBuffer(data, I.STRIDE);
  geo.setAttribute('aXZ', new THREE.InterleavedBufferAttribute(ib, 2, I.XZ));
  geo.setAttribute('aCuts', new THREE.InterleavedBufferAttribute(ib, 3, I.CUTS));
  geo.setAttribute('aRotTilt', new THREE.InterleavedBufferAttribute(ib, 4, I.ROT));
  geo.setAttribute('aParams', new THREE.InterleavedBufferAttribute(ib, 3, I.PARAMS));
  geo.setAttribute('aBirth', new THREE.InterleavedBufferAttribute(ib, 1, I.BIRTH));
  geo.instanceCount = data.length / I.STRIDE;
  return geo;
}

/* The off-state moss mask: one white texel. With `uMoss.x` at 0 the shader never reads it,
 * but a sampler2D uniform still needs a real texture bound or WebGL warns every frame. */
const MOSS_MASK_OFF: THREE.DataTexture = (() => {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
})();

/** The two HERO programs, one shared uniform bag (they cannot disagree). Shared
 * by the game's hero slot and the tree lab (src/lab/tree), so both draw one look. */
/** The hero plant's two materials, and OAK1's lab entry point.
 *
 * `crown` is the LAST argument and defaults to `HERO_PLANT_CROWN`, which is the
 * identity: the shipped hero plant's AO pair (0.6, 1.0), no extra crown terms, no gain,
 * and the thickness `HERO_V1` already carries. The game calls this without a fourth
 * argument (HeroSystem.buildMaterials), so it cannot move; only `treelab.html` passes
 * `OAK_LAB_V1` (config/oakLab.ts), and the shader terms those values drive return on
 * their first line at zeroes. That is how the lab retunes an oak while the golden, the
 * grove and `?hero=1` stay byte-identical. */
export function createHeroMaterials(
  assets: HeroAssets, treeU: TreeShared, bushU: BushShared, crown: OakCrown = HERO_PLANT_CROWN
): [THREE.ShaderMaterial, THREE.ShaderMaterial] {
  const hero = new THREE.Vector4(
    HERO_V1.bark.tile, HERO_V1.leaf.hueJitter, crown.thickness, HERO_V1.bark.normalGain
  );
  const heroUniforms = {
    uBarkColor: { value: assets.bark.color },
    uBarkNormal: { value: assets.bark.normal },
    uBarkRough: { value: assets.bark.rough },
    uBarkAO: { value: assets.bark.ao },
    uHero: { value: hero },
    uHeroTint: { value: new THREE.Color(HERO_V1.leaf.tint[0], HERO_V1.leaf.tint[1], HERO_V1.leaf.tint[2]) },
    // TE2: the hero plant is the identity - the gains belong to the grove.
    uHeroGain: { value: new THREE.Vector3(1, crown.gain, crown.sat) },
    // OAK1-L3: the lab's crown terms. Zeroes = off, and that is what the hero plant
    // and every grove tree write (config/oakLab.ts:HERO_PLANT_CROWN).
    uLabCrown: {
      value: new THREE.Vector4(
        crown.crown[0], crown.crown[1], crown.crown[2], crown.crown[3]
      )
    },
    // OAK1-L5: the moss bag. Every shipped material writes zeroes and a 1x1 white mask,
    // and `heroMoss` returns its first argument at amount 0 - so the hero plant, the
    // grove and the golden plates keep their exact pixels. Only treelab.html overrides it.
    uMoss: { value: new THREE.Vector4(0, 0, 0, 0) },
    // A THREE.Color, like uHeroTint: the lab writes it from sRGB row values with
    // setRGB(..., SRGBColorSpace), which is what converts it to the linear light the
    // shader works in. Black = no moss tint even if a material forgot to turn it off.
    uMossColor: { value: new THREE.Color(0, 0, 0) },
    uMossMask: { value: MOSS_MASK_OFF },
    // OAK1-L7/L7b (LAB): near 3D-leaf fade, albedo, baked detail - 0/null is off; oakLeaf.ts.
    uLeaf3d: { value: new THREE.Vector4(0, 0, 0, 0) }, uLeaf3dColor: { value: new THREE.Color(0, 0, 0) }, uLeaf3dTex: { value: null as THREE.Texture | null }, uLeaf3dBands: { value: new THREE.Vector4(8, 30, 2.5, 0) }
  };
  // The hero tree: the near-bucket contract with the caps pinned OPEN (every
  // leaf kept, no thinning, no shrink) plus HERO.
  const treeMat = makeVegMaterial(
    'tree.hero', resolveGlsl(treeVertSrc), resolveGlsl(treeFragSrc),
    { ...U, ...treeU },
    {
      ...makeFadeUniforms(),
      uLeaf: { value: assets.treeLeaf },
      uLeafCap: { value: new THREE.Vector4(1, 1, 0, 1) },
      uLeafCurve: { value: new THREE.Vector4(1e9, 2e9, 3e9, 4e9) },
      uLeafTune: { value: new THREE.Vector4(1, 1, 4, 0.2) },
      uLeafMean: { value: new THREE.Color(0, 0, 0) },
      // The (interior, shell) crown AO pair, mixed by vDepth: the lab's depth lever.
      uLeafAo: { value: new THREE.Vector2(crown.leafAo[0], crown.leafAo[1]) },
      uLeafFace: { value: 0 },
      ...heroUniforms
    },
    { TREE3D: '', HERO: '' }
  );
  treeMat.uniforms.uFade!.value.set(1e9, 1);
  treeMat.uniforms.uFadeIn!.value.set(0, 0);
  const bushMat = makeVegMaterial(
    'bush.hero', resolveGlsl(bushVertSrc), resolveGlsl(bushFragSrc),
    { ...U, ...bushU },
    {
      ...makeFadeUniforms(),
      uLeaf: { value: assets.bushLeaf },
      uBark: { value: BUSH_BARK.clone() },
      ...heroUniforms
    },
    { HERO: '' }
  );
  bushMat.uniforms.uFade!.value.set(1e9, 1);
  bushMat.uniforms.uFadeIn!.value.set(0, 0);
  return [treeMat, bushMat];
}

class HeroSystem implements System {
  readonly name = 'hero';
  readonly ready: Promise<void>;
  private assets: HeroAssets | null = null;
  private readonly treeU: TreeShared = treeShared(SCATTER_V1.treeMarkAlbedo);
  private readonly bushU: BushShared = {
    ...createVegGroundRig(),
    uSway: { value: new THREE.Vector2(SCATTER_V1.bushSwayMps, SCATTER_V1.bushSwayRate) },
    uDryMix: { value: SCATTER_V1.bushDryMix }
  };
  private readonly mats: THREE.ShaderMaterial[] = [];
  private readonly geos: THREE.InstancedBufferGeometry[] = [];

  constructor(private readonly deps: SystemDeps) {
    this.ready = this.build();
  }

  private buildMaterials(assets: HeroAssets): [THREE.ShaderMaterial, THREE.ShaderMaterial] {
    const mats = createHeroMaterials(assets, this.treeU, this.bushU);
    this.mats.push(...mats);
    return mats;
  }

  /** Plant the slot on the DRAWN ground (the same CPU height field forb and
   * grass use) and add the two draws. */
  private placeProps(
    assets: HeroAssets, treeMat: THREE.ShaderMaterial, bushMat: THREE.ShaderMaterial
  ): [THREE.Mesh, THREE.Mesh] {
    const { scene, config, dem } = this.deps;
    const height = createHeightField(config.seed, dem?.map ?? null);
    const cuts = new Float32Array(3);

    const treeData = new Float32Array(I.STRIDE);
    height.cutsAt(HERO_V1.tree.x, HERO_V1.tree.z, cuts, 0);
    writeProp(treeData, 0, HERO_V1.tree.x, HERO_V1.tree.z, cuts,
      SCATTER_V1.tree.sinkFrac * assets.treeHeightM * HERO_V1.tree.scale,
      HERO_V1.tree.yaw, HERO_V1.tree.scale);
    const treeGeo = instanceGeo(
      assets.treeGeo, ['aPart', 'aHeight', 'aBark', 'aDepth', 'aRank', 'aLeafC'], treeData, 'hero_tree'
    );
    const treeMesh = new THREE.Mesh(treeGeo, treeMat);
    treeMesh.frustumCulled = false; // one prop, always wanted (the rock rule)
    scene.add(treeMesh);
    this.geos.push(treeGeo);

    const bushes = HERO_V1.bushes;
    const bushData = new Float32Array(bushes.length * I.STRIDE);
    bushes.forEach((p, i) => {
      height.cutsAt(p.x, p.z, cuts, 0);
      writeProp(bushData, i, p.x, p.z, cuts,
        SCATTER_V1.bush.sinkFrac * assets.bushHeightM * p.scale, p.yaw, p.scale);
    });
    const bushGeo = instanceGeo(assets.bushGeo, ['aPart', 'aHeroC'], bushData, 'hero_bush');
    const bushMesh = new THREE.Mesh(bushGeo, bushMat);
    bushMesh.frustumCulled = false;
    scene.add(bushMesh);
    this.geos.push(bushGeo);
    return [treeMesh, bushMesh];
  }

  /** CP1.4 rule: the hero casts like its kind (tree everywhere, bush
   * everywhere), and `?rk=TREE` / `?rk=BUSH` attribute it like every caster. */
  private armCasters(treeMesh: THREE.Mesh, bushMesh: THREE.Mesh): void {
    if (!shadowPassesOn()) return;
    const depthFrag = resolveGlsl(shadowDepthSrc);
    const defines = { ALPHA_TEX: 'uLeaf', ALPHA_LEAF: '' };
    const treeCache = new Map<THREE.Material, THREE.ShaderMaterial>();
    const bushCache = new Map<THREE.Material, THREE.ShaderMaterial>();
    registerCaster({
      provider: () => (REAL_V1.shadow.casters.tree && !vegCastKilled('TREE') ? [treeMesh] : []),
      depthFor: (m) => depthMaterialFor(m as THREE.ShaderMaterial, treeCache, depthFrag, defines),
      cascades: ALL_CASCADES
    });
    registerCaster({
      provider: () => (REAL_V1.shadow.casters.bush && !vegCastKilled('BUSH') ? [bushMesh] : []),
      depthFor: (m) => depthMaterialFor(m as THREE.ShaderMaterial, bushCache, depthFrag, defines),
      cascades: ALL_CASCADES
    });
  }

  private async build(): Promise<void> {
    const assets = await loadHeroAssets(this.deps.renderer);
    this.assets = assets;
    const [treeMat, bushMat] = this.buildMaterials(assets);
    const [treeMesh, bushMesh] = this.placeProps(assets, treeMat, bushMat);
    this.armCasters(treeMesh, bushMesh);
    console.info(
      `[hero] oak_medium tree ${assets.treeHeightM.toFixed(1)} m + bush_3 x${HERO_V1.bushes.length} ` +
        `(${assets.tris} tris, HERO: PBR bark + hue jitter + back-light); ` +
        `tree at ${HERO_V1.tree.x},${HERO_V1.tree.z}`
    );
  }

  update(): void {
    if (!this.assets) return;
    const cam = this.deps.camera.position;
    this.treeU.uCamXZ.value.set(cam.x, cam.z);
    this.bushU.uCamXZ.value.set(cam.x, cam.z);
    syncTreeLook(this.treeU);
    syncBushLook(this.bushU);
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.assets?.dispose();
  }
}

/** Build the hero system (only ever called behind `heroOn()`, systems.ts). */
export function createHeroSystem(deps: SystemDeps): System {
  return new HeroSystem(deps);
}
