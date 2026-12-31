/* ptPool.ts - the PT mesh-tree claim + LOD manager over the oakSites records.
 * Purpose: decide which habitat sites draw as mesh trees and at which level, and
 * hand each claimed site's field impostor in/out. Split from ptStand.ts (which owns
 * the instanced buckets, materials and planting).
 * Rules: CP12-C: every site within meshR (3D eye distance, computed from on-screen
 * crown size) is a claim; meshR = clamp(crownHM * focalPx / meshMinPx, 40, 120) at
 * the current fov/buffer height, with a claim cap that shrinks it in 3 m hysteresis
 * steps. Its level is a plain distance band (PT_BANDS_M, +-BAND_HYST_M hysteresis),
 * crossfaded over LEVEL_FADE_S; the impostor dithers out/in over HANDOFF_FADE_S
 * under a claimed / released mesh; out-of-frustum claims draw no mesh.
 * Inputs: oakSites records (stride 6: x, y, z, yaw, scale, -), the field impostor
 *   id API (PtFieldApi), the camera position/frustum each frame.
 * Outputs: slot levels + per-instance fade codes written into the stand's buckets.
 * Invariants: a released or disposed claim always restores its impostor keep to 1;
 *   the visible buckets never hold more than their capacity.
 * How to change safely: knob values live in config/vegAa.ts; keep the near hole
 *   ([meshR - 11, meshR - 4]) inside the active claim radius or trees go missing. */
import * as THREE from 'three';
import { VEG_AA_V1, type VegAaTuning } from '../../config/vegAa';
import { advanceLod, initialLod, lodWeights, type LodState } from '../../lod/decider';
import { OAK_PIXEL_RULE } from '../../lod/pixelRule';

/** The field impostor's pool surface (imp.userData from mountFieldImpostor). */
export interface PtFieldApi {
  nearest(x: number, z: number, count: number, exclude: Set<number>, maxR: number,
    take?: (id: number) => boolean): Array<{ id: number; d: number }>;
  record(id: number): Float32Array;
  setKeep(id: number, keep: number): void;
}

interface PoolSlot {
  site: number;
  x: number;
  z: number;
  baseY: number;
  yaw: number;
  scale: number;
  state: LodState;
  level: number;
  d: number;
  /** band (pixel-rule) level from advanceLod, before the rank caps */
  bandLv?: number;
  /** PT.10L level crossfade: the level being dithered out (-1 = none) and the
   * 0..1 progress of the new level dithering in over LEVEL_FADE_S. */
  prevLevel: number;
  lvFade: number;
  /** inside NEAR_SHADOW_M at the last advance (the shadow-only bucket's set) */
  nearSh?: boolean;
  impId: number;
  /** PT.10L hand-off: 0..1 progress of the impostor fade (1 = impostor fully
   * hidden while claimed / fully shown again while leaving). */
  fade: number;
  /** released: the impostor is fading back in; the mesh stays until it is done. */
  leaving: boolean;
}

export const LEVELS = 3;
/** Mesh budget by level (tuned on the 3060): 8/60/44 measured start 40.0 /
 * meadow 35.4 / c1 36.7; 4/44/36 measured meadow 39.6 / c1 38.0 (the 370 m ring
 * claims far more mesh trees at open cams than the old 60 m pool did); 4/14/18
 * with the PT.8c habitat field measured start 38.3 / meadow 38.6 / c1 33.1, so
 * PT.8c cuts to 2/8/10 (~0.9M tris worst case; the rest stays impostor).
 * PT.8g (bisect+profile): the vec3 blend impostor replaced the 40-step march
 * (the 8c step's cost). Caps 2/20/24 since PT.8i (arm a): fewer meshes measured FASTER
 * (1/3/4: c1 38.7 vs 34.7) but exposed blend impostors inside ~46 m, where
 * the one-step parallax smears trunks (the blend's designed hand-off range);
 * the caps ladder is a look/fps trade the planner owns - 4/20/24 keeps the
 * near field meshes, blend carries everything past the claims. */
// PT.8i winner (c+a+b): CAP_L0 default 2 (was 4; ?ptCap0 overrides).
export const CAP_L0 = 2;
export const CAP_L1 = 20;
export const CAP_L2 = 24;
/** PT.10L: seconds the field impostor takes to dither out under a newly claimed
 * mesh tree (and back in over a released one). The mesh draws the whole time, so
 * the swap reads as a short dissolve instead of a one-frame pop. */
