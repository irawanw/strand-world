/* ptStand.ts - the ProcThreeTree stand: instanced PT LOD buckets over habitat sites.
 * Purpose: PT.8b's ONE habitat forest. There is no test stand and no hero slot:
 * mesh trees are PtPool CLAIMS around the camera from the oakSites records
 * (PT.8a), drawn as three instanced LOD buckets (wood+leaf per level, planTreeLODs
 * 'full' geometry) with the live hand-off machinery (lodBands(OAK_PIXEL_RULE) +
 * advanceLod hysteresis per tree, hero-radius band + hero cap forced to L0).
 * Claim budget (tri-capped, tuned for >= 40 fps at the 3060 standing cams):
 * at most 8 L0 + 60 L1 + 44 L2 mesh trees - the rest of the ring stays impostor.
 * Claimed sites hide their nearest field-impostor instance (keep -1), released
 * beyond the ring. The far impostor field still mounts via finishStandSetup over
 * a shim stand (PT.8c replaces its source with a PT runtime bake).
 * PT.10L hand-off: levels are capped by distance RANK (nearest fill L0, L1, L2),
 * claims release with a distance slack, and the field impostor dithers out/in
 * over HANDOFF_FADE_S under a claimed/released mesh (no one-frame pop).
 * Simplifications vs the live stand: no mesh<->mesh crossfade between levels, level-3 band clamps to L2 here (the impostor takes over past
 * the claim ring instead), wind gust phase uses the mesh origin only.
 * Inputs: built PT LOD geometries (ptBuild), ptMaterials, oakSites records.
 * Outputs: PtStand { update(camPos, dt), setFieldApi, meshes, dispose() }.
 * Invariants: instance matrices rewrite ONLY on membership/level change; bucket
 * counts always equal membership; every mesh is hidden from the sea passes;
 * claimed impostor keeps are always restored on release/dispose.
 * How to change safely: keep band semantics = forestLod's (same decider/bands). */
import * as THREE from 'three';
import * as T from 'three/tsl';
import { StorageInstancedBufferAttribute } from 'three/webgpu';
import { bayer4 } from '../../render/shared/ditherTsl';
import { trackInstanceMatrix } from '../../render/tsl/uniformUploads';
import { setImpostorNearHole } from '../../render/veg/pack/impostorBlendTsl';
import { setPtTreeFarLook } from '../../config/impostorLook';
import { MESH_LEAF_V1 } from '../../config/canopy';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';
import { lodBands, OAK_PIXEL_RULE } from '../../lod/pixelRule';
import { VEG_AA_V1 } from '../../config/vegAa';
import { PtPool, meshRadiusForView, type PtShadeFit, LEVELS, CAP_L0, CAP_L1, CAP_L2, NEAR_SHADOW_M,
  NEAR_SHADOW_LEVEL, POOL_SLOTS, type PtFieldApi } from './ptPool';
import { hideFromSeaPass } from '../../render/shared/seaPassHidden';
import { registerCaster, FAR_CASCADES } from '../../render/shadow/shadowCasters';
import { OAK_MIX } from '../../world/scatter/oakMix';
import { primaryOf } from '../../world/scatter/variantMix';
import { WATER_V1 } from '../../config/water';
import { createHeightField } from '../../world/height/createField';
import { decodeDem, decodeDemHeader } from '../../world/dem/demMap';
import { trailShapeOf } from '../../world/habitat/trail';
import { MEADOW_SLOPE_V1 } from '../../config/habitat/compositions/meadowSlope';
import { MEADOW_TRAIL_STYLE } from '../../config/habitat/compositions/meadowSlopeTrail';
import { trailBayFromStyle } from '../../world/habitat/trailBay';
import { U } from '../../render/shared/uniforms';
import { REAL_V1 } from '../../config/realism';
import { sliceSphere } from '../../render/shadow/cascadeFit';
import { bakeSlopeKeyMap, installSlopeKeyNormals } from '../../render/tsl/slopeKeyTsl';

