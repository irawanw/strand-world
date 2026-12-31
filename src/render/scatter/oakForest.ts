/* oakForest.ts - OAK4 Step A: the forest gate scene in lab v2. Plant N oaks on the meadow
 * around the hero slot at a seeded Poisson-disc set of positions, heightAt-checked, with ONE
 * instanced draw (the best tier available today: the hero's merged SOTM geometry, tier chosen
 * per vertex by the pixel rule). Step E replaces this with per-level merged meshes + transitions.
 * Inputs: URL ?forest=N&mix=..., the hero's merged geometry, height field, seed.
 * Outputs: an InstancedBufferGeometry placement set + a report (counts per band, draws).
 * Invariants: deterministic (core/rng), no pop (this is a static placement, no LOD timer),
 * yaw 0 (the leaf LOD CPU distances ignore rotation), bark untouched.
 * How to change safely: the mix table and Poisson radius live here; positions never overlap. */
import * as THREE from 'three';
import { rand, hashString } from '../../core/rng';
import { I } from '../shared/instLayout';
import { FOREST_WALK_LAB } from '../../config/forestWalkLab';
import { WATER_V1 } from '../../config/water';
import { isBeachAt } from '../../world/shoreSetback';
import { reliefSeatCpu } from '../../world/groundRelief';

/** X8 standXform contract: the per-tree placement variation. R6a only brings the type so the
 *  SI placement mirror compiles on the x10 baseline; HQ7 (later, opt-in) assigns the values.
 *  Invariants: yaw in radians, scale dimensionless, tiltX/tiltZ in radians. */
export interface Variation {
  variant: number; yaw: number; scale: number; tiltX: number; tiltZ: number; tint: number;
}

export interface ForestSpec {
  enabled: boolean;
  count: number;
  /** [nearM, farM, share] bands; share is a fraction of count. */
  mix: ReadonlyArray<readonly [number, number, number]>;
  /** R2b: the half-side actually used to fit `count` at the crown gap (metres). */
  halfM: number;
  positions: Array<[number, number]>; // x,z (world), already heightAt-checked
}

const DEFAULT_MIX: ReadonlyArray<readonly [number, number, number]> = [
  [5, 15, 0.2],          // 2 of 10
  [15, 60, 0.8 - 0.2],   // 6 of 10
  [60, 300, 0],          // filled by the extra far rings below
  [300, 1000, 0]
];
/** The full 260-tree default: 2 near, 8 mid, 50 mid-far, 200 far. */
const FULL_MIX: ReadonlyArray<readonly [number, number, number]> = [
  [5, 15, 2 / 260], [15, 60, 8 / 260], [60, 300, 50 / 260], [300, 1000, 200 / 260]
];

/** X10 R2b: the built tree's horizontal crown radius in metres, measured from its leaf
 *  anchors (object space; the stand's instance scale is 1). Never type a radius constant. */
export function crownRadiusM(items: ReadonlyArray<{ readonly p: readonly [number, number, number] }>): number {
  let r2 = 0;
  for (const it of items) r2 = Math.max(r2, it.p[0] ** 2 + it.p[2] ** 2);
  return Math.sqrt(r2);
}

