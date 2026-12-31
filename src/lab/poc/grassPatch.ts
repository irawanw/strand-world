/* grassPatch.ts — R2 (planner redirect 15:10): real game-generator data for a 2.5 m grass/forb
 * patch. The old P2b/P2c packs used a ~0.35 m fake jitter grid (≈40 blades), which is why the
 * plate showed ~25 spikes. Here the slot count comes from the SHIPPED grass kind
 * (GRASS_KIND.bladesNear / GRASS_V1.patchM² = 192 slots/m²), and the blade form from the SHIPPED
 * blade ladder (bladeShape(FAN, ROWS_TURF)); forbs come from world/scatter/forbs.
 *
 * Inputs: variant seed + patch side. Outputs: slot/plant records and a merged atlas geometry.
 * Invariants: deterministic integer hashes (no Math.random); the blade basis is the game's own.
 * How to change safely: if GRASS_KIND.bladesNear or GRASS_V1.patchM changes, SLOT_COUNT follows. */
import * as THREE from 'three';
import { GRASS_KIND } from '../../config/grass/kindGrass';
import { GRASS_V1 } from '../../config/grass';
import { bladeShape, TIP_UP } from '../../render/grass/grassGeometry';
import { FAN, ROWS_TURF } from '../../render/grass/grassLayout';
import { forbPlants } from '../../world/scatter/forbs';
import { FORBS_V1 } from '../../config/forbs';
import type { ForbPlant } from '../../world/scatter/forbs';

/** The game's NEAR blade density: 12,288 slots over an 8 m patch = 192 slots/m². */
export const SLOTS_PER_M2 = GRASS_KIND.bladesNear / (GRASS_V1.patchM * GRASS_V1.patchM);
/** Each slot is FAN (3) physical blades in the game's ladder. */
export const FANS_PER_SLOT = FAN;
export const PATCH_M = 2.5;
/** The lattice is square: n² slots, n = round(sqrt(density × area)) = 35 → 1225 slots
 *  (196/m², within 2 % of GRASS_KIND's 192/m²). 1225 × 3 fans = 3675 physical blades. */
export const SLOT_N = Math.max(1, Math.round(Math.sqrt(SLOTS_PER_M2 * PATCH_M * PATCH_M)));
export const SLOT_COUNT = SLOT_N * SLOT_N;

function hash3(x: number, y: number, s: number): number {
  let h = Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca6b) ^ Math.imul(s | 0, 0xc2b2ae35);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export interface GrassSlot {
  x: number; z: number; yaw: number;
  /** physical blade height (m), from GRASS_KIND.heightMinM..heightMaxM */
  height: number;
  /** blade half-width (m), from carpetWidth */
  width: number;
  rank: number;
}

/** One slot per cell of a jittered lattice whose cell count pins the game's density exactly. */
export function realGrassSlots(seed: number, patchM = PATCH_M): GrassSlot[] {
  const n = SLOT_N;
  const cell = patchM / n;
  const k = GRASS_KIND;
  const out: GrassSlot[] = [];
  for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) {
    const jx = hash3(ix, iz, seed), jz = hash3(ix, iz, seed + 31);
    const x = -patchM / 2 + (ix + 0.12 + jx * 0.76) * cell;
    const z = -patchM / 2 + (iz + 0.12 + jz * 0.76) * cell;
    const yaw = hash3(ix, iz, seed + 7) * Math.PI * 2;
    const h = k.heightMinM + hash3(ix, iz, seed + 19) * (k.heightMaxM - k.heightMinM);
    const w = k.carpetWidth[0] + hash3(ix, iz, seed + 23) * (k.carpetWidth[1] - k.carpetWidth[0]);
    out.push({ x, z, yaw, height: h * TIP_UP, width: w, rank: hash3(ix, iz, seed + 41) });
  }
  return out;
}