/** Slack on cascade 0's fit radius for the texel snap + one frame of camera motion, metres. */
const C0_MARGIN_M = 2;
import { buildOakSitesPar, type PtLod } from './ptBuild';
import { woodBaseRadius } from '../../world/scatter/slopeSeat';
import type { PtMaterials } from './ptMaterials';
import { ptOakVariantScale } from '../../config/ptOakVariants';
import { mergeVariantLods } from './ptVariantDraw';
import { hasIndirectFirstInstance, variantLayers } from './ptStandVariants';
import { arrayVariantsOf, assignLayers, fieldLayers, growFieldTrees, logPlanted, speciesMaterials } from './ptFieldTrees';
import { joinStands, lightSpecies } from './ptStandJoin';
import { fillCanopy } from '../../render/scatter/rockSkin';
import { woodMapBytes } from '../../world/dem/woodMapUrl';
import type { FieldMountOpts } from '../../render/scatter/fieldForestSetup';
import type { LoadedPack } from '../../render/veg/pack/packLoader';

export type { PtFieldApi } from './ptPool';

export interface PtStandInfo {
  /** Active mesh/impostor switch radius after the claim cap, metres. */
  meshR: number;
  /** Pixel-rule base radius before the claim cap, metres. */
  baseMeshR: number;
  claims: number;
  slots: number;
  l0: number;
  l1: number;
  l2: number;
}

export interface PtStand {
  update(camPos: THREE.Vector3, dt: number): void;
  /** Attach the field impostor API: claimed sites hide their nearest impostor. */
  setFieldApi(api: PtFieldApi | null): void;
  /** Active impostor near hole [x, y] metres (follows meshR / cap shrink). */
  nearHole(): readonly [number, number];
  /** CP12-C telemetry: mesh radius and claim/bucket counts. */
  info(): PtStandInfo;
  readonly meshes: THREE.Object3D[];
  dispose(): void;
}

/** The six instanced bucket meshes (wood+leaf per level), sea-hidden, casters on. */
/** Past 1024 instances three moves the matrices from a uniform buffer into 4 instanced
 *  VERTEX buffers (three Instance.js), and the PT meshes then exceed WebGPU's 8 vertex
 *  buffers (pipeline invalid, measured with ?ptCap=3000). A storage buffer has no such
 *  limit; ptMaterials instanceMatrixOf reads it the same way three does. */
const UNIFORM_MATRIX_LIMIT = 1024;
function useStorageMatrices(m: THREE.InstancedMesh, capacity: number): void {
  if (capacity <= UNIFORM_MATRIX_LIMIT) return;
  m.instanceMatrix = new StorageInstancedBufferAttribute(new Float32Array(capacity * 16), 16) as never;
}

function makeBuckets(scene: THREE.Scene, lods: readonly PtLod[], mats: PtMaterials, capacity: number,
  liteLeaf = false):
  { buckets: { wood: THREE.InstancedMesh; leaf: THREE.InstancedMesh }[]; meshes: THREE.Object3D[] } {
  const buckets: { wood: THREE.InstancedMesh; leaf: THREE.InstancedMesh }[] = [];
  const meshes: THREE.Object3D[] = [];
  for (let lv = 0; lv < LEVELS; lv++) {
    const wood = new THREE.InstancedMesh(lods[lv]!.wood, mats.bark, capacity);
    // PT.8i arm b: L1/L2 leaves take the lite material (no normal/ORM fetches).
    const leaf = new THREE.InstancedMesh(lods[lv]!.leaf, lv >= 1 && liteLeaf ? mats.leafLite : mats.leaf, capacity);
    for (const m of [wood, leaf]) {
      useStorageMatrices(m, capacity);
      trackInstanceMatrix(m); // setCount() bumps the version after every write
      const fade = new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(1), 1);
      // Static usage: writeInto() bumps needsUpdate only when it rewrites the fade,
      // while a DynamicDrawUsage buffer is re-uploaded on every render() on WebGPU.
      m.geometry.setAttribute('iFade', fade);
      m.frustumCulled = false;
      m.castShadow = true; // PT.4: casters registered in buildPtStand (depth twins)
      m.receiveShadow = true;
      m.count = 0;
      hideFromSeaPass(m, 'subTexel');
      scene.add(m);
      meshes.push(m);
    }
    buckets.push({ wood, leaf });
  }
  return { buckets, meshes };
}

/** PT.10L level crossfade mask on the stand's MAIN materials (the depth twins stay
 * solid: a fading tree casts from both levels, a union). Reads the bucket's
 * per-instance iFade: f in [0,1] keeps the pixel where bayer <= f (dither in),
 * f in [2,3] keeps it where bayer > f - 2 (the exact complement, dither out);
 * 1 = solid. Only the stand sets it: the PT lab draws these materials on plain
 * meshes without the attribute. */
