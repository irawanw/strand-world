/* nearHeadCapsGeometry.ts - the UNIT template for the daisy dome's REAL
 * floret caps: `domeBulletCount` closed five-sided bumps, drawn as their OWN
 * instanced mesh (nearHeadSystem.ts) and never part of the head template.
 * Purpose: the painted disc cells stop reading as bullets within arm's length,
 *   but the head's own triangle budget cannot carry 200 of them. A separate mesh
 *   means only the few heads inside domeBulletNearM pay, and the head stays at
 *   its own count (docs/G12_FLOWERS.md 4).
 * Shape: a CLOSED rounded bump - 5 base verts + 1 tip = a
 *   5-tri fan - with the base ring sunk just under the dome's surface so no seam
 *   shows, and hemisphere normals (tip = the cap's axis, base = outward and axis
 *   mixed) so light rolls over it like a real bullet. NOT crossed quads: flat
 *   cards read as confetti, not as bullets.
 * Inputs: NEAR_HEAD_V1 (dome radius/lift/superellipse exponent, cap count,
 *   radius, height, rim growth, lean, sink).
 * Outputs: an InstancedBufferGeometry (index + aCap/aT/aFan) with the same
 *   instance block the head mesh uses, plus the live instance arrays.
 * Coordinate convention: the head's OWN frame in HEAD-RADIUS units - disc plane
 *   XY (X = azimuth 0, Y = +90), +Z the disc's face normal, origin the disc
 *   centre - exactly as nearHeadGeometry.ts documents it, because forbCaps.vert
 *   maps it with the same headFrame()/makeStem() the card uses.
 * Invariants:
 *   - a cap's base MIDPOINT sits ON the meridian (r/R)^p + (z/H)^2 = 1 and its
 *     tip stands on the surface NORMAL plus the lean, so the unit test can pin
 *     both without a camera;
 *   - `position` carries the unjittered unit shape (no hash lean, full size):
 *     the vertex shader rebuilds the shape per instance and adds the per-head
 *     hash, so this is the mean shape the shader converges to;
 *   - index type Uint16: 200 caps is 1200 vertices.
 * How to change safely: shaders/forbCaps.vert.glsl mirrors this shape per
 *   instance and nearHeadCapsCounts() is the triangle figure the near-cost gate
 *   quotes; move the three together. */
import * as THREE from 'three';
import { NEAR_HEAD_V1 } from '../../config/forbNearHead';
import type { NearHeadConfig } from '../../config/forbNearHeadTypes';
import { createNearHeadInstanceBlock, type NearHeadDraw } from './nearHeadInstances';

const GOLDEN = 2.39996323;
/** corners of a cap's base ring */
const FAN_SIDES = 5;

/** Vertex/triangle counts for a config: the figure the near-cost gate quotes. */
export function nearHeadCapsCounts(c: NearHeadConfig): { vertices: number; tris: number } {
  const n = Math.max(1, c.domeBulletCount);
  return { vertices: n * (FAN_SIDES + 1), tris: n * FAN_SIDES };
}

interface CapBuilder {
  pos: number[];
  cap: number[];
  t: number[];
  fan: number[];
  idx: number[];
}

/** One cap: five base verts on the sunk ring, then the tip. */
function emitCap(
  b: CapBuilder,
  i: number,
  az: number,
  axis: [number, number, number],
  base: [number, number, number],
  rad: number,
  hgt: number
): void {
  const [ax, ay, an] = axis;
  // the cap's own tangent basis: u is azimuthal (unit already), v = axis x u
  const ux = -Math.sin(az);
  const uy = Math.cos(az);
  const uz = 0;
  const vx = ay * uz - an * uy;
  const vy = an * ux - ax * uz;
  const vz = ax * uy - ay * ux;
  const start = b.pos.length / 3;
  for (let k = 0; k < FAN_SIDES; k++) {
    const ang = (k / FAN_SIDES) * Math.PI * 2;
    const cx = Math.cos(ang);
    const cy = Math.sin(ang);
    b.pos.push(
      base[0] + (ux * cx + vx * cy) * rad,
      base[1] + (uy * cx + vy * cy) * rad,
      base[2] + (vz * cy) * rad
    );
    b.cap.push(i);
    b.t.push(0);
    b.fan.push(k);
  }
  b.pos.push(base[0] + ax * hgt, base[1] + ay * hgt, base[2] + an * hgt);
  b.cap.push(i);
  b.t.push(1);
  b.fan.push(0);
  for (let k = 0; k < FAN_SIDES; k++) {
    const k2 = (k + 1) % FAN_SIDES;
    b.idx.push(start + k, start + k2, start + FAN_SIDES);
  }
}