const HANDOFF_FADE_S = 0.6;
/** PT.10L: a claimed tree is released only past this factor x the farthest
 * wanted claim's distance (claim-edge hysteresis: no in/out churn per 3 m step). */
const RELEASE_SLACK = 1.12;
/** PT.10L: claimed trees nearer than this keep a cascade-0 caster even when their
 * visible mesh is culled or at L2 (cascade 0 = 10 m split; a crown 35 m off
 * still throws shade into it under a low sun). */
export const NEAR_SHADOW_M = 35;

/** Cascade 0's fit sphere (world centre + radius), the unit direction toward the sun, the
 *  tree's local bounding sphere (centre y, radius) and how far toward the sun the cascade
 *  camera still catches a caster (metres). */
export interface PtShadeFit {
  cx: number; cy: number; cz: number; r: number;
  sx: number; sy: number; sz: number;
  treeCy: number; treeR: number; behindM: number;
}
/** PT.10L (user: "impostor should be drawn far away"): EVERY site within this
 * horizontal radius is a mesh claim, uncapped (the rank caps only pick its level;
 * the extra trees are L2). The old "46 nearest" budget reached only ~30 m in dense
 * forest, so pictures stood at 10-20 m and popped to mesh as you walked up. */
/** ?ptMeshM=<m> (DIAGNOSTIC): override the computed on-screen mesh radius; 0 =
 * impostor-only, for the mesh-vs-impostor pose check (the near hole follows it). */
const MESH_URL = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('ptMeshM');
/** FLY CP12-C: on-screen crown pixels -> mesh/impostor switch radius.
 * focalPx = bufferH / (2 tan(vfov/2)); a crown of crownHM metres is meshMinPx tall
 * at crownHM * focalPx / meshMinPx metres. Clamped to [minM, maxM]. */
export function computeMeshRadiusM(crownHM: number, fovDeg: number, bufferH: number,
  meshMinPx: number, minM: number, maxM: number): number {
  const focalPx = bufferH / (2 * Math.tan((fovDeg * Math.PI) / 360));
  const raw = (crownHM * focalPx) / Math.max(1e-3, meshMinPx);
  return Math.min(maxM, Math.max(minM, raw));
}
/** Current-view mesh radius, with the ?ptMeshM diagnostic override. */
export function meshRadiusForView(fovDeg: number, bufferH: number,
  cfg: Pick<VegAaTuning, 'ptCrownHM' | 'ptMeshMinPx' | 'ptMeshRadiusClampM'> = VEG_AA_V1): number {
  if (MESH_URL !== null && Number.isFinite(Number(MESH_URL))) return Math.max(0, Number(MESH_URL));
  return computeMeshRadiusM(cfg.ptCrownHM, fovDeg, bufferH, cfg.ptMeshMinPx,
    cfg.ptMeshRadiusClampM[0], cfg.ptMeshRadiusClampM[1]);
}
/** PT.10L (user: "it has L0 L1 L2 impostor, just wire them together"): plain
 * DISTANCE bands, metres from the eye - L0 below [0], L1 to [1], L2 to the claim
 * radius, impostor past it. Each edge has +-BAND_HYST_M hysteresis and a
 * LEVEL_FADE_S dither. */
const PT_BANDS_M: readonly [number, number] = [15, 35];
/** ?ptLv=0|1|2 (DIAGNOSTIC, user 12-17 LOD shading check): every claimed tree at
 * this one level, so the same view can be shot at L0, L1 and L2. */
const LV_URL = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('ptLv');
const FORCE_LV = LV_URL !== null && ['0', '1', '2'].includes(LV_URL) ? Number(LV_URL) : null;
const BAND_HYST_M = 2;
/** FLY CP12-C: the field impostor's near hole (impostorBlendTsl) is
 * [meshR - 11, meshR - 4], recomputed with the active claim radius. */
export const HOLE_NEAR_M = 11;
export const HOLE_FAR_M = 4;
/** PT.10L: seconds a mesh level change dithers old -> new (both buckets draw the
 * tree with complementary Bayer masks meanwhile; was a one-frame swap). */
