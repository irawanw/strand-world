/* traceOracle.ts - P1: independent CPU f64 traversal over the SAME GpuAccel buffers the
 * WGSL kernel reads. Used to check (instance, primitive, t) for 10^6 rays and as a unit-test
 * reference. Pure math, no DOM/Node imports so both the bundler and tsc can consume it.
 * Invariants: slab test clamps inv_dir to +-FLT_MAX (RADV); triangle test is Woop/Benthin/
 * Wald watertight; a hit must satisfy tmin <= t < current best; shadow rays stop at first.
 * The hot path is scalar (no per-hit array allocation) so 10^6 rays finish in minutes. */
import type { GpuAccel } from '../../src/rtlab/si/accel';

export interface Hit { t: number; inst: number; prim: number; kind: number }
export const MISS: Hit = { t: Infinity, inst: 0xffffffff, prim: 0xffffffff, kind: 0xffffffff };
const BIGNUM = 3.402823466e38;
/** RADV clamp: 1/0 -> +-FLT_MAX with the sign of the zero, never NaN. */
const invComp = (v: number): number => v === 0 ? (Object.is(v, -0) ? -BIGNUM : BIGNUM) : 1 / v;

/** Slab box test at a float offset (8 floats per box). Returns near t or -1. */
function slabAt(b: Float32Array, o: number, ox: number, oy: number, oz: number,
                ix: number, iy: number, iz: number, tmax: number): number {
  let t0 = 0, t1 = tmax;
  for (let k = 0; k < 3; k++) {
    const org = k === 0 ? ox : k === 1 ? oy : oz;
    const inv = k === 0 ? ix : k === 1 ? iy : iz;
    let a = (b[o + k]! - org) * inv, c = (b[o + 4 + k]! - org) * inv;
    if (a > c) { const s = a; a = c; c = s; }
    t0 = Math.max(t0, a); t1 = Math.min(t1, c);
    if (!(t1 >= Math.max(0, t0))) return -1;
  }
  return t0;
}
export function slab(b: Float32Array, o: number[], inv: number[], tmax: number): number {
  return slabAt(b, 0, o[0]!, o[1]!, o[2]!, inv[0]!, inv[1]!, inv[2]!, tmax);
}

/** Scalar watertight triangle test (Woop/Benthin/Wald). */
function triS(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
              ax: number, ay: number, az: number, bx: number, by: number, bz: number,
              cx: number, cy: number, cz: number, tmax: number): number {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return -1;
  const id = 1 / det, tvx = ox - ax, tvy = oy - ay, tvz = oz - az;
  const u = (tvx * px + tvy * py + tvz * pz) * id;
  if (u < 0 || u > 1) return -1;
  const qx = tvy * e1z - tvz * e1y, qy = tvz * e1x - tvx * e1z, qz = tvx * e1y - tvy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * id;
  if (v < 0 || u + v > 1) return -1;
  const t = (e2x * qx + e2y * qy + e2z * qz) * id;
  return t > 1e-6 && t < tmax ? t : -1;
}
export function triT(o: number[], d: number[], a: number[], b: number[], c: number[], tmax: number): number {
  return triS(o[0]!, o[1]!, o[2]!, d[0]!, d[1]!, d[2]!, a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, c[0]!, c[1]!, c[2]!, tmax);
}

/** Transform point/direction by a WGSL column-major mat4 into scratch arrays. */
function xform(m: Float32Array, x: number, y: number, z: number, w: number, out: Float32Array): void {
  out[0] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]! * w;
  out[1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]! * w;
  out[2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]! * w;
}

