/* groundNearTiers.ts - PT.13 CP3/CP3b: the ground-fill near-mesh pool, extracted
 * from groundSystem.ts (one concept per file): real TreeGen LOD meshes drawn in
 * distance tiers, tris-budget capped, with the impostor field's hole set to the
 * reach actually meshed. Streaming, field mounts and refills stay in
 * groundSystem.ts; this file owns only the near pool + its hole bookkeeping.
 * Inputs: per-species state (tiles, tier tris, materials), the height field.
 * Outputs: instanced tier meshes in the scene, __GP near counters, hole uniform.
 * Invariants:
 * - tris budget, not count shares: tier cap = min(row cap, floor(budget[t]/tris[t]))
 *   (GROUND_NEAR_TRIS_BUDGET); overflow cascades to the coarser tier, the
 *   farthest candidates drop - and the dynamic hole then covers them, so every
 *   site is meshed inside `reach` or impostor outside `reach-8`, never neither;
 * - cheap-geometry species (L0 <= ~4x L2 tris: flowers/herbs/grasses at 6/6/4)
 *   run ONE tier on the L0 mesh at the row cap - tiering buys them nothing;
 * - all tiers of a species share its ONE bark/leaf material pair;
 * - slam scans only tiles intersecting the meshM disc, into typed scratch;
 * - PT.14 CP3: one shared blob-shadow InstancedMesh for the whole system,
 *   written in the same slam loop (per-species slices, sun-stretched quads).
 * How to change safely: budgets/bands live in groundCover.ts (data); the tier
 * assignment and hole maths here must stay in lockstep (__GP.near proves it). */
import { hideFromSeaPass } from '../shared/seaPassHidden';
import * as THREE from 'three';
import { GROUND_NEAR_TRIS_BUDGET, GROUND_TILE_M, type GroundSpeciesSpec } from '../../config/habitat/compositions/groundCover';
import type { ptMaterials } from '../../veg/pt/ptMaterials';
import { ringTilesFor } from '../shared/tileRing';
import { trackInstanceMatrix } from '../tsl/uniformUploads';
import { armTreeTiers, setFade, tierBlend } from './groundTrees';
import { setImpostorNearHole } from '../veg/pack/impostorBlendTsl';
import { TERRAIN_TSL } from '../tsl/terrainSharedTsl';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import * as T from 'three/tsl';

/** The slice of a species state the near pool reads/writes (structural: groundSystem's SpState fits). */
export interface NearTierState {
  readonly spec: GroundSpeciesSpec;
  readonly tiles: Map<string, Float32Array>;
  mounted: THREE.Mesh | null;
  /** near LOD tiers [L0, L1, L2] (length 1 for one-tier species), wood+leaf per tier */
  nearTiers: Array<{ wood: THREE.InstancedMesh; leaf: THREE.InstancedMesh }>;
  /** per-tier wood+leaf triangle counts of the built LODs */
  tierTris: [number, number, number];
  /** cheap-geometry species run a single near tier (see oneTierOf) */
  oneTier: boolean;
  /** instances drawn x tierTris, refreshed by every slam of this species */
  nearTris: number;
  nearMat: ReturnType<typeof ptMaterials> | null;
  lastSlam: THREE.Vector3;
  /** PT.14 CP3: this species' slice offset in the shared blob mesh (-1 = none) */
  blobStart: number;
  /** blobs written by the last slam (zero-filled past the new count next slam) */
  blobPlaced: number;
}

/** PT.14 CP3: the shared blob-shadow draw (one InstancedMesh for all species). */
export interface BlobShadow {
  readonly mesh: THREE.InstancedMesh;
  setOpacity(v: number): void;
}

/** Hitch/budget counters shared with walk_fps (`window.__GP` in groundSystem). */
export interface GpCounters {
  slams: number;
  slamMs: number;
  nearTris: number;
  /** per species {candidates in disc, placed meshed, covered reach} */
  near: Record<string, { cand: number; placed: number; reach: number }>;
}