const LEVEL_FADE_S = 0.45;
/** PT.10L: the ONE level every near tree casts into cascade 0 from (the visible
 * buckets cast FAR only). Per-level leaf layouts differ (L1 keeps 70 % of the cards,
 * L2 is coarser), so casting from the visible level made the shade at the feet
 * change shape on every level swap. */
export const NEAR_SHADOW_LEVEL = 1;
export const POOL_SLOTS = CAP_L0 + CAP_L1 + CAP_L2;
/** PT.8g: mesh claims stop here. PT.8f measured a 180 m cap nil-effect with
 * march impostors (mesh<->impostor fragment trade conserves); kept at the
 * L2 band edge by the min() below - the cap constant documents the knob. */
const POOL_RING_CAP_M = 374;
const CELL_M = 32;

/** Claim manager over the oakSites records: nearest sites within the L2 ring are
 * mesh trees; everything past the budget stays impostor. Membership refreshes only
 * when the camera moved > 3 m (the live pool's dirty check, simplified). */
export class PtPool {
  private api: PtFieldApi | null = null;
  private readonly slots = new Map<number, PoolSlot>();
  private readonly cells = new Map<string, number[]>();
  private lastX = Infinity;
  private lastZ = Infinity;
  private bands: ReadonlyArray<{ startM: number; endM: number }>;
  private baseRadiusM: number;
  private effRadiusM: number;
  constructor(bands: ReadonlyArray<{ startM: number; endM: number }>,
    private readonly sites: Float32Array,
    private readonly caps: readonly [number, number, number] = [CAP_L0, CAP_L1, CAP_L2],
    private readonly capacity = Infinity,
    private readonly nearShadowM = NEAR_SHADOW_M,
    radiusM = 55,
    /** the sites this pool may claim (one pool per species over the shared records) */
    owns?: (site: number) => boolean) {
    this.bands = bands;
    this.baseRadiusM = Math.max(0, radiusM);
    this.effRadiusM = this.baseRadiusM;
    const n = sites.length / 6;
    for (let i = 0; i < n; i++) {
      if (owns && !owns(i)) continue;
      const key = `${Math.floor(sites[i * 6]! / CELL_M)},${Math.floor(sites[i * 6 + 2]! / CELL_M)}`;
      const cell = this.cells.get(key);
      if (cell) cell.push(i); else this.cells.set(key, [i]);
    }
  }

  setApi(api: PtFieldApi | null): void {
    if (this.api && !api) for (const s of this.slots.values()) if (s.impId >= 0) this.api.setKeep(s.impId, 1);
    this.api = api;
    // PT.10L: slots claimed before the field existed (the boot claim) never found
    // their impostor, so it drew INSIDE the mesh tree until the slot was released.
    if (api) for (const s of this.slots.values()) if (s.impId < 0) {
      const near = api.nearest(s.x, s.z, 1, new Set(), 2.5);
      if (near.length) { s.impId = near[0]!.id; api.setKeep(s.impId, s.leaving ? s.fade : -1); if (!s.leaving) s.fade = 1; }
    }
    this.lastX = Infinity;
  }

  releaseAll(): void {
    if (this.api) for (const s of this.slots.values()) if (s.impId >= 0) this.api.setKeep(s.impId, 1);
    this.slots.clear();
  }

  /** FLY CP12-C: recompute the base mesh radius on resize/fov/config change only. */
  setView(bands: ReadonlyArray<{ startM: number; endM: number }>, radiusM: number): void {
    this.bands = bands;
    this.baseRadiusM = Math.max(0, radiusM);
    this.effRadiusM = this.baseRadiusM;
    this.lastX = Infinity; // force a claim refresh under the new view
  }
  get meshRadiusM(): number { return this.effRadiusM; }
  get baseMeshRadiusM(): number { return this.baseRadiusM; }
  get claimCount(): number {
    let n = 0;
    for (const s of this.slots.values()) if (!s.leaving) n++;
    return n;
  }
  get slotCount(): number { return this.slots.size; }
  /** Impostor near hole [x,y] in metres; [0,0] disables when no mesh radius. */
  nearHoleM(): [number, number] {
    const r = this.effRadiusM;
    return r > 0 ? [Math.max(0, r - HOLE_NEAR_M), Math.max(0, r - HOLE_FAR_M)] : [-2, -1];
  }