export function installLevelFadeMask(materials: ReadonlyArray<{ maskNode: unknown }>): void {
  const mask = T.Fn(() => {
    const f = T.attribute('iFade', 'float');
    const b = bayer4(T.screenCoordinate.xy);
    return T.select(f.lessThan(1.5), b.lessThanEqual(f), b.greaterThan(f.sub(2)));
  })();
  for (const m of materials) m.maskNode = mask;
}

/** PT.10L: the cascade-0 shadow-only pair (NEAR_SHADOW_LEVEL geometry, no camera layer). */
function makeShadowBucket(scene: THREE.Scene, lods: readonly PtLod[], mats: PtMaterials, capacity: number):
  { wood: THREE.InstancedMesh; leaf: THREE.InstancedMesh } {
  // own geometry: the visible L2 bucket's carries the iFade instance attribute
  const wood = new THREE.InstancedMesh(lods[NEAR_SHADOW_LEVEL]!.wood.clone(), mats.bark, capacity);
  const leaf = new THREE.InstancedMesh(lods[NEAR_SHADOW_LEVEL]!.leaf.clone(), mats.leafLite, capacity);
  for (const m of [wood, leaf]) {
    useStorageMatrices(m, capacity);
    trackInstanceMatrix(m);
    m.frustumCulled = false;
    m.castShadow = true;
    m.count = 0;
    m.layers.disableAll(); // no main/sea camera draws it; the shadow pass enables SHADOW_LAYER
    m.name = 'pt.nearShadowOnly';
    scene.add(m);
  }
  return { wood, leaf };
}

/** Main-camera draws of a stand before its empty buckets stop drawing a zero-size stand-in tree.
 *  three builds a material's shaders at its first DRAW: a species first met on a walk froze it
 *  for 0.5-0.7 s (12-31 dense wood). A few frames, because the shadow cascades take turns. */
const WARM_DRAWS = 8;
/** `on` until the stand's buckets were drawn WARM_DRAWS times; finish() is true on that one frame.
 *  The bounds are a sort key only (never culled): three measured each merged tree at first draw. */
function warmStand(all: readonly THREE.InstancedMesh[], bounds: THREE.Sphere): { on: boolean; finish(): boolean } {
  let draws = 0;
  for (const m of all) {
    m.geometry.boundingSphere = bounds;
    m.onAfterRender = () => { draws++; };
  }
  return { on: true, finish() {
    if (!this.on || draws < WARM_DRAWS * all.length) return false;
    this.on = false;
    for (const m of all) m.onAfterRender = () => { /* warm */ };
    return true;
  } };
}

/** 12-29 walk hitch: upload only the k live instances (matrices + iFade), not the whole
 *  capacity - 8 full 224 KB buffers per rebuild stalled the WebGPU queue (slowcall.mjs). */
function setCount(b: { wood: THREE.InstancedMesh; leaf: THREE.InstancedMesh }, live: number, warm = false): void {
  const k = Math.max(live, warm ? 1 : 0);
  for (const m of [b.wood, b.leaf]) {
    if (k > live) (m.instanceMatrix.array as Float32Array).fill(0, 0, 16); // the zero-size stand-in
    m.count = k; m.visible = k > 0;
    const fade = m.geometry.getAttribute('iFade') as THREE.InstancedBufferAttribute | undefined;
    for (const [a, w] of [[m.instanceMatrix, 16], [fade, 1]] as const) {
      if (!a) continue;
      a.clearUpdateRanges();
      if (k > 0) { a.addUpdateRange(0, k * w); a.needsUpdate = true; }
    }
  }
}

/** Local bounding sphere over every variant's L0 tree, grown by the largest variant size. */
function variantSphere(lodsV: ReadonlyArray<readonly PtLod[]>): THREE.Sphere {
  const bs = new THREE.Box3();
  for (const g of lodsV.flatMap((l) => [l[0]!.wood, l[0]!.leaf])) { g.computeBoundingBox(); bs.union(g.boundingBox!); }
  const s = bs.getBoundingSphere(new THREE.Sphere());
  s.radius *= Math.max(...lodsV.map((_, v) => ptOakVariantScale(v)));
  return s;
}