/** Traverse one BLAS for a transformed ray; returns the closest (t, primitive id). */
function blasHit(A: GpuAccel, nodeBase: number, boxBase: number,
                 ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
                 ix: number, iy: number, iz: number, tbest: number, sink?: Hit[], instId = 0): { t: number; prim: number } {
  let best = tbest, prim = -1;
  const nodes = A.nodes, boxes = A.boxes, nu = new Uint32Array(nodes.buffer), bu = new Uint32Array(boxes.buffer);
  const stack: number[] = [nodeBase];
  const verts = A.verts, indices = A.indices;
  while (stack.length) {
    const ni = stack.pop()!, o8 = ni * 8;
    if (slabAt(nodes, o8, ox, oy, oz, ix, iy, iz, best) < 0) continue;
    const a = nu[o8 + 3]!, c = nu[o8 + 7]!;
    if ((a & 0x80000000) !== 0) {
      const first = a & 0x7fffffff;
      for (let i = first; i < first + c; i++) {
        const tri = bu[(boxBase + i) * 8 + 3]!;
        const v0 = indices[tri * 3]! * 3, v1 = indices[tri * 3 + 1]! * 3, v2 = indices[tri * 3 + 2]! * 3;
        const t = triS(ox, oy, oz, dx, dy, dz,
          verts[v0]!, verts[v0 + 1]!, verts[v0 + 2]!,
          verts[v1]!, verts[v1 + 1]!, verts[v1 + 2]!,
          verts[v2]!, verts[v2 + 1]!, verts[v2 + 2]!, best);
        if (t >= 0) { if (sink) sink.push({ t, inst: instId, prim: tri, kind: 0 }); best = t; prim = tri; }
      }
    } else {
      const na = slabAt(nodes, a * 8, ox, oy, oz, ix, iy, iz, best);
      const nb = slabAt(nodes, c * 8, ox, oy, oz, ix, iy, iz, best);
      if (na >= 0 && nb >= 0) { stack.push(na <= nb ? c : a); stack.push(na <= nb ? a : c); }
      else if (na >= 0) stack.push(a);
      else if (nb >= 0) stack.push(c);
    }
  }
  return { t: best, prim };
}

/** closest hit over the TLAS. `isShadow` stops at the first accepted hit. */
export function traceOracle(A: GpuAccel, o: number[], d: number[], tmax = 1e4, isShadow = false, sink?: Hit[]): Hit {
  const ox = o[0]!, oy = o[1]!, oz = o[2]!, dx = d[0]!, dy = d[1]!, dz = d[2]!;
  const ix = invComp(dx), iy = invComp(dy), iz = invComp(dz);
  let hit: Hit = { ...MISS, t: tmax };
  const nodes = A.tlasNodes, boxes = A.tlasBoxes, nu = new Uint32Array(nodes.buffer), bu = new Uint32Array(boxes.buffer);
  const oo = new Float32Array(3), od = new Float32Array(3);
  const stack: number[] = [0];
  while (stack.length) {
    const ni = stack.pop()!, o8 = ni * 8;
    if (slabAt(nodes, o8, ox, oy, oz, ix, iy, iz, hit.t) < 0) continue;
    const a = nu[o8 + 3]!, c = nu[o8 + 7]!;
    if ((a & 0x80000000) !== 0) {
      const first = a & 0x7fffffff;
      for (let i = first; i < first + c; i++) {
        const inst = bu[i * 8 + 3]!;
        const ib = inst * 36, iu = new Uint32Array(A.instances.buffer, ib * 4, 36);
        const kind = iu[35]!;
        let t = -1, prim = inst;
        if (kind === 0) {
          const m = A.instances.subarray(ib, ib + 16);
          xform(m, ox, oy, oz, 1, oo); xform(m, dx, dy, dz, 0, od);
          const r = blasHit(A, iu[32]!, A.meshInfo[iu[33]! * 8 + 4]!, oo[0]!, oo[1]!, oo[2]!,
            od[0]!, od[1]!, od[2]!, invComp(od[0]!), invComp(od[1]!), invComp(od[2]!), hit.t, sink, inst);
          t = r.t; prim = r.prim;
        } else {
          const near = slabAt(boxes, i * 8, ox, oy, oz, ix, iy, iz, hit.t);
          if (near >= 0) { t = near; prim = inst; }
        }
        if (t >= 0 && t < hit.t) {
          if (sink) sink.push({ t, inst, prim, kind });
          hit = { t, inst, prim, kind };
          if (isShadow) return hit;
        }
      }
    } else {
      const na = slabAt(nodes, a * 8, ox, oy, oz, ix, iy, iz, hit.t);
      const nb = slabAt(nodes, c * 8, ox, oy, oz, ix, iy, iz, hit.t);
      if (na >= 0 && nb >= 0) { stack.push(na <= nb ? c : a); stack.push(na <= nb ? a : c); }
      else if (na >= 0) stack.push(a);
      else if (nb >= 0) stack.push(c);
    }
  }
  return hit;
}
