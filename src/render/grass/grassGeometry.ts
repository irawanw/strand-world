/* grassGeometry.ts - the static vertex buffers one grass tier draws.
 *
 * Purpose: build the per-tier geometry that every patch instance of that tier
 *   shares. A blade carries no identity beyond its slot (aBlade) and its fan
 *   (aFan); everything else is computed in shaders/grass.vert.glsl.
 * Outputs: THREE.BufferGeometry with `position` (side, up, depth), `aBlade`,
 *   `aFan`, INDEXED: the ladder rows carry 2 vertices each and bands are
 *   triangles over shared rows - exactly one copy of every row, so a vertex
 *   serves the band below and the band above. TierDraw carries the index onto
 *   the growth geometry and detaches it before disposing the old one.
 * Invariants: the row ladders come from grassLayout.ts (rowsForTier,
 *   ROWS_LEAF, ROWS_TURF); vertsPerSlotForTier counts ROW vertices. The index
 *   stream keeps the old (slot, fan, band, quad) triangle order, so the raster
 *   stream is identical to the non-indexed one.
 * How to change safely: a new attribute here must be copied in
 *   TierDraw.grow too, or growth drops it. */
import * as THREE from 'three';

/** The tip sits above up = 1 so the bend curve keeps accelerating to the tip. */
export const TIP_UP = 1.25;

/** Moss tuft: a 12-corner base ring at y 0, a mid ring at 0.72 r / 0.6 h, and
 * an apex: 12 quads + 12 triangles = 108 vertices. One cone reads as a green
 * stone; two bands plus the shader's per-corner radius jitter read as a lump.
 * aFan carries the RING CORNER index (the jitter seed), so triangles sharing a
 * corner carry the same index or the band splits open. */
const TUFT_RING = 12;
const TUFT_MID_R = 0.72;
const TUFT_MID_Y = 0.6;
const TUFT_VERTS = TUFT_RING * 9;
/** Unit 12-gon from -Z, counter-clockwise, as x,z pairs. */
const RING: number[] = [];
for (let k = 0; k < TUFT_RING; k++) {
  const ang = (k / TUFT_RING) * Math.PI * 2 - Math.PI / 2;
  RING.push(Math.cos(ang), Math.sin(ang));
}

function geometryOf(
  pos: Float32Array,
  slot: Float32Array,
  fan: Float32Array,
  index?: THREE.BufferAttribute
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aBlade', new THREE.BufferAttribute(slot, 1));
  geo.setAttribute('aFan', new THREE.BufferAttribute(fan, 1));
  if (index) geo.setIndex(index);
  return geo;
}

/** Indexed ONE-SLOT blade shape - THE ladder builder both makeBladeGeo and
 * nearLatticeGeo.createNearLatticeGeo call (shared by construction: one code
 * path builds the rows, no string-key dedupe, no post-hoc welding).
 * With `leafRows`, the LAST fan (the tier-0 leaf, aFan = fans - 1) uses its
 * own shorter row ladder; the stem fans keep `rows`.
 * The index stream is (fan, band, quad) with the OLD non-indexed triangle
 * order: (L0,R0,R1),(L0,R1,L1) - CCW on +Z. */
export function bladeShape(
  fans: number,
  rows: readonly number[],
  leafRows?: readonly number[]
): { pos: Float32Array; fan: Float32Array; index: Uint16Array | Uint32Array; verts: number } {
  const stemFans = leafRows ? fans - 1 : fans;
  const perStem = rows.length * 2;
  const perLeaf = leafRows ? leafRows.length * 2 : 0;
  const verts = stemFans * perStem + perLeaf;
  const pos = new Float32Array(verts * 3);
  const fan = new Float32Array(verts);
  const index = new (verts <= 65535 ? Uint16Array : Uint32Array)(
    6 * (stemFans * (rows.length - 1) + (leafRows ? leafRows.length - 1 : 0))
  );
  let tri = 0;
  for (let f = 0; f < fans; f++) {
    const isLeaf = leafRows !== undefined && f === fans - 1;
    const lad = isLeaf ? leafRows! : rows;
    const base = isLeaf ? stemFans * perStem : f * perStem;
    for (let r = 0; r < lad.length; r++) {
      const y = lad[r]! * TIP_UP;
      const v = base + r * 2;
      pos[v * 3] = -1; pos[v * 3 + 1] = y; pos[v * 3 + 2] = 0;
      pos[v * 3 + 3] = 1; pos[v * 3 + 4] = y; pos[v * 3 + 5] = 0;
      fan[v] = f; fan[v + 1] = f;
    }
    for (let b = 0; b < lad.length - 1; b++) {
      const r0 = base + b * 2;
      const r1 = base + (b + 1) * 2;
      index[tri++] = r0; index[tri++] = r0 + 1; index[tri++] = r1 + 1;
      index[tri++] = r0; index[tri++] = r1 + 1; index[tri++] = r1;
    }
  }
  return { pos, fan, index, verts };
}

