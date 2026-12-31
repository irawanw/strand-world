/* buildGrassPack.ts - P2b: a 2.5 m grass PATCH as a v2 pack (planner C2-fix format).
 *
 * One instance = one patch. All blades are 16 B instance records (the v2 LEAF_INSTANCE layout);
 * there is no wood. Blade roots use a jittered grid (Poisson-like ~0.35 m spacing, deterministic
 * from the variant seed) with per-blade yaw, scale 0.7-1.3 and a wind-axis id. The atlas is baked
 * from this SAME full blade set (MATCH RULE 1). Meshopt-encoded like the oak packs.
 *
 * Inputs: variant seed + patch size. Outputs: PackData + a measured report.
 * Invariants: deterministic; L1/L2 are prefixes of the Morton-sorted blade list.
 * How to change safely: blade shape lives in `grassBladeShape` here (the baked low-poly form);
 *   the runtime instanced material uses the shipped blade ladder, not this preview shape. */
import * as THREE from 'three';
import { MeshoptEncoder } from 'meshoptimizer';
import {
  LEAF_INSTANCE_BYTES, quantPos, morton3,
  lodScaleFor, cullFor, type PackData
} from './packTypes';
import {
  realGrassSlots, realGrassBladeGeometry, realForbPlants, realForbGeometry,
  SLOTS_PER_M2, FANS_PER_SLOT, PATCH_M as REAL_PATCH_M
} from '../../../lab/poc/grassPatch';

/** Patch side (metres). R2: the DENSITY now comes from GRASS_KIND, not a fake 0.35 m grid. */
export const PATCH_M = REAL_PATCH_M;
export const BLADE_SPACING_M = PATCH_M / Math.round(Math.sqrt(SLOTS_PER_M2 * PATCH_M * PATCH_M));

export interface PatchBuildReport {
  seed: number;
  kind: string;
  heightM: number;
  genHash: string;
  bladeCount: number;
  /** physical blades per m² = game slots/m² × FAN (3) */
  bladesPerM2: number;
  /** slots per m², straight from GRASS_KIND.bladesNear / GRASS_V1.patchM² */
  slotsPerM2: number;
  l1Prefix: number;
  l2Prefix: number;
  bounds: [number, number, number, number, number, number];
  gpuBytes: number;
  diskBytes: number;
}

/** Deterministic 0..1 from 3 integers (core/rng spirit; no Math.random). */
function hash3(x: number, y: number, s: number): number {
  let h = Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca6b) ^ Math.imul(s | 0, 0xc2b2ae35);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export interface Blade { x: number; z: number; yaw: number; scale: number; height: number }

/** P2c flora profiles: same patch format, different density/height/colour per family. */
export const FLORA_PROFILE: Record<string, { spacing: number; height: [number, number]; colour: [number, number, number]; kindClass: string }> = {
  grass: { spacing: 0.35, height: [0.35, 0.8], colour: [0.32, 0.55, 0.16], kindClass: 'grass' },
  flower: { spacing: 0.45, height: [0.3, 0.6], colour: [0.75, 0.55, 0.25], kindClass: 'flower' },
  bush: { spacing: 0.55, height: [0.9, 1.6], colour: [0.2, 0.38, 0.14], kindClass: 'shrub' }
};

/** R2: blade roots from the REAL generators. Grass = GRASS_KIND density + blade ladder;
 *  flower/bush = world/scatter/forbs.forbPlants at density 1, mapped to the 16 B record shape. */
export function grassBlades(seed: number, patchM = PATCH_M, spacing = BLADE_SPACING_M, kind = 'grass'): Blade[] {
  void spacing;
  if (kind === 'grass') {
    return realGrassSlots(seed, patchM).map((s) => ({
      x: s.x, z: s.z, yaw: s.yaw,
      scale: 0.7 + (s.height / (GRASS_MAX_H * 1.25)) * 0.6,
      height: s.height
    }));
  }
  return realForbPlants(seed, patchM).map((p) => ({
    x: p.x, z: p.z, yaw: p.yaw, scale: 0.7 + (p.stemH / 1.0) * 0.6, height: p.stemH
  }));
}

const GRASS_MAX_H = 0.95; // GRASS_KIND.heightCeilM

/** One 16 B blade instance record: pos u16x3, quat i8x4, scale u8, rank/birth u8, axis u16. */
function quantBlade(b: Blade, bounds: readonly number[], maxScale: number, q: THREE.Quaternion): Uint8Array {
  const out = new Uint8Array(LEAF_INSTANCE_BYTES);
  const dv = new DataView(out.buffer);
  const [qx, qy, qz] = quantPos(b.x, 0, b.z, bounds);
  dv.setUint16(0, qx, true); dv.setUint16(2, qy, true); dv.setUint16(4, qz, true);
  q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.yaw);
  dv.setInt8(6, Math.round(q.x * 127)); dv.setInt8(7, Math.round(q.y * 127));
  dv.setInt8(8, Math.round(q.z * 127)); dv.setInt8(9, Math.round(q.w * 127));
  out[10] = Math.max(0, Math.min(255, Math.round((b.scale / maxScale) * 255)));
  out[11] = Math.round(hash3(Math.round(b.x * 100), Math.round(b.z * 100), 5) * 255); // rank
  out[12] = 0; // birth
  dv.setUint16(13, 0, true); // axis (trunk/patch bend for now; P8 refines)
  return out;
}