/** FLY CP12-C: mesh radius + LOD bands recompute ONLY on resize/fov/config change. */
function makeViewSync(camera: THREE.PerspectiveCamera, getScreenH: () => number,
  apply: (bands: ReturnType<typeof lodBands>, radiusM: number) => void): () => void {
  let lastFov = camera.fov, lastH = getScreenH();
  let lastCrown = VEG_AA_V1.ptCrownHM, lastMinPx = VEG_AA_V1.ptMeshMinPx;
  let lastMinM = VEG_AA_V1.ptMeshRadiusClampM[0], lastMaxM = VEG_AA_V1.ptMeshRadiusClampM[1];
  return () => {
    const h = getScreenH();
    const c = VEG_AA_V1;
    if (camera.fov === lastFov && h === lastH && c.ptCrownHM === lastCrown
      && c.ptMeshMinPx === lastMinPx && c.ptMeshRadiusClampM[0] === lastMinM
      && c.ptMeshRadiusClampM[1] === lastMaxM) return;
    lastFov = camera.fov; lastH = h; lastCrown = c.ptCrownHM; lastMinPx = c.ptMeshMinPx;
    lastMinM = c.ptMeshRadiusClampM[0]; lastMaxM = c.ptMeshRadiusClampM[1];
    apply(lodBands(OAK_PIXEL_RULE, camera.fov, h), meshRadiusForView(camera.fov, h, c));
  };
}