/** `blades` slots: the one-slot bladeShape replicated per slot (aBlade = the
 * slot index), the index stream shifted by slot. Triangle COUNT per slot =
 * 2 x (stemFans x bands + leafBands), the CPU twin of rowsForTier. */
export function makeBladeGeo(
  blades: number,
  fans: number,
  rows: readonly number[],
  leafRows?: readonly number[]
): THREE.BufferGeometry {
  const sh = bladeShape(fans, rows, leafRows);
  const V = sh.verts;
  const pos = new Float32Array(V * blades * 3);
  const slot = new Float32Array(V * blades);
  const fan = new Float32Array(V * blades);
  for (let s = 0; s < blades; s++) {
    pos.set(sh.pos, s * V * 3);
    fan.set(sh.fan, s * V);
    slot.fill(s, s * V, (s + 1) * V);
  }
  const idx = new (V * blades <= 65535 ? Uint16Array : Uint32Array)(sh.index.length * blades);
  for (let s = 0; s < blades; s++)
    for (let k = 0; k < sh.index.length; k++) idx[s * sh.index.length + k] = sh.index[k]! + s * V;
  return geometryOf(pos, slot, fan, new THREE.BufferAttribute(idx, 1));
}

/** `slots` moss cushions. position.xz = ring offset (scaled by the tuft
 * half-width in the shader), position.y = height fraction. */
export function makeTuftGeo(slots: number): THREE.BufferGeometry {
  const verts = slots * TUFT_VERTS;
  const pos = new Float32Array(verts * 3);
  const slot = new Float32Array(verts);
  const fan = new Float32Array(verts);
  let v = 0;
  const put = (s: number, x: number, y: number, z: number, corner: number): void => {
    pos[v * 3] = x;
    pos[v * 3 + 1] = y;
    pos[v * 3 + 2] = z;
    slot[v] = s;
    fan[v] = corner;
    v++;
  };
  const rx = (k: number, r: number): number => RING[k * 2]! * r;
  const rz = (k: number, r: number): number => RING[k * 2 + 1]! * r;
  for (let s = 0; s < slots; s++) {
    for (let f = 0; f < TUFT_RING; f++) {
      const b = (f + 1) % TUFT_RING;
      // base ring -> mid ring band, two triangles
      put(s, rx(f, 1), 0, rz(f, 1), f);
      put(s, rx(b, 1), 0, rz(b, 1), b);
      put(s, rx(f, TUFT_MID_R), TUFT_MID_Y, rz(f, TUFT_MID_R), f);
      put(s, rx(b, 1), 0, rz(b, 1), b);
      put(s, rx(b, TUFT_MID_R), TUFT_MID_Y, rz(b, TUFT_MID_R), b);
      put(s, rx(f, TUFT_MID_R), TUFT_MID_Y, rz(f, TUFT_MID_R), f);
      // mid ring -> crown (y = 1, radius 0: the jitter cannot lean the crown)
      put(s, rx(f, TUFT_MID_R), TUFT_MID_Y, rz(f, TUFT_MID_R), f);
      put(s, rx(b, TUFT_MID_R), TUFT_MID_Y, rz(b, TUFT_MID_R), b);
      put(s, 0, 1, 0, f);
    }
  }
  return geometryOf(pos, slot, fan);
}