/** Everything a slam needs from the owning system. */
export interface NearTierDeps {
  scene: THREE.Scene;
  heightAt: (x: number, z: number) => number;
  gp: GpCounters;
  states: readonly NearTierState[];
  /** PT.14 CP3: shared blob shadows (null = `?gshShadow=0` or no shadow system) */
  blob: BlobShadow | null;
}

/** PT.14 CP3: one flat quad per near plant, radial-falloff darkening, stretched
 *  along the sun azimuth. Slots start zero-scaled (invisible) until a slam
 *  writes them. Opacity fades out below ~5 deg sun elevation (slam-driven). */
export function createBlobShadowMesh(scene: THREE.Scene, total: number): BlobShadow {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const uOpacity = T.uniform(0.35);
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  mat.colorNode = T.Fn(() => {
    const q = T.uv().mul(2).sub(1);
    const fall = T.float(1).sub(T.smoothstep(0.3, 1, q.length()));
    return T.vec4(0, 0, 0, uOpacity.mul(fall));
  })() as never;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -1;
  const mesh = new THREE.InstancedMesh(geo, mat, total);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 2;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const zero = new THREE.Vector3(0, 0, 0);
  for (let i = 0; i < total; i++) mesh.setMatrixAt(i, m.compose(new THREE.Vector3(0, -100, 0), q, zero));
  mesh.instanceMatrix.needsUpdate = true;
  trackInstanceMatrix(mesh);
  scene.add(mesh);
  hideFromSeaPass(mesh, 'subTexel');
  return {
    mesh,
    setOpacity(v: number): void { uOpacity.value = v; }
  };
}

/** PT.13 CP3b: species whose L0 costs no more than ~4x its L2 (flowers, herbs,
 *  grasses at 6/6/4 tris) gain nothing from tiering - they run ONE tier on the
 *  L0 mesh with the row's full cap, exactly the pre-CP3 near pool. */
export function oneTierOf(tierTris: readonly [number, number, number], l2LeafFromL1 = false): boolean {
  // a cheap-head species whose L2 IS its L1 (pt.worker) is tiered, never one tier;
  // so is a woody plant whose L2 wears L1's leaves (12-17): its L0 lands near 4x
  // L2 by construction, and one tier drew every bush at L0 (120 x 79k tris).
  if (l2LeafFromL1) return false;
  return tierTris[2] < tierTris[1] && tierTris[0] <= Math.max(16, 4 * tierTris[2]);
}

/** PT.13 CP3b: per-tier instance caps from the TRIS budget:
 *  countCap[t] = min(row cap, floor(GROUND_NEAR_TRIS_BUDGET[t] / tierTris[t])).
 *  One-tier species: [cap, 0, 0]. A 0 cap is legitimate (heather L0 at 168k tris
 *  exceeds the whole L0 budget - it simply never draws tier0). */
/** ?gpNearBudget=<f> (DIAGNOSTIC): scales the tiered species' tris budgets; 0 = every
 *  woody plant an impostor at any range (the mesh-vs-impostor look check, 12-17). */
const BUDGET_URL = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('gpNearBudget');
const BUDGET_K = BUDGET_URL !== null && Number.isFinite(Number(BUDGET_URL)) ? Number(BUDGET_URL) : 1;

export function tierCapsOf(spec: GroundSpeciesSpec, tierTris: readonly [number, number, number],
  oneTier: boolean): [number, number, number] {
  if (oneTier) return [spec.cap, 0, 0];
  const caps = [0, 1, 2].map((t) => Math.min(spec.cap,
    Math.floor(BUDGET_K * (spec.nearTris ?? GROUND_NEAR_TRIS_BUDGET)[t]! / Math.max(1, tierTris[t]!)))) as [number, number, number];
  // PT.16: L2 == L1 (cheap-head flowers): no L2 tier - past the L1 cap the
  // dynamic hole hands the rest to the impostor, which is baked from L0 (the
  // old 4-tri L2 card was a different plant and drew most of a full meadow).
  if (tierTris[2] === tierTris[1]) caps[2] = 0;
  return caps;
}

/** Near-mesh pools: woody species run three L0/L1/L2 tiers under tris-budget
 *  caps; cheap species run ONE tier on the L0 mesh at the row cap. All tiers
 *  share the species' ONE near material pair (no new pipelines per tier). */
