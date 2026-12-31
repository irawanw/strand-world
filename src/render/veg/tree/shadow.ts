/* shadow.ts - light from above (OAK3-2c, Palubicki et al. 2009 §4.2): the shade grid that
 * makes a bole.
 *
 * Markers measure FREE SPACE, not shade - a low limb on the lit outer shell wins markers all
 * its life and never starves, so occupancy-only light grows a broom from base to tip (the
 * OAK3-2b finding). The paper's own answer is a shadow-propagation environment: a voxel grid
 * of shade s, every metamer drops a shade pyramid BELOW its tip (Delta s = a * b^(-depth),
 * depth 0..qMax, spread over (2q+1)^2 cells at that depth), and a bud's light is
 * Q = max(C - s + a, 0) / C - the "+ a" cancels the metamer's own q=0 shade, so a tip in the
 * open sits exactly at full light. Shade CASCASES: every layer of the crown shades the layer
 * under it, so deep interior wood reaches Q = 0 and the shed rule from shed.ts does the rest -
 * the bole rises with the crown, with no special pruning pass.
 *
 * Markers stay in the loop for SPACE (occupancy pruning and the winning direction V); shadow
 * supplies Q. V blends toward the least-shaded of the six neighbour cells - light direction
 * from the paper's §4.2 combined with the marker V.
 *
 * The field is INCREMENTAL: growTo adds the year's new metamers after extend and subtracts
 * (sign -1) the axes compaction removes - never a full rebuild, so a year costs the new wood
 * only. Same (skeleton, field) in, same Q out; addShade(p, +1) then addShade(p, -1) is exact
 * (Float32 add of the same value cancels).
 *
 * How to change safely: voxelM ~ 2 * internodeM or the pyramid's footprint stops matching the
 * wood's footprint; qMax beyond ~8 makes the whole ground layer dark and the model slow. Keep
 * the pyramid DOWNWARD only - shade above a tip would starve it in the open sky. */
import type { BudEnv } from './budEnv';
import type { Skeleton, Vec3 } from './types';

/** Shadow knobs; a slice of the species row (src/config/trees/). */
export interface ShadowRow {
  /** shade added directly under a tip (and the open-sky bias of the Q formula). */
  shadowA: number;
  /** decay base: a tip shades depth d by a * b^-d. */
  shadowB: number;
  /** how many cells deep the pyramid reaches. */
  shadowQMax: number;
  /** full light C: Q = max(C - s + a, 0) / C. */
  lightC: number;
  /** the voxel's edge, metres (row.internodeM * 2 is the paper's footprint). */
  voxelM: number;
}

/** The shade grid. Origin at (-halfXZ, 0, -halfXZ); s is row-major y-slab. */
export interface ShadowField {
  nx: number; ny: number; nz: number;
  ox: number; oy: number; oz: number;
  voxel: number;
  s: Float32Array;
  row: ShadowRow;
}

export function newShadowField(bounds: { halfXZ: number; maxY: number }, row: ShadowRow): ShadowField {
  const v = row.voxelM;
  const nx = Math.max(1, Math.ceil((2 * bounds.halfXZ) / v));
  const nz = nx;
  const ny = Math.max(1, Math.ceil(bounds.maxY / v));
  return { nx, ny, nz, ox: -bounds.halfXZ, oy: 0, oz: -bounds.halfXZ, voxel: v, s: new Float32Array(nx * ny * nz), row };
}

function cellOf(sf: ShadowField, p: Vec3): [number, number, number] {
  const v = sf.voxel;
  return [
    Math.floor((p[0] - sf.ox) / v), Math.floor((p[1] - sf.oy) / v), Math.floor((p[2] - sf.oz) / v),
  ];
}

/** Drop (sign 1) or lift (sign -1) one metamer's shade pyramid below tip p: at depth d every
 * cell of the (2d+1)^2 footprint takes a * b^-d (the paper's cone, with shadowA tuned small
 * so a dense crown - not one leaf - is what sums to darkness; the Q bias +a cancels only the
 * metamer's OWN q=0 pyramid). That gradient is what kills interior + sub-crown wood (the
 * bole) while sky-facing twigs stay lit. Out-of-grid cells are clipped. */
export function addShade(sf: ShadowField, p: Vec3, sign = 1): void {
  const [cx, cy, cz] = cellOf(sf, p);
  const qMax = Math.round(sf.row.shadowQMax);
  for (let d = 0; d <= qMax; d++) {
    const y = cy - d;
    if (y < 0) break;
    const ds = sign * sf.row.shadowA * Math.pow(sf.row.shadowB, -d);
    for (let dx = -d; dx <= d; dx++) {
      const x = cx + dx;
      if (x < 0 || x >= sf.nx) continue;
      for (let dz = -d; dz <= d; dz++) {
        const z = cz + dz;
        if (z < 0 || z >= sf.nz) continue;
        const j = (y * sf.nz + z) * sf.nx + x;
        sf.s[j] = (sf.s[j] ?? 0) + ds;
      }
    }
  }
}