export function buildPtStand(scene: THREE.Scene, lodsIn: readonly PtLod[] | ReadonlyArray<readonly PtLod[]>,
  mats: PtMaterials, sites: Float32Array, opts: { camera: THREE.PerspectiveCamera; screenH: number | (() => number);
    camPos0: THREE.Vector3; liteLeaf?: boolean; cap0?: number; cap1?: number; cap2?: number;
    /** user 12-29 oak variants: the variant (index into lodsIn) of site i; absent = variant 0. */
    variantOf?: Uint8Array;
    owns?: (site: number) => boolean; // the sites this stand may claim; absent = every site
    /** user 12-29 "fix fps": one mesh per level draws every variant (ptVariantDraw). */
    mergeDraw?: boolean }): PtStand {
  // One pool claims over ALL sites (one claim cap, one mesh radius, one impostor hole, the same
  // level caps); each variant only owns its own bucket set, filled through the pool's take filter.
  const lodsV = (Array.isArray(lodsIn[0]) ? lodsIn : [lodsIn]) as ReadonlyArray<readonly PtLod[]>;
  const { camera, variantOf: vOf } = opts;
  const mergedV = opts.mergeDraw === true && lodsV.length > 1 && vOf ? mergeVariantLods(lodsV) : null;
  const drawV = mergedV ? [mergedV.lods] : lodsV;
  const takeOf = (v: number): ((site: number) => boolean) | undefined =>
    lodsV.length > 1 && vOf ? (site) => vOf[site] === v : undefined;
  const getScreenH = (): number => typeof opts.screenH === 'function' ? opts.screenH() : opts.screenH;
  const screenH0 = getScreenH();
  const bands = lodBands(OAK_PIXEL_RULE, camera.fov, screenH0);
  const baseRadius0 = meshRadiusForView(camera.fov, screenH0);
  const heroRadiusM = FOREST_WALK_LAB.quality.heroRadiusM;
  installLevelFadeMask([mats.bark, mats.leaf, mats.leafLite]);
  const caps = [opts.cap0 ?? CAP_L0, opts.cap1 ?? CAP_L1, opts.cap2 ?? CAP_L2] as const;
  // ?ptCap=<n> (DIAGNOSTIC, user 12-19 "L2 3x farther"): claim cap override. The pool
  // stops claiming once its slots are full (ptPool refresh: slots.size >= capacity), so
  // the slot count must follow the cap or a far ?ptMeshM silently ends at ~85 m.
  const capQ = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('ptCap');
  if (capQ !== null && Number.isFinite(Number(capQ)) && Number(capQ) > 0) VEG_AA_V1.ptClaimCap = Number(capQ);
  // capacity: CP12-C claim cap + claim-edge hysteresis + leaving slots still fading
  const capacity = Math.max(Math.max(POOL_SLOTS, caps[0] + caps[1] + caps[2]) * 2 + 320,
    Math.ceil(VEG_AA_V1.ptClaimCap * 1.5) + 64);
  const sets = drawV.map((l) => makeBuckets(scene, l, mats, capacity, opts.liteLeaf === true));
  const meshes = sets.flatMap((b) => b.meshes);
  const live = (m: THREE.InstancedMesh): THREE.InstancedMesh[] => (m.count > 0 ? [m] : []);
  // PT.4: every bucket casts (the live stand's X7 rule) with the PT depth twins.
  // PT.8g (PT.8f profile: drawCascades writes +0.8 ms/f across 8b+8c): per-level
  // masks by lod lifespan - L0 heroes keep ALL (they can stand at any claim
  // distance), L1 spans every cascade's reach+margin, L2 exists only past
  // ~93 m where cascade 0 (10 m split + 80 m margin) never resolves it.
  for (let lv = 0; lv < LEVELS; lv++) {
    registerCaster({ provider: () => sets.flatMap((b) => live(b.buckets[lv]!.wood)), depthFor: () => mats.barkDepth, cascades: FAR_CASCADES });
    registerCaster({ provider: () => sets.flatMap((b) => live(b.buckets[lv]!.leaf)), depthFor: () => mats.leafDepth, cascades: FAR_CASCADES });
  }
  // PT.10L: cascade 0 (the ground at your feet) is cast ONLY by this shadow-only
  // bucket: every claimed tree within NEAR_SHADOW_M at NEAR_SHADOW_LEVEL, on NO camera
  // layer (the shadow pass enables its own layer around the draw). Before, a tree
  // leaving the view cone lost its mesh and its shade vanished in one frame, and a
  // level swap changed the shade's shape. The visible buckets cast cascades 1-2 only
  // (with the field impostor sun caster).
  const shadows = drawV.map((l) => makeShadowBucket(scene, l, mats, capacity));
  const ind = mergedV ? mergedV.hook(sets[0]!.buckets, shadows[0]!, NEAR_SHADOW_LEVEL) : null;
  registerCaster({ provider: () => shadows.flatMap((b) => live(b.wood)), depthFor: () => mats.barkDepth, cascades: 1 });
  registerCaster({ provider: () => shadows.flatMap((b) => live(b.leaf)), depthFor: () => mats.leafDepth, cascades: 1 });

  const pool = new PtPool(bands, sites, caps, capacity, NEAR_SHADOW_M, baseRadius0, opts.owns);
  const syncView = makeViewSync(camera, getScreenH, (b, r) => pool.setView(b, r));

  // PT.10L: local bounding sphere of the L0 tree (wood + leaf) for the frustum cull.
  const bsS = variantSphere(lodsV);
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
  const view = { frustum, cy: bsS.center.y, r: bsS.radius };
  // Cascade-0 casters are every tree whose bounding sphere, seen from the sun, overlaps
  // cascade 0's own fit sphere (shadowSystem fitCascade -> cascadeFit placeCascade: the view
  // slice near..splitM[0], U.uSunDir). The old ground-line test used a guessed reach and
  // dropped trees whose shade fell inside the near map, so a 1.5 m move changed the shade.
  const fwd = new THREE.Vector3();
  const c0Fit = (): PtShadeFit => {
    const sl = sliceSphere(camera.fov, camera.aspect, camera.near, REAL_V1.shadow.splitM[0]);
    camera.getWorldDirection(fwd);
    const sun = U.uSunDir.value;
    return { cx: camera.position.x + fwd.x * sl.zc, cy: camera.position.y + fwd.y * sl.zc,
      cz: camera.position.z + fwd.z * sl.zc, r: sl.r + C0_MARGIN_M, sx: sun.x, sy: sun.y, sz: sun.z,
      treeCy: bsS.center.y, treeR: bsS.radius, behindM: sl.r + REAL_V1.shadow.casterMarginM };
  };
  const all = [...meshes, ...shadows.flatMap((b) => [b.wood, b.leaf])] as THREE.InstancedMesh[], warm = warmStand(all, bsS);
  function rebuildAll(): void {
    if (ind) {
      const b = sets[0]!.buckets, sh = shadows[0]!;
      for (let lv = 0; lv < LEVELS; lv++) setCount(b[lv]!, ind.write(lv, (k, v) => pool.writeInto(b, lv, k, takeOf(v))), warm.on);
      setCount(sh, ind.write(-1, (k, v) => pool.writeShadowOnly(sh, NEAR_SHADOW_M, takeOf(v), k)), warm.on);
      return;
    }
    sets.forEach(({ buckets }, v) => {
      for (let lv = 0; lv < LEVELS; lv++) setCount(buckets[lv]!, pool.writeInto(buckets, lv, 0, takeOf(v)), warm.on);
      setCount(shadows[v]!, pool.writeShadowOnly(shadows[v]!, NEAR_SHADOW_M, takeOf(v)), warm.on);
    });
  }
  const countAt = (lv: number): number => sets.reduce((n, b) => n + b.buckets[lv]!.wood.count, 0);

  // Settle claims at the boot camera (no fade-in walk): huge dt, no frustum cull.
  pool.refresh(opts.camPos0);
  pool.advance(opts.camPos0, 1e4, heroRadiusM, null);
  rebuildAll();
  const how = mergedV ? ', merged draw' : '';
  console.info(`[pt] stand buckets L0=${countAt(0)} L1=${countAt(1)} L2=${countAt(2)} (${lodsV.length} tree variants${how})`);

  return {
    meshes,
    update(camPos, dt) {
      camera.updateMatrixWorld();
      syncView();
      frustum.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      // both every frame (was refresh() || advance(): a claim frame skipped the advance,
      // so new claims drew nothing and fades stalled for that frame)
      const claimed = pool.refresh(camPos), warmed = warm.finish();
      pool.setShade(c0Fit());
      if (pool.advance(camPos, dt, heroRadiusM, view) || claimed || warmed) rebuildAll();
    },
    setFieldApi(api) { pool.setApi(api); },
    nearHole() { return pool.nearHoleM(); },
    info() { return { meshR: pool.meshRadiusM, baseMeshR: pool.baseMeshRadiusM,
      claims: pool.claimCount, slots: pool.slotCount,
      l0: countAt(0), l1: countAt(1), l2: countAt(2) }; },
    dispose() {
      pool.releaseAll();
      for (const m of all) { scene.remove(m); m.dispose(); }
      for (const lod of [...lodsV.flat(), ...(mergedV?.lods ?? [])]) { lod.wood.dispose(); lod.leaf.dispose(); }
      mats.bark.dispose();
      mats.leaf.dispose();
      mats.leafLite.dispose();
      mats.barkDepth.dispose();
      mats.leafDepth.dispose();
    }
  };
}