/** Build one grass patch pack (v2). Async only for meshopt WASM init. */
export async function buildGrassPack(seed: number, kind = 'grass'): Promise<{ data: PackData; report: PatchBuildReport }> {
  await MeshoptEncoder.ready;
  const blades = grassBlades(seed, PATCH_M, BLADE_SPACING_M, kind);
  const prof = FLORA_PROFILE[kind] ?? FLORA_PROFILE.grass!;
  const bounds: PackData['bounds'] = [-PATCH_M / 2, 0, -PATCH_M / 2, PATCH_M / 2, prof.height[1] * 1.4, PATCH_M / 2];
  const maxScale = 1.3;
  const q = new THREE.Quaternion();
  const order = blades.map((_, i) => i).sort((a, b) => {
    const ba = blades[a]!, bb = blades[b]!;
    const ka = morton3(...quantPos(ba.x, 0, ba.z, bounds).map((v) => (v >> 6) & 0x3ff) as [number, number, number]);
    const kb = morton3(...quantPos(bb.x, 0, bb.z, bounds).map((v) => (v >> 6) & 0x3ff) as [number, number, number]);
    return ka - kb;
  });
  const leaves = new Uint8Array(order.length * LEAF_INSTANCE_BYTES);
  for (let i = 0; i < order.length; i++) leaves.set(quantBlade(blades[order[i]!]!, bounds, maxScale, q), i * LEAF_INSTANCE_BYTES);
  const l1 = Math.floor(order.length * 0.5), l2 = Math.floor(order.length * 0.25);
  const encLeaves = MeshoptEncoder.encodeVertexBuffer(leaves, order.length, LEAF_INSTANCE_BYTES);
  const gpuBytes = leaves.length; // no wood, no wind for a patch
  const diskBytes = encLeaves.length;
  const s = `${kind}|${seed}|${PATCH_M}|${BLADE_SPACING_M}|2`;
  let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  const report: PatchBuildReport = {
    seed, kind, heightM: prof.height[1], genHash: (h >>> 0).toString(16).padStart(8, '0'),
    bladeCount: order.length, slotsPerM2: SLOTS_PER_M2,
    bladesPerM2: kind === 'grass' ? SLOTS_PER_M2 * FANS_PER_SLOT : order.length / (PATCH_M * PATCH_M),
    l1Prefix: l1, l2Prefix: l2, bounds, gpuBytes, diskBytes
  };
  return {
    data: {
      bounds, woodVertices: new Uint8Array(0), woodVertexCount: 0,
      woodIndices: new Uint8Array(0), indexCount: 0, index32: false,
      leaves: encLeaves.slice(), leafCount: order.length, l1Prefix: l1, l2Prefix: l2,
      windRest: new Float32Array(0),
      l1WoodVertices: new Uint8Array(0), l1WoodVertexCount: 0,
      l1WoodIndices: new Uint8Array(0), l1IndexCount: 0, l1Index32: false,
      encoded: { wood: false, woodIndex: false, leaves: true }
    },
    report
  };
}

/** Merged full-blade geometry for the atlas bake (each blade = a 4-triangle tapered strip). */
export function grassAtlasSource(seed: number, kind = 'grass'): { geometry: THREE.BufferGeometry; radius: number; leafColor: THREE.Color; barkColor: THREE.Color } {
  const prof = FLORA_PROFILE[kind] ?? FLORA_PROFILE.grass!;
  const g = kind === 'grass'
    ? realGrassBladeGeometry(realGrassSlots(seed, PATCH_M))
    : realForbGeometry(realForbPlants(seed, PATCH_M), kind === 'bush');
  return { geometry: g, radius: PATCH_M * 0.62, leafColor: new THREE.Color(...prof.colour), barkColor: new THREE.Color(0.3, 0.3, 0.2) };
}

export function grassMeta(report: PatchBuildReport, variant: number, atlasUrl: string, normalUrl: string): Record<string, unknown> {
  return {
    kind: report.kind, variant, kindClass: (FLORA_PROFILE[report.kind] ?? FLORA_PROFILE.grass!).kindClass, height: report.heightM, bounds: report.bounds,
    lodScale: lodScaleFor(report.heightM), cull: cullFor(report.heightM), texelScale: 2,
    parts: [
      { name: 'L0', vertCount: 0, indexCount: 0, byteOffset: 0, index32: false },
      { name: 'L1', vertCount: 0, indexCount: 0, byteOffset: 0, index32: false }
    ],
    // The hemi-oct bake framed each cell around a sphere of this radius (PATCH_M*0.62).
    // createImpostor MUST use it as R: the atlas stores depth as dot(f,p)/R, so a
    // different R moves every decoded surface and the march cannot find the grass.
    radius: PATCH_M * 0.62,
    atlas: { url: atlasUrl, normalUrl, frames: 36, px: 128, grid: 6, format: 'rgba8' },
    wind: { axes: 0, url: '' },
    leaves: { count: report.bladeCount, l1Prefix: report.l1Prefix, l2Prefix: report.l2Prefix },
    genHash: report.genHash,
    pack: `${report.kind}-${variant}.bin`
  };
}