/** The shade accumulated in the cell holding p. */
export function shadeAt(sf: ShadowField, p: Vec3): number {
  const [cx, cy, cz] = cellOf(sf, p);
  if (cx < 0 || cx >= sf.nx || cy < 0 || cy >= sf.ny || cz < 0 || cz >= sf.nz) return 0;
  return sf.s[(cy * sf.nz + cz) * sf.nx + cx] ?? 0;
}

/** A bud's light, 0..1: full light C minus the shade above, + a for its own q=0 pyramid. */
export function lightQ(sf: ShadowField, p: Vec3): number {
  const C = sf.row.lightC;
  return Math.min(1, Math.max(0, (C - shadeAt(sf, p) + sf.row.shadowA) / C));
}

/** OAK3-N3: the direction light comes FROM, by central differences of the voxel light field.
 * A leaf turns its blade normal toward this, so a crown's leaves face the gaps between clumps
 * instead of pointing along a random roll. Falls back to world up in open sky / deep shade. */
export function lightDirAt(sf: ShadowField, p: Vec3, out: Vec3): void {
  const h = Math.max(sf.row.voxelM, 1e-3);
  const dx = lightQ(sf, [p[0] + h, p[1], p[2]]) - lightQ(sf, [p[0] - h, p[1], p[2]]);
  const dy = lightQ(sf, [p[0], p[1] + h, p[2]]) - lightQ(sf, [p[0], p[1] - h, p[2]]);
  const dz = lightQ(sf, [p[0], p[1], p[2] + h]) - lightQ(sf, [p[0], p[1], p[2] - h]);
  const l = Math.hypot(dx, dy, dz);
  if (l < 1e-4) { out[0] = 0; out[1] = 1; out[2] = 0; return; }
  out[0] = dx / l; out[1] = dy / l; out[2] = dz / l;
}

/** Unit direction toward the least-shaded of the six neighbour cells (out), or false when no
 * neighbour is darker than the bud's own cell (open sky or deep shade - no light cue). */
export function leastShadeDir(sf: ShadowField, p: Vec3, out: Vec3): boolean {
  const [cx, cy, cz] = cellOf(sf, p);
  const own = shadeAt(sf, p);
  let best = own;
  let bx = 0;
  let by = 0;
  let bz = 0;
  for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
    const x = cx + dx;
    const y = cy + dy;
    const z = cz + dz;
    if (x < 0 || x >= sf.nx || y < 0 || y >= sf.ny || z < 0 || z >= sf.nz) continue;
    const v = sf.s[(y * sf.nz + z) * sf.nx + x] ?? 0;
    if (v < best - 1e-6) { best = v; bx = dx; by = dy; bz = dz; }
  }
  if (bx === 0 && by === 0 && bz === 0) return false;
  out[0] = bx; out[1] = by; out[2] = bz;
  return true;
}

const DIR: Vec3 = [0, 0, 0];

/** This year's bud Q = the marker Q (SPACE) times the shadow light (LIGHT) - the paper's
 * combination: a bud needs free space AND photons, so the marker count still caps the vigour
 * pool (shadow alone would give every open-sky bud Q = 1 and run away). Called after
 * perceive (which owns the arrays) and before allocate; V blends toward the least-shaded
 * neighbour only where there is light to steer by. */
export function applyLight(sk: Skeleton, env: BudEnv, sf: ShadowField): void {
  for (let i = 0; i < sk.m.length; i++) {
    const mm = sk.m[i]!;
    const light = lightQ(sf, mm.p1);
    env.qA[i] = (env.qA[i] ?? 0) * light;
    env.qL[i] = (env.qL[i] ?? 0) * light;
    if (light <= 0) continue;
    if (!leastShadeDir(sf, mm.p1, DIR)) continue;
    for (const arr of [env.vOptA, env.vOptL]) {
      const o = i * 3;
      let vx = arr[o]! + DIR[0];
      let vy = arr[o + 1]! + DIR[1];
      let vz = arr[o + 2]! + DIR[2];
      const m = Math.hypot(vx, vy, vz);
      if (m > 1e-6) {
        vx /= m; vy /= m; vz /= m;
        arr[o] = vx; arr[o + 1] = vy; arr[o + 2] = vz;
      }
    }
  }
}