  private siteDist(i: number, camPos: THREE.Vector3): number {
    const o = i * 6;
    const dx = this.sites[o]! - camPos.x, dy = this.sites[o + 1]! + 6 - camPos.y, dz = this.sites[o + 2]! - camPos.z;
    return Math.hypot(dx, dy, dz);
  }

  /** FLY CP12-C: claim cap with 3 m hysteresis (VEG_AA_V1.ptClaimHystM). Shrink the
   * effective radius in steps when the base radius would claim more than the cap;
   * grow back one step per refresh only while the next step stays under the cap. */
  private applyClaimCap(cand: ReadonlyArray<{ d: number }>): void {
    const cfg = VEG_AA_V1;
    const base = this.baseRadiusM;
    if (base <= 0) { this.effRadiusM = 0; return; }
    const cap = Math.max(1, Math.floor(cfg.ptClaimCap));
    const floor = Math.min(base, Math.max(0, cfg.ptMeshRadiusClampM[0]));
    const step = Math.max(0.1, cfg.ptClaimHystM);
    const countAt = (r: number): number => {
      let n = 0;
      for (const c of cand) { if (c.d > r) break; n++; }
      return n;
    };
    if (countAt(base) > cap) {
      let r = Math.min(this.effRadiusM, base);
      while (r > floor && countAt(r) > cap) r = Math.max(floor, r - step);
      this.effRadiusM = r;
    } else if (this.effRadiusM < base) {
      const next = Math.min(base, this.effRadiusM + step);
      if (countAt(next) <= cap) this.effRadiusM = next;
    } else {
      this.effRadiusM = base;
    }
  }