/** Place the caps on the dome: area-uniform golden-angle spiral, each standing
 * on the surface's own gradient normal, bigger toward the rim. */
function emitCaps(b: CapBuilder, c: NearHeadConfig): void {
  const n = Math.max(1, c.domeBulletCount);
  const pExp = Math.max(c.domeSuperP, 2.0);
  const rF = Math.max(c.domeRadiusFrac, 1e-3);
  const hF = Math.max(c.domeLiftFrac, 1e-3);
  for (let i = 0; i < n; i++) {
    const q = Math.sqrt((i + 0.5) / n); // plan radius fraction, area-uniform
    const t = Math.sqrt(Math.max(0, 1 - Math.pow(q, pExp))); // meridian param
    const az = i * GOLDEN;
    const dx = Math.cos(az);
    const dy = Math.sin(az);
    // the dome's gradient normal at q: dir*(r/R)^(p-1)/R + faceN * 2t/H
    const nr = Math.pow(q, pExp - 1) / rF;
    const nz = (2 * t) / hF;
    const nl = Math.hypot(nr, nz) || 1;
    const axis: [number, number, number] = [(nr * dx) / nl, (nr * dy) / nl, nz / nl];
    const grow = 1 + (c.domeBulletGrowK - 1) * q; // the rim bullets are bigger
    const rad = c.domeBulletRadiusFrac * grow;
    const hgt = rad * c.domeBulletHeightK;
    // the base ring, sunk along the axis so its foot disappears into the disc
    const sink = c.domeBulletSinkFrac * rad;
    const base: [number, number, number] = [
      rF * q * dx - axis[0] * sink,
      rF * q * dy - axis[1] * sink,
      hF * t - axis[2] * sink
    ];
    emitCap(b, i, az, axis, base, rad, hgt);
  }
}

/** The cap draw: the shared instance block plus the figure the near-cost gate
 * quotes for it. */
export type NearHeadCapsDraw = NearHeadDraw & { trisPerHead: number };

/** Build the cap template and allocate instance buffers for `maxHeads` heads. */
export function createNearHeadCapsTemplate(
  c: NearHeadConfig = NEAR_HEAD_V1,
  maxHeads: number = c.domeBulletMaxHeads
): NearHeadCapsDraw {
  const b: CapBuilder = { pos: [], cap: [], t: [], fan: [], idx: [] };
  emitCaps(b, c);
  const counts = nearHeadCapsCounts(c);
  if (b.pos.length / 3 !== counts.vertices) {
    throw new Error(`near caps ${b.pos.length / 3} verts != config ${counts.vertices}`);
  }
  if (b.idx.length / 3 !== counts.tris) {
    throw new Error(`near caps ${b.idx.length / 3} tris != config ${counts.tris}`);
  }
  const bgeo = new THREE.InstancedBufferGeometry();
  bgeo.name = 'forb_head_caps';
  bgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.pos), 3));
  bgeo.setAttribute('aCap', new THREE.BufferAttribute(new Float32Array(b.cap), 1));
  bgeo.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(b.t), 1));
  bgeo.setAttribute('aFan', new THREE.BufferAttribute(new Float32Array(b.fan), 1));
  bgeo.setIndex(new THREE.BufferAttribute(new Uint16Array(b.idx), 1));

  return { ...createNearHeadInstanceBlock(bgeo, maxHeads), trisPerHead: counts.tris };
}