export interface PlantPtStandOpts {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: { domElement: HTMLCanvasElement };
  seed: number;
  demBytes: ArrayBuffer | null;
  wp: URLSearchParams;
  hx: number;
  hz: number;
  heightM: number;
  wg: boolean;
  buildM: number;
  owned: Array<{ dispose(): void }>;
}

export interface PlantedPtStand {
  stand: PtStand;
  tick: (cam: THREE.Vector3, dt: number) => void;
  farImp: THREE.Mesh | null;
}

/** PT.8b mounting of the far impostor field DIRECTLY (no finishStandSetup: its
 * stand-far draw has no placements any more and throws on empty). Single-pack
 * field impostor (the live oak's baked sprites) until PT.8c swaps the source for
 * a runtime PT bake; the caller drives its cullUpdate per frame. No stand
 * footprint cut: there is no test stand any more. */
async function mountPtFar(o: PlantPtStandOpts, heightAt: (x: number, z: number) => number,
  pack: LoadedPack | undefined, records: Float32Array, seated: boolean,
  layers?: FieldMountOpts['layers']): Promise<THREE.Mesh | null> {
  const { mountFieldImpostor } = await import('../../render/scatter/fieldForestSetup');
  const packRoot = o.wp.get('farPack') || `${import.meta.env.BASE_URL.replace(/\/$/, '')}/packs`;
  const base = { scene: o.scene, owned: o.owned, packRoot,
    packVariant: primaryOf(OAK_MIX).pack.index, heightAt, seaLevel: WATER_V1.seaLevelM,
    cut: () => false, treeScale: o.heightM / o.buildM, standParams: 1, primary: true };
  return mountFieldImpostor(pack ? { ...base, packOverride: pack, recordsOverride: records, seated,
    ...(layers ? { layers } : {}) } : base);
}

/** PT.8b planting: habitat oak sites (worker) -> PT pool stand (the mesh trees are
 * pool claims around the camera; there is no test stand and no hero slot). */