export function makeNearTiers(scene: THREE.Scene, st: NearTierState,
  lods: ReadonlyArray<{ wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry }>): void {
  const mat = st.nearMat!;
  const caps = tierCapsOf(st.spec, st.tierTris, st.oneTier);
  const tiers = st.oneTier ? [lods[0]!] : lods.slice(0, 3);
  st.nearTiers = tiers.map((lod, t) => {
    const alloc = Math.max(1, caps[t]!); // a 0 budget cap still needs a legal buffer
    const wood = new THREE.InstancedMesh(lod.wood, mat.bark, alloc);
    const leaf = new THREE.InstancedMesh(lod.leaf, mat.leaf, alloc);
    for (const m of [wood, leaf]) {
      m.frustumCulled = false;
      m.count = 0;
      m.castShadow = st.spec.shadow;
      m.receiveShadow = true;
      trackInstanceMatrix(m);
      scene.add(m);
      // Not in the sea mirror: every other plant system is hidden there too (sub-texel at
      // the mirror's 0.35 scale), and the mirrored draw of a near lupine read as one giant
      // flower on the ocean.
      hideFromSeaPass(m, 'subTexel');
    }
    return { wood, leaf };
  });
  if (st.spec.tree) armTreeTiers(st.nearTiers, mat);
}

/** Hide tiers that hold no plant: ~25 of 36 at spawn, each still a full update in every pass.
 *  Only after they have all drawn once (the caller waits): three builds an InstancedMesh's shader on
 *  its first draw, and that build must stay in the load, not in the walk. */
export function hideEmptyTiers(states: readonly NearTierState[]): void {
  for (const st of states) for (const t of st.nearTiers) {
    t.wood.visible = t.wood.count > 0; t.leaf.visible = t.leaf.count > 0;
  }
}

/** slam candidate scratch (one serial loop only), grown on demand - stride 6
 *  chosen as [x, y, z, yaw, s] + padding; d2 keys the index sort. */
const CAND = { f: new Float32Array(0), d2: new Float32Array(0), idx: new Int32Array(0) };


/** Append one candidate to the typed scratch (grows x2 on demand). */
function pushCand(n: number, x: number, y: number, z: number, yaw: number, s: number, d2: number): void {
  if (n >= CAND.idx.length) {
    const cap = Math.max(1024, CAND.idx.length * 2);
    const nf = new Float32Array(cap * 6); nf.set(CAND.f);
    const nd = new Float32Array(cap); nd.set(CAND.d2);
    const ni = new Int32Array(cap); ni.set(CAND.idx);
    CAND.f = nf; CAND.d2 = nd; CAND.idx = ni;
  }
  const o6 = n * 6;
  CAND.f[o6] = x; CAND.f[o6 + 1] = y; CAND.f[o6 + 2] = z;
  CAND.f[o6 + 3] = yaw; CAND.f[o6 + 4] = s;
  CAND.d2[n] = d2; CAND.idx[n] = n;
}

const _blobM = new THREE.Matrix4(), _blobQ = new THREE.Quaternion();
const _blobE = new THREE.Euler(), _blobP = new THREE.Vector3(), _blobS = new THREE.Vector3();

/** PT.14 CP3: blob quad for one placed plant - centred down-sun of the root,
 *  stretched along the sunlight azimuth. */
function writeBlob(deps: NearTierDeps, st: NearTierState, slot: number,
  x: number, y: number, z: number, s: number, sd: THREE.Vector3, sunXZ: number, tanElev: number): void {
  const ph = st.spec.heightM * s;
  const off = (ph * 0.5) / Math.max(tanElev, 0.4);
  const inv = 1 / Math.max(sunXZ, 1e-4);
  _blobE.set(0, Math.atan2(-sd.z * inv, sd.x * inv), 0);
  _blobQ.setFromEuler(_blobE);
  _blobP.set(x - sd.x * inv * off, y + 0.03, z - sd.z * inv * off);
  _blobS.set(ph * 0.9, 1, ph * 0.6);
  _blobM.compose(_blobP, _blobQ, _blobS);
  deps.blob!.mesh.setMatrixAt(slot, _blobM);
}