/** Merge the game's real (indexed) blade ladder over every slot into one atlas-source geometry. */
export function realGrassBladeGeometry(slots: readonly GrassSlot[]): THREE.BufferGeometry {
  const sh = bladeShape(FAN, ROWS_TURF);
  const posN = slots.length * sh.verts * 3;
  const pos = new Float32Array(posN), nrm = new Float32Array(posN);
  const uv = new Float32Array(slots.length * sh.verts * 2);
  const part = new Float32Array(slots.length * sh.verts).fill(1);
  const blade = new Float32Array(slots.length * sh.verts);
  const idxArr: number[] = [];
  let w = 0;
  for (let s = 0; s < slots.length; s++) {
    const sl = slots[s]!;
    for (let v = 0; v < sh.verts; v++) {
      // bladeShape's local x = side (-1..1), y = row height (rows already scaled by TIP_UP).
      // The game's grass.vert bends + tapers per row; reproduce that on the CPU stand-in so the
      // atlas source and the review patch are curved blades, not straight pickets.
      const fan = sh.fan[v]!;
      const a = sl.yaw + (fan - 1) * 0.55;
      const fs = 0.8 + fan * 0.12;
      const t = Math.min(1, sh.pos[v * 3 + 1]! / TIP_UP);
      const h = sl.height * fs * t;
      const bend = 0.22 * t * t * sl.height * fs;
      const wide = sh.pos[v * 3]! * sl.width * Math.pow(Math.max(0, 1 - t), 0.6);
      const fx = Math.sin(a), fz = Math.cos(a);
      pos[w * 3] = sl.x + fx * bend + fz * wide;
      pos[w * 3 + 1] = h;
      pos[w * 3 + 2] = sl.z + fz * bend - fx * wide;
      nrm[w * 3] = -fx; nrm[w * 3 + 1] = 0.25; nrm[w * 3 + 2] = fz;
      uv[w * 2] = (sh.pos[v * 3]! + 1) * 0.5; uv[w * 2 + 1] = t;
      blade[w] = s;
      w++;
    }
    for (let t = 0; t < sh.index.length; t++) idxArr.push(sh.index[t]! + s * sh.verts);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
  g.setAttribute('aBlade', new THREE.BufferAttribute(blade, 1));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idxArr), 1));
  return g;
}

/** Atlas-source stand for a real forb patch: a thin stem + a species-coloured head per plant,
 *  with the positions, yaw and stem heights that came from forbPlants. */
export function realForbGeometry(plants: readonly ForbPlant[], tall = false): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], part: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3): void => {
    for (const v of [a, b, c, a, c, d]) { pos.push(v.x, v.y, v.z); nrm.push(0, 0, 1); part.push(1); }
    uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  };
  for (const p of plants) {
    const h = p.stemH * (tall ? 1.5 : 1);
    const cs = Math.cos(p.yaw), sn = Math.sin(p.yaw);
    const base = new THREE.Vector3(p.x, 0, p.z);
    const tip = new THREE.Vector3(p.x + sn * 0.03, h, p.z + cs * 0.03);
    const side = new THREE.Vector3(cs, 0, -sn).multiplyScalar(0.012);
    quad(base.clone().sub(side), base.clone().add(side), tip.clone().add(side), tip.clone().sub(side));
    // rosette leaves from the plant's own leafN/leafLen
    for (let i = 0; i < Math.max(2, p.leafN); i++) {
      const a = p.yaw + (i / p.leafN) * Math.PI * 2;
      const dx = Math.cos(a), dz = Math.sin(a), len = p.leafLen;
      const l = new THREE.Vector3(p.x, 0.02, p.z);
      const r = new THREE.Vector3(p.x + dx * len, 0.06, p.z + dz * len);
      const w = new THREE.Vector3(-dz, 0, dx).multiplyScalar(0.035);
      quad(l.clone().sub(w), l.clone().add(w), r.clone().add(w), r.clone().sub(w));
    }
    // head: dandelion 0 round, daisy 1 wide, yarrow 2 flat, poppy 3 cup, plume 4 thin
    const hr = [0.06, 0.075, 0.05, 0.07, 0.025][p.species] ?? 0.05;
    const hy = [1, 1, 1, 1, 0.8][p.species] ?? 1;
    const c = tip.clone().add(new THREE.Vector3(0, hr * hy, 0));
    const s = new THREE.Vector3(hr, hr * hy, hr);
    quad(c.clone().sub(s), c.clone().add(new THREE.Vector3(s.x, 0, 0)),
      c.clone().add(s), c.clone().add(new THREE.Vector3(-s.x, 0, 0)));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(part), 1));
  return g;
}

/** Real forb clumps over the patch, from the shipped generator at meadow density 1.
 *  forbPlants returns CELL-LOCAL x/z; the cell centre is added so the clump sits in the patch. */
export function realForbPlants(seed: number, patchM = PATCH_M): ForbPlant[] {
  const cellM = FORBS_V1.window.cellM;
  const half = Math.ceil(patchM / cellM) + 1; // cells -half..half around the patch centre
  const out: ForbPlant[] = [];
  for (let cz = -half; cz <= half; cz++) for (let cx = -half; cx <= half; cx++) {
    // CELL indices stay centred on 0 (the seed is a hash of them), and the cell's world centre
    // is cx*cellM. Only plants that land inside the 2.5 m patch are kept.
    for (const p of forbPlants(seed, cx, cz, cellM, 1)) {
      const wx = p.x + cx * cellM, wz = p.z + cz * cellM;
      if (Math.abs(wx) <= patchM / 2 && Math.abs(wz) <= patchM / 2) {
        out.push({ ...p, x: wx, z: wz });
      }
    }
  }
  return out;
}