export async function plantPtStand(o: PlantPtStandOpts): Promise<PlantedPtStand | null> {
  const t = MEADOW_SLOPE_V1.trail;
  const polys = [{ path: t.path, ...(t.fadeInM !== undefined ? { fadeInM: t.fadeInM } : {}) },
    ...(t.chain ?? []).map((c) => ({ path: c.path, ...(c.fadeOutM !== undefined ? { fadeOutM: c.fadeOutM } : {}) }))];
  const trailShape = trailShapeOf(polys, { ...t, bay: trailBayFromStyle(MEADOW_TRAIL_STYLE) }, o.seed);
  // PT.8c2: candidates cover the whole DEM window (all habitat land), not a
  // 3 km disc - the disc edge showed as a hard straight forest boundary.
  // No DEM (procedural fallback): the old 3 km square around the forest centre.
  const extent: readonly [number, number, number, number] = o.demBytes
    ? (() => { const half = decodeDemHeader(o.demBytes).spanM / 2; return [-half, -half, half, half] as const; })()
    : [o.hx - 3000, o.hz - 3000, o.hx + 3000, o.hz + 3000];
  // Boot: the sites run in row bands over several workers, in parallel with the oak
  // build (both used to be serial on the critical path: 16.6 s + 1.4 s on the 3060).
  const nBands = Math.max(1, Math.min(6, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
  const sitesP = (o.demBytes ? woodMapBytes() : Promise.resolve(null)).then((woodBytes) =>
    buildOakSitesPar({ seed: o.seed, demBytes: o.demBytes, woodBytes, trailShape, extent }, nBands));
  sitesP.catch(() => undefined);
  // PT.8i winner = combined arms a+b+c, now DEFAULT; URL flags override:
  // ?ptCap0=N L0 cap, ?ptLeafLite=0 full L1/L2 leaf material, ?ptL1Keep=F L1 card keep.
  const capOf = (k: string): number | undefined => {
    const raw = o.wp.get(k);
    return raw !== null && Number.isFinite(Number(raw)) ? Number(raw) : undefined;
  };
  const cap0 = capOf('ptCap0'), cap1 = capOf('ptCap1'), cap2 = capOf('ptCap2'),
    liteLeaf = o.wp.get('ptLeafLite') !== '0';
  const species = fieldLayers(), builtP = growFieldTrees(o, capOf);
  const [sites, builtAll] = await Promise.all([sitesP, builtP.catch(async (err: unknown) => {
    (await sitesP.catch(() => null))?.close(); throw err;
  })]);
  const built = builtAll[0]!, layerOf = assignLayers(sites.records, o.heightM);
  console.info(`[pt] oakSites ${sites.count} in ${sites.ms.toFixed(0)} ms, ${nBands} bands (extent ${extent[2] - extent[0]}x${extent[3] - extent[1]} m)`);
  // K4 slope seat in the same workers, overlapping the impostor bake below. The radius
  // is fieldForestSetup's: woodBaseRadius(pack.wood = L2 wood) x treeScale (heightM/buildM).
  const rawRecords = sites.records.slice();
  const seatR = woodBaseRadius(built.lods[2]!.wood.getAttribute('position')!.array as Float32Array) * (o.heightM / o.buildM);
  const seatP = sites.seat(seatR);
  seatP.catch(() => undefined);
  const matsOf = speciesMaterials(builtAll, o.heightM, o.wp.get('ptBranchWind') !== '0');
  const stand = joinStands(species.map(({ first, forms }, k) => buildPtStand(o.scene,
    builtAll.slice(first, first + forms).map((b) => b.lods), matsOf[k]!, sites.records,
    { camera: o.camera, screenH: () => o.renderer.domElement.height, camPos0: o.camera.position.clone(),
      liteLeaf, variantOf: first === 0 ? layerOf : layerOf.map((l) => l - first),
      owns: (i) => layerOf[i]! >= first && layerOf[i]! < first + forms,
      mergeDraw: hasIndirectFirstInstance(o.renderer) && o.wp.get('ptVarMerge') !== '0',
      ...(cap0 !== undefined ? { cap0 } : {}), ...(cap1 !== undefined ? { cap1 } : {}),
      ...(cap2 !== undefined ? { cap2 } : {}) })));
  let farImpMesh: THREE.Mesh | null = null, tt = 0, holeX = NaN, holeY = NaN;
  const syncHole = (): void => {
    const [x, y] = stand.nearHole();
    if (!farImpMesh || (x === holeX && y === holeY)) return;
    [holeX, holeY] = [x, y];
    setImpostorNearHole(farImpMesh.material as THREE.Material, x, y);
  };
  const tick = (cam: THREE.Vector3, dt: number): void => {
    tt += dt;
    // The field impostor's own frustum cull.
    (farImpMesh?.userData.cullUpdate as ((c: THREE.Camera) => void) | undefined)?.(o.camera);
    stand.update(cam, dt);
    syncHole();
    lightSpecies(matsOf, tt);
  };
  logPlanted(sites, builtAll, layerOf);
  fillCanopy(sites.records, extent[0], extent[1], extent[2] - extent[0]); // moss on rocks under trees
  const height = createHeightField(o.seed, o.demBytes ? decodeDem(o.demBytes) : null);
  // FLY CP7 B2: the far-tree terrain irradiance ratio reads a 1024^2 world-space
  // normal field baked in the oakSites worker from the same height field/DEM.
  const slopeT0 = performance.now();
  if (sites.normals) {
    installSlopeKeyNormals(sites.normals, sites.slopeN, extent[0], extent[1], extent[2], extent[3]);
    console.info(`[pt] slope normal 1024^2 worker ${sites.slopeMs.toFixed(1)} ms, install ${(performance.now() - slopeT0).toFixed(1)} ms`);
  } else {
    bakeSlopeKeyMap((x, z) => height.heightAt(x, z), extent[0], extent[1], extent[2], extent[3], 1024);
    console.info(`[pt] slope normal 1024^2 main ${(performance.now() - slopeT0).toFixed(1)} ms`);
  }
  // PT.8c: runtime-bake the PT impostor atlas (no oak pack files load in PT mode).
  // On any failure the mount falls back to the file pack (packOverride undefined).
  // The field impostor hands off to L2 at the mesh radius, so it is baked FROM L2 (the
  // same crown density and silhouette the eye sees on the switch; user 12-14 pop).
  const bakeLods = (b: typeof built): PtLod[] => [b.lods[Math.min(2, b.lods.length - 1)]!, ...b.lods.slice(1)];
  const rdr = o.renderer as unknown as THREE.WebGLRenderer;
  console.info(`[pt] impostor bake start (${builtAll.length} tree layers)`);
  const baked = await (await import('./ptImpostorArray')).bakePtImpostorArray(rdr, arrayVariantsOf(builtAll, bakeLods), o.heightM);
  if (baked) o.owned.push({ dispose: () => baked.dispose() });
  const layers = baked ? await variantLayers(baked, o, layerOf) : undefined;
  let seated = false;
  try {
    const seatMs = await seatP;
    seated = Boolean(baked);
    console.info(`[pt] slope seat ${sites.count} sites in ${nBands} workers ${seatMs.toFixed(0)} ms`);
  } catch (err) { console.warn(`[pt] worker slope seat failed, main thread seats: ${String(err)}`); }
  // file-pack fallback (bake failed) seats with ITS wood radius: restore the unseated y
  if (!seated) sites.records.set(rawRecords);
  const pack0 = baked?.packs[0];
  const farImp = await mountPtFar(o, (x, z) => height.heightAt(x, z), pack0, sites.records, seated, layers);
  farImpMesh = farImp;
  // FLY CP12-C: near hole follows the active claim radius [meshR-11, meshR-4];
  // the pool owns every tree inside it. Tail also exposes the CP12-C telemetry.
  if (farImpMesh) (farImpMesh.userData as Record<string, unknown>).ptStand = stand;
  syncHole();
  setPtTreeFarLook((farImp?.material as THREE.ShaderMaterial | undefined)?.uniforms, MESH_LEAF_V1.tint);
  // Attach THIS field's impostor API so claimed sites hide their impostor instance
  // (13 field mounts share the name 'impostor.field.h2a'; a name traverse picked a
  // field without the cull API and silently left every claimed impostor visible).
  const api = (farImpMesh as THREE.Mesh | null)?.userData as Partial<PtFieldApi> | undefined;
  if (api?.nearest && api.record && api.setKeep) stand.setFieldApi(api as PtFieldApi);
  return { stand, tick, farImp };
}