/** Fill the scratch with every site inside the row's meshM ball; returns the count. */
function gatherNear(st: NearTierState, cam: THREE.Vector3): number {
  const spec = st.spec;
  const mesh2 = spec.meshM * spec.meshM;
  let n = 0;
  for (const k of ringTilesFor(cam.x, cam.z, spec.meshM, GROUND_TILE_M)) {
    const t = st.tiles.get(k);
    if (!t) continue;
    for (let i = 0; i < t.length / 6; i++) {
      const x = t[i * 6]!, y = t[i * 6 + 1]!, z = t[i * 6 + 2]!;
      // 3D: at a high flight cam the plants 450 m below must not fill the cap
      const d2 = (x - cam.x) ** 2 + (y - cam.y) ** 2 + (z - cam.z) ** 2;
      if (d2 > mesh2) continue;
      pushCand(n, x, y, z, t[i * 6 + 3]!, t[i * 6 + 4]!, d2);
      n++;
    }
  }
  return n;
}

/** Near pool slam: the nearest sites within meshM, filled into the L0/L1/L2
 *  tiers by 3D distance band (row lodM, meshM outer edge) under per-tier
 *  tris-budget caps (one tier for cheap species); a full tier cascades its
 *  candidates coarser, the farthest drop to the dynamic hole. Only the tiles
 *  intersecting the meshM disc are scanned, into typed scratch (no object per
 *  site), and a camera higher than meshM above the ground empties the pool
 *  without scanning at all. Ends by setting the impostor hole to the reach
 *  actually meshed (meshM when every candidate placed, else the farthest
 *  placed instance; 0 when nothing placed). */
