/* packVertexBuffers.ts - bind every WebGPU tree geometry with at most two buffers.
 * Purpose: WebGPU allows at most 8 vertex buffers per pipeline. A tree volume carries nine
 * static per-vertex attributes, five placement attributes plus six leaf-instance attributes,
 * which three would otherwise bind as one buffer each; Dawn then rejects the pipeline with
 * "Vertex buffer count (11) exceeds the maximum (8)".
 * Inputs: the WebGPU tree meshes, after every geometry write (notably aRank <- vnode) and
 * after the LOD stage has built/rebuilt its geometries.
 * Outputs: each geometry's plain float vertex attributes share ONE InterleavedBuffer and all
 * its float InstancedBufferAttributes share ONE InstancedInterleavedBuffer; values are copied
 * byte-for-byte and geo.instanceCount is left alone. Attributes that already share a buffer
 * (views of a shared InterleavedBuffer) are skipped, as are non-float CPU-only ones (vnode).
 * Invariants: this is WebGPU-only; the WebGL path keeps its original attributes. Nothing may
 * write to the packed arrays afterwards. If the distinct buffer count still exceeds 8 the
 * attribute names are logged, never silently dropped.
 * How to change safely: call this again after any stage that rebuilds a tree geometry. */
import * as THREE from 'three';

type Attr = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
type Entry = readonly [string, THREE.BufferAttribute];

/** Pack every geometry owned by these meshes. */
export function packVertexBuffers(meshes: readonly THREE.Object3D[]): void {
  for (const object of meshes) {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) packGeometry(mesh.geometry);
  }
}

function packGeometry(geo: THREE.BufferGeometry): void {
  primeBounds(geo);
  const vertex: Entry[] = [];
  const instance: Entry[] = [];
  for (const [name, raw] of Object.entries(geo.attributes)) {
    const a = raw as Attr;
    if (a instanceof THREE.InterleavedBufferAttribute) continue; // already shares a buffer
    if (!(a.array instanceof Float32Array)) continue; // vnode (Int32) is CPU-only
    (a instanceof THREE.InstancedBufferAttribute ? instance : vertex).push([name, a]);
  }
  if (vertex.length > 1) packGroup(geo, vertex, false);
  if (instance.length > 1) packGroup(geo, instance, true);

  const buffers = new Set<unknown>();
  for (const raw of Object.values(geo.attributes)) {
    const a = raw as Attr;
    buffers.add(a instanceof THREE.InterleavedBufferAttribute ? a.data : a);
  }
  if (buffers.size > 8)
    console.error('[packVertexBuffers]', geo.name || 'geometry', `${buffers.size} buffers`, Object.keys(geo.attributes));
}

/** K4 A1: a vertex group already packed for another geometry that shares the SAME attribute
 *  objects (a stand level's settled + fade draws, the wood shared by every level) reuses that one
 *  packed buffer - before, every mesh held its own copy (3x the crown, 8x the wood in memory). */
const packedOnce = new WeakMap<THREE.BufferAttribute, { names: string; buffer: THREE.InterleavedBuffer; stride: number }>();

/** Copy a group's attribute values into one interleaved float buffer of the same kind. */
function packGroup(geo: THREE.BufferGeometry, entries: readonly Entry[], instanced: boolean): void {
  const names = entries.map(([n, a]) => `${n}:${a.id}`).join('|');
  const prev = instanced ? undefined : packedOnce.get(entries[0]![1]);
  if (prev && prev.names === names) {
    let off = 0;
    for (const [name, a] of entries) {
      geo.setAttribute(name, new THREE.InterleavedBufferAttribute(prev.buffer, a.itemSize, off, a.normalized));
      off += a.itemSize;
    }
    return;
  }
  const count = entries[0]![1].count;
  const stride = entries.reduce((sum, [, a]) => sum + a.itemSize, 0);
  const data = new Float32Array(count * stride);
  let offset = 0;
  for (const [, a] of entries) {
    copyStrided(data, stride, offset, a.array as Float32Array, a.itemSize, count);
    offset += a.itemSize;
  }
  offset = 0;
  const buffer = instanced
    ? new THREE.InstancedInterleavedBuffer(data, stride)
    : new THREE.InterleavedBuffer(data, stride);
  for (const [name, a] of entries) {
    geo.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, a.itemSize, offset, a.normalized));
    offset += a.itemSize;
  }
  if (!instanced) packedOnce.set(entries[0]![1], { names, buffer, stride });
}

/** Boot hot path (fastshot profile 12-13: packGroup was 2.6 s of main-thread boot): one
 *  specialised loop per item size, so the inner k-loop and its index maths disappear.
 *  Byte-identical to the generic copy. */
function copyStrided(dst: Float32Array, stride: number, off: number, src: Float32Array,
  size: number, count: number): void {
  let d = off;
  if (size === 1) {
    for (let i = 0; i < count; i++, d += stride) dst[d] = src[i]!;
  } else if (size === 2) {
    for (let i = 0, s = 0; i < count; i++, d += stride, s += 2) { dst[d] = src[s]!; dst[d + 1] = src[s + 1]!; }
  } else if (size === 3) {
    for (let i = 0, s = 0; i < count; i++, d += stride, s += 3) {
      dst[d] = src[s]!; dst[d + 1] = src[s + 1]!; dst[d + 2] = src[s + 2]!;
    }
  } else if (size === 4) {
    for (let i = 0, s = 0; i < count; i++, d += stride, s += 4) {
      dst[d] = src[s]!; dst[d + 1] = src[s + 1]!; dst[d + 2] = src[s + 2]!; dst[d + 3] = src[s + 3]!;
    }
  } else {
    for (let i = 0, s = 0; i < count; i++, d += stride, s += size) {
      for (let k = 0; k < size; k++) dst[d + k] = src[s + k]!;
    }
  }
}

/** Boot hot path (fastshot profile 12-13: ~2.5 s of setFromBufferAttribute /
 *  computeBoundingSphere / getX at boot): once `position` is interleaved, three's first-frame
 *  bounds walk it through the slow accessor. Compute the SAME box and sphere (box centre,
 *  max distance - three's own method, no morph targets here) from the plain array first. */
function primeBounds(geo: THREE.BufferGeometry): void {
  const p = geo.attributes.position;
  if (!p || p instanceof THREE.InterleavedBufferAttribute || !(p.array instanceof Float32Array)) return;
  if (geo.morphAttributes.position || p.count === 0) return;
  const a = p.array, n = p.count * 3;
  if (!geo.boundingBox) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i += 3) {
      const x = a[i]!, y = a[i + 1]!, z = a[i + 2]!;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  }
  if (!geo.boundingSphere) {
    const c = geo.boundingBox.getCenter(new THREE.Vector3());
    let r2 = 0;
    for (let i = 0; i < n; i += 3) {
      const dx = c.x - a[i]!, dy = c.y - a[i + 1]!, dz = c.z - a[i + 2]!;
      const d = dx * dx + dy * dy + dz * dz;
      if (d > r2) r2 = d;
    }
    geo.boundingSphere = new THREE.Sphere(c, Math.sqrt(r2));
  }
}