  /** Claim/release by camera proximity. True when membership changed. */
  refresh(camPos: THREE.Vector3): boolean {
    if (Math.hypot(camPos.x - this.lastX, camPos.z - this.lastZ) <= 3) return false;
    this.lastX = camPos.x; this.lastZ = camPos.z;
    const ring = Math.min(Math.max(this.baseRadiusM, this.effRadiusM) * RELEASE_SLACK, POOL_RING_CAP_M);
    const cand: Array<{ id: number; d: number }> = [];
    const ix0 = Math.floor((camPos.x - ring) / CELL_M), ix1 = Math.floor((camPos.x + ring) / CELL_M);
    const iz0 = Math.floor((camPos.z - ring) / CELL_M), iz1 = Math.floor((camPos.z + ring) / CELL_M);
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const cell = this.cells.get(`${ix},${iz}`);
      if (!cell) continue;
      for (const id of cell) {
        const d = this.siteDist(id, camPos);
        if (d <= ring) cand.push({ id, d });
      }
    }
    cand.sort((a, b) => a.d - b.d);
    this.applyClaimCap(cand);
    const desired = new Set<number>();
    const cap = Math.max(1, Math.floor(VEG_AA_V1.ptClaimCap));
    for (const c of cand) {
      if (c.d > this.effRadiusM || desired.size >= cap) break;
      desired.add(c.id);
    }
    const edgeD = this.effRadiusM * RELEASE_SLACK;
    let changed = false;
    for (const s of this.slots.values()) {
      if (desired.has(s.site)) { if (s.leaving) { s.leaving = false; s.fade = 1 - s.fade; } continue; }
      if (s.leaving) continue;
      if (s.d <= edgeD) continue; // hysteresis
      this.startLeave(s);
      changed = true;
    }
    for (const id of desired) {
      if (this.slots.has(id)) continue;
      if (this.slots.size >= this.capacity) break;
      const o = id * 6;
      let impId = -1;
      if (this.api) {
        const near = this.api.nearest(this.sites[o]!, this.sites[o + 2]!, 1, new Set(), 2.5);
        if (near.length) impId = near[0]!.id; // keep animates 1 -> hidden in fadeStep
      }
      this.slots.set(id, {
        site: id, x: this.sites[o]!, z: this.sites[o + 2]!, baseY: this.sites[o + 1]! - 0.05,
        yaw: this.sites[o + 3]!, scale: this.sites[o + 4]!,
        state: initialLod(LEVELS - 1), level: -1, d: this.siteDist(id, camPos), impId,
        fade: 0, leaving: false, prevLevel: -1, lvFade: 1
      });
      changed = true;
    }
    return changed;
  }

  /** Advance claimed trees' LOD (decider/bands, hero-radius + hero cap force L0,
   * per-level caps demote/release the farthest). True when any level changed. */
  /** The live cascade-0 fit (ptStand c0Fit); null = the NEAR_SHADOW_M radius only. */
  private shade: PtShadeFit | null = null;
  setShade(v: PtShadeFit | null): void { this.shade = v; }

  /** Does this tree cast into cascade 0? Its bounding sphere, projected along the sun, must
   *  overlap the cascade's fit sphere (lateral distance <= r + R), and lie no further toward
   *  the sun than the cascade camera's own reach (fit radius + caster margin). */
  private shadeReaches(s: PoolSlot): boolean {
    const f = this.shade;
    if (!f) return false;
    const R = f.treeR * s.scale;
    const dx = s.x - f.cx, dy = s.baseY + f.treeCy * s.scale - f.cy, dz = s.z - f.cz;
    const along = dx * f.sx + dy * f.sy + dz * f.sz;
    if (along > f.behindM + R || along < -(f.r + R)) return false;
    const lx = dx - f.sx * along, ly = dy - f.sy * along, lz = dz - f.sz * along;
    return lx * lx + ly * ly + lz * lz <= (f.r + R) * (f.r + R);
  }

  advance(camPos: THREE.Vector3, dt: number, heroRadiusM: number, view: { frustum: THREE.Frustum; cy: number; r: number } | null): boolean {
    const sph = new THREE.Sphere();
    let changed = false;
    for (const s of this.slots.values()) {
      const d = this.siteDist(s.site, camPos);
      s.d = d;
      const nearSh = d <= this.nearShadowM || this.shadeReaches(s);
      if (nearSh !== s.nearSh) { s.nearSh = nearSh; changed = true; } // shadow-only set moved
      // PT.10L: cull by the tree's bounding SPHERE against the real frustum (was the
      // trunk-centre direction in a widened cone: a crown beside you still filled the
      // screen edge after its centre left the cone, and the tree vanished early).
      if (view) {
        sph.center.set(s.x, s.baseY + view.cy * s.scale, s.z);
        sph.radius = view.r * s.scale;
        if (!view.frustum.intersectsSphere(sph)) {
          if (s.level !== -1) { s.level = -1; changed = true; }
          continue;
        }
      }
      s.state = advanceLod(s.state, d, dt, this.bands, OAK_PIXEL_RULE.hysteresis, OAK_PIXEL_RULE.fadeS);
      const w = lodWeights(s.state, LEVELS + 1);
      let lv = 0;
      for (let k = 1; k < w.length; k++) if (w[k]! > w[lv]!) lv = k;
      s.bandLv = Math.min(lv, LEVELS - 1);
      if (s.level === -1) { s.level = -2; } // re-entered view: level set below
    }
    // PT.10L caps by DISTANCE RANK (replaces the old pinned capLv demotion, which
    // left a demoted tree stuck at coarse L2 all the way in to the hero radius and
    // then popped it straight to L0): the nearest in-view trees fill L0, then L1,
    // then L2; a tree's level = max(its band level, its rank level). Leaving trees
    // keep their level until their impostor has faded back in.
    for (const s of this.slots.values()) {
      if (s.level === -1 || s.leaving) continue;
      // distance band with hysteresis around the CURRENT level's edges
      const cur = s.level >= 0 ? s.level : -1;
      const edge = (i: number): number => PT_BANDS_M[i]! + (cur === -1 ? 0 : cur <= i ? BAND_HYST_M : -BAND_HYST_M);
      const lv = FORCE_LV ?? (s.d <= heroRadiusM ? 0 : s.d < edge(0) ? 0 : s.d < edge(1) ? 1 : 2);
      if (lv !== s.level) {
        // dither from the old level only when it was on screen (not re-entering view)
        if (s.level >= 0) { s.prevLevel = s.level; s.lvFade = 0; } else { s.prevLevel = -1; s.lvFade = 1; }
        s.level = lv; changed = true;
      }
    }
    for (const s of this.slots.values()) {
      if (s.prevLevel < 0) continue;
      s.lvFade = Math.min(1, s.lvFade + dt / LEVEL_FADE_S);
      if (s.lvFade >= 1 || s.level < 0) s.prevLevel = -1;
      changed = true; // fade values are per-instance attributes: rewrite while fading
    }
    for (const s of this.slots.values()) if (s.leaving && s.level === -2) { s.level = LEVELS - 1; changed = true; }
    if (this.fadeStep(dt)) changed = true;
    return changed;
  }

  private startLeave(s: PoolSlot): void {
    s.leaving = true;
    s.fade = 1 - s.fade; // continue from the current impostor coverage
  }

  /** Animate the impostor keeps of fading slots; delete fully released slots.
   * Signed keep (impostorInstances HAB H1): +k draws where bayer <= k. */
  private fadeStep(dt: number): boolean {
    let removed = false;
    const step = dt / HANDOFF_FADE_S;
    for (const [id, s] of [...this.slots]) {
      if (s.fade >= 1 && !s.leaving) continue;
      s.fade = Math.min(1, s.fade + step);
      if (s.leaving) {
        if (s.impId >= 0) this.api?.setKeep(s.impId, s.fade >= 1 ? 1 : s.fade);
        if (s.fade >= 1) { this.slots.delete(id); removed = true; }
      } else if (s.impId >= 0) this.api?.setKeep(s.impId, s.fade >= 1 ? -1 : 1 - s.fade);
    }
    return removed;
  }

  /** PT.10L: EVERY claimed tree within maxD, whatever its visible level or view
   * state, so cascade 0's shade never changes shape on a level swap; returns count. */
  writeShadowOnly(b: { wood: THREE.InstancedMesh; leaf: THREE.InstancedMesh }, maxD: number,
    take?: (site: number) => boolean, k0 = 0): number {
    let k = k0;
    const cap = b.wood.instanceMatrix.count;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const s of this.slots.values()) {
      if (k >= cap || (s.d > maxD && s.nearSh !== true) || (take && !take(s.site))) continue;
      // The impostor turns a tree by +yaw as x' = c x - s z (vegPlace.glsl, impostorBlendTsl
      // toWorld); three's Euler Y is x' = c x + s z, so the mesh takes -yaw or it shows the
      // tree mirrored-rotated against its own impostor (user 12-14: L2 <-> impostor pose pop).
      q.setFromEuler(e.set(0, -s.yaw, 0));
      m4.compose(v.set(s.x, s.baseY, s.z), q, sc.setScalar(s.scale));
      b.wood.setMatrixAt(k, m4);
      b.leaf.setMatrixAt(k, m4);
      k++;
    }
    return k;
  }

  /** Write claimed members of bucket lv starting at k; returns the next free slot.
   *  `take` (oak variants, user 12-29): only the sites this bucket set draws. */
  writeInto(buckets: { wood: THREE.InstancedMesh; leaf: THREE.InstancedMesh }[], lv: number, k0: number,
    take?: (site: number) => boolean): number {
    let k = k0;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const b = buckets[lv]!, cap = b.wood.instanceMatrix.count;
    const fw = b.wood.geometry.getAttribute('iFade') as THREE.InstancedBufferAttribute | undefined;
    const fl = b.leaf.geometry.getAttribute('iFade') as THREE.InstancedBufferAttribute | undefined;
    for (const s of this.slots.values()) {
      const inNew = s.level === lv, inOld = s.prevLevel === lv && s.lvFade < 1;
      if ((!inNew && !inOld) || k >= cap || (take && !take(s.site))) continue;
      // The impostor turns a tree by +yaw as x' = c x - s z (vegPlace.glsl, impostorBlendTsl
      // toWorld); three's Euler Y is x' = c x + s z, so the mesh takes -yaw or it shows the
      // tree mirrored-rotated against its own impostor (user 12-14: L2 <-> impostor pose pop).
      q.setFromEuler(e.set(0, -s.yaw, 0));
      m4.compose(v.set(s.x, s.baseY, s.z), q, sc.setScalar(s.scale));
      b.wood.setMatrixAt(k, m4);
      b.leaf.setMatrixAt(k, m4);
      // iFade code (levelFadeMask): [0,1] = dithering IN, 2+[0,1] = dithering OUT
      const f = inNew ? (s.prevLevel >= 0 ? s.lvFade : 1) : 2 + s.lvFade;
      fw?.setX(k, f); fl?.setX(k, f);
      k++;
    }
    if (fw) fw.needsUpdate = true;
    if (fl) fl.needsUpdate = true;
    return k;
  }
}