export function forestSpec(q: URLSearchParams, hx: number, hz: number, crownR: number,
  /** S3: the DEM's ground height at a candidate; absent in the pure-data tests.
   * A bole below the sea line + `shoreSetbackM` is beach, not oak habitat. */
  heightAt?: (x: number, z: number) => number): ForestSpec {
  // `forest` belongs to the SI overlay; the mesh stand owns `fwN` (FW4).
  const lab = q.get('lab') === FOREST_WALK_LAB.flag;
  const raw = q.get(FOREST_WALK_LAB.trees.countParam);
  const enabled = raw !== null ? raw !== '0' : lab;
  const count = enabled ? Math.max(1, Math.min(600,
    Number(raw) || FOREST_WALK_LAB.trees.count)) : 0;
  // Fast LOD test scene: `fwDiamond=R` = exactly 4 oaks R metres N/E/S/W of the
  // hero slot (default 12 m) so one walk crosses every band edge on a known tree.
  if (q.has('fwDiamond')) {
    const R = Number(q.get('fwDiamond')) || 12;
    return { enabled: true, count: 4, mix: DEFAULT_MIX, halfM: R,
      positions: [[hx + R, hz], [hx, hz + R], [hx - R, hz], [hx, hz - R]] };
  }
  const useFull = (q.get('mix') ?? 'ten') !== 'ten';
  const mix = useFull ? FULL_MIX : DEFAULT_MIX;
  const seed = Number(q.get('seed')) || FOREST_WALK_LAB.seed;
  const positions: Array<[number, number]> = [];
  const radii: number[] = [];
  const purpose = hashString('oakForest');
  const cfg = FOREST_WALK_LAB.spacing;
  const gap = (ra: number, rb: number): number =>
    Math.max(cfg.minTrunkGapM, cfg.crownGapFactor * (ra + rb));
  const needed = gap(crownR, crownR);
  // R2b: keep the COUNT, grow the square to fit it (the old fixed 25 m half-side with
  // 400/ha overlapped crowns 2-3 deep). Centred on spawn, so C1-C4 stay inside it.
  const half = lab ? Math.ceil(0.5 * Math.sqrt(count * needed * needed / cfg.pack)) : 0;
  const walk = FOREST_WALK_LAB.cams[0]!;
  const wx = walk.dxM, wz = walk.dzM, wlen = Math.hypot(wx, wz);
  const onWalkLine = (x: number, z: number): boolean => wlen > 0 &&
    Math.abs((x - hx) * wz - (z - hz) * wx) / wlen < cfg.pathClearM;
  for (let i = 0; i < count; i++) {
    // pick a band by cumulative share (the last band absorbs rounding)
    let acc = 0, band = mix[mix.length - 1]!;
    for (const b of mix) { acc += b[2]; if (i / count < acc) { band = b; break; } }
    let placed = false;
    for (let t = 0; t < cfg.tries; t++) {
      let x: number, z: number;
      if (lab) {
        x = hx + (rand(seed, purpose, i, t, 0) * 2 - 1) * half;
        z = hz + (rand(seed, purpose, i, t, 1) * 2 - 1) * half;
      } else {
        const a = rand(seed, purpose, i, t, 0) * Math.PI * 2;
        const r = band[0] + (band[1] - band[0]) * Math.sqrt(rand(seed, purpose, i, t, 1));
        x = hx + Math.cos(a) * r; z = hz + Math.sin(a) * r;
      }
      if (onWalkLine(x, z)) continue;
      // S3 habitat + GROUND-V2 ("pls no oak on beach, beach must be sand"): both
      // the old height band and the new 8-sample horizontal circle setback must
      // pass; the setback matches WATER_V1.shore.sandWidthM, so no bole stands on
      // the widened dry sand.
      if (heightAt !== undefined &&
        (heightAt(x, z) < WATER_V1.seaLevelM + FOREST_WALK_LAB.trees.shoreSetbackM ||
          isBeachAt(x, z, heightAt))) continue;
      let ok = true;
      for (let j = 0; j < positions.length; j++) {
        const p = positions[j]!;
        const need = gap(radii[j]!, crownR);
        if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < need * need) { ok = false; break; }
      }
      if (ok) { positions.push([x, z]); radii.push(crownR); placed = true; break; }
    }
    // count is a CAP, never a promise. With the grown half-side it is met; if a
    // tree cannot be placed we stop rather than pack the square edge into a wall.
    if (!placed) break;
  }
  return { enabled, count, mix, positions, halfM: half };
}

/** The 13-float placement records for N oaks, on the drawn ground (cuts MINUS sink). */
export function forestPlacement(spec: ForestSpec, height: { cutsAt(x: number, z: number, out: Float32Array, above: number): void },
  sink: number): Float32Array {
  const data = new Float32Array(spec.positions.length * I.STRIDE);
  const cuts = new Float32Array(3);
  spec.positions.forEach(([x, z], i) => {
    height.cutsAt(x, z, cuts, 0);
    const o = i * I.STRIDE;
    // User 12-28 relief: the bole is sunk into a bump, never floating over a dip.
    const hAdd = reliefSeatCpu(x, z, cuts[0]!, WATER_V1.seaLevelM);
    data[o + I.XZ] = x; data[o + I.XZ + 1] = z;
    data[o + I.CUTS] = cuts[0]! + hAdd - sink;
    data[o + I.CUTS + 1] = cuts[1]! + hAdd - sink;
    data[o + I.CUTS + 2] = cuts[2]! + hAdd - sink;
    data[o + I.ROT] = 1; data[o + I.ROT + 1] = 0; // yaw 0
    data[o + I.ROT + 2] = 0; data[o + I.ROT + 3] = 0;
    data[o + I.PARAMS] = 1; data[o + I.PARAMS + 1] = 1; data[o + I.PARAMS + 2] = 12; // scale, shade, height
    data[o + I.BIRTH] = 0; // born at boot, like the hero: a future birth dissolves at early uTime
  });
  return data;
}

export { buildForestParts } from '../shared/forestCrown';

/** One instanced draw for all N oaks: the hero's merged SOTM geometry with N placement records. */
export function buildForestMesh(src: THREE.BufferGeometry, material: THREE.Material, data: Float32Array,
  instanceGeo: (src: THREE.BufferGeometry, extras: readonly string[], data: Float32Array, name: string) => THREE.InstancedBufferGeometry): THREE.Mesh {
  const geo = instanceGeo(src, ['aPart', 'aHeight', 'aBark', 'aDepth', 'aRank', 'aLeafC'], data, 'oak_forest');
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false; // the ring/forest gate is the culler (rock rule)
  return mesh;
}