export function slamNearTiers(deps: NearTierDeps, st: NearTierState, cam: THREE.Vector3): void {
  if (st.nearTiers.length === 0) return;
  const t0 = performance.now(); // __GP.slamMs (one whole scan per species)
  st.lastSlam.copy(cam);
  const spec = st.spec;
  const done = (): void => {
    deps.gp.slams++;
    deps.gp.slamMs += performance.now() - t0;
    let tot = 0;
    for (const s of deps.states) tot += s.nearTris;
    deps.gp.nearTris = tot;
  };
  // PT.14 CP3: blob sun geometry for this slam (direction TO the sun).
  const sd = deps.blob ? (TERRAIN_TSL.keyDir.value as THREE.Vector3) : null;
  const sunXZ = sd ? Math.hypot(sd.x, sd.z) : 0;
  const tanElev = sunXZ > 1e-4 ? sd!.y / sunXZ : 0;
  if (deps.blob && sd) {
    const fade = Math.min(1, Math.max(0, (sd.y - 0.087) / 0.121)); // sin 5deg..12deg
    deps.blob.setOpacity(0.35 * fade);
  }
  const clearBlobs = (): void => {
    if (!deps.blob || st.blobStart < 0 || st.blobPlaced === 0) return;
    const zm = new THREE.Matrix4().compose(new THREE.Vector3(0, -100, 0),
      new THREE.Quaternion(), new THREE.Vector3(0, 0, 0));
    for (let i = 0; i < st.blobPlaced; i++) deps.blob.mesh.setMatrixAt(st.blobStart + i, zm);
    deps.blob.mesh.instanceMatrix.needsUpdate = true;
    st.blobPlaced = 0;
  };
  if (cam.y - deps.heightAt(cam.x, cam.z) > spec.meshM) {
    for (const tier of st.nearTiers) { tier.wood.count = 0; tier.leaf.count = 0; }
    clearBlobs();
    st.nearTris = 0;
    // Nothing meshed => reach 0 => the impostor hole closes fully.
    deps.gp.near[spec.name] = { cand: 0, placed: 0, reach: 0 };
    if (st.mounted) setImpostorNearHole(st.mounted.material as THREE.Material, 0, 0);
    done();
    return;
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const pos = new THREE.Vector3(), scl = new THREE.Vector3();
  const n = gatherNear(st, cam);
  // nearest-first: the caps are budgets, so a full disc drops its farthest
  // sites, not whichever tile sorted first.
  const order = CAND.idx.subarray(0, n);
  order.sort((a, b) => CAND.d2[a]! - CAND.d2[b]!);
  const [l0M, l1M] = spec.lodM ?? [12, 30];
  const caps = tierCapsOf(spec, st.tierTris, st.oneTier);
  const counts: [number, number, number] = [0, 0, 0];
  let placed = 0, lastPlacedD = 0;
  const put = (t: number, fade: number): void => {
    const tm = st.nearTiers[t]!, i = counts[t]!++;
    tm.wood.setMatrixAt(i, m);
    tm.leaf.setMatrixAt(i, m);
    if (spec.tree) setFade(tm, i, fade);
  };
  for (let oi = 0; oi < n; oi++) {
    const ci = order[oi]!, d = Math.sqrt(CAND.d2[ci]!);
    let tier = st.oneTier ? 0 : d < l0M ? 0 : d < l1M ? 1 : 2;
    while (tier < 2 && counts[tier]! >= caps[tier]!) tier++;
    if (counts[tier]! >= caps[tier]!) continue; // coarsest tier full: farthest drops (hole covers it)
    const o6 = ci * 6;
    // -yaw: the far plant turns the other way round Y than three's Euler (see ptPool)
    e.set(0, -CAND.f[o6 + 3]!, 0); q.setFromEuler(e);
    pos.set(CAND.f[o6]!, CAND.f[o6 + 1]! - 0.02, CAND.f[o6 + 2]!);
    scl.set(CAND.f[o6 + 4]!, CAND.f[o6 + 4]!, CAND.f[o6 + 4]!);
    m.compose(pos, q, scl);
    // a tree near a tier's far edge is drawn by both tiers, in complementary dither
    const mix = spec.tree && tier < 2 && counts[tier + 1]! < caps[tier + 1]! ? tierBlend(d, tier === 0 ? l0M : l1M) : 0;
    put(tier, mix > 0 ? 2 + mix : 1);
    if (mix > 0) put(tier + 1, mix);
    if (deps.blob && sd && st.blobStart >= 0) {
      writeBlob(deps, st, st.blobStart + placed, CAND.f[o6]!, CAND.f[o6 + 1]!, CAND.f[o6 + 2]!,
        CAND.f[o6 + 4]!, sd, sunXZ, tanElev);
    }
    placed++;
    lastPlacedD = d; // ascending fill: the last placed is the farthest placed
  }
  st.nearTris = counts[0] * st.tierTris[0] + counts[1] * st.tierTris[1] + counts[2] * st.tierTris[2];
  // DYNAMIC hole: reach is the distance actually covered (meshM when every
  // candidate placed, else the farthest placed instance). The hole is a
  // material uniform (impostorBlendTsl nearHole), updated in place: every site
  // is meshed inside reach or impostor outside reach-8, never neither - CP3's
  // static meshM hole bald-ringed whatever the caps dropped.
  const reach = placed >= n ? spec.meshM : lastPlacedD;
  deps.gp.near[spec.name] = { cand: n, placed, reach };
  if (st.mounted) setImpostorNearHole(st.mounted.material as THREE.Material, Math.max(0, reach - 8), reach);
  for (let t = 0; t < st.nearTiers.length; t++) {
    const tm = st.nearTiers[t]!;
    tm.wood.count = counts[t] ?? 0;
    tm.leaf.count = counts[t] ?? 0;
    tm.wood.instanceMatrix.needsUpdate = true;
    tm.leaf.instanceMatrix.needsUpdate = true;
  }
  // PT.14 CP3: zero this species' stale blob slots past the new placement count.
  if (deps.blob && st.blobStart >= 0) {
    if (placed < st.blobPlaced) {
      const zm = new THREE.Matrix4().compose(new THREE.Vector3(0, -100, 0),
        new THREE.Quaternion(), new THREE.Vector3(0, 0, 0));
      for (let i = placed; i < st.blobPlaced; i++) deps.blob.mesh.setMatrixAt(st.blobStart + i, zm);
    }
    st.blobPlaced = placed;
    if (placed > 0) deps.blob.mesh.instanceMatrix.needsUpdate = true;
  }
  done();
}
