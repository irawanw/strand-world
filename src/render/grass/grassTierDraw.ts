/* grassTierDraw.ts - instanced draws for one grass kind at one LOD tier,
 *   split into power-of-two SLOT BUCKETS.
 *
 * Purpose: own the instance buffers of a tier and write one patch record per
 *   visible patch. A tier's ladder holds `blades` slots, but the shader's rank
 *   gate (bladePlace.glsl `rank <= share`) rejects most of them for a patch
 *   that is far away, and grassLayout.slotPrefix computes how many LEADING
 *   slots a patch could ever pass at its nearest point. Instead of submitting
 *   the whole ladder per patch, the tier is split into buckets: bucket `size`
 *   draws the first `size` slots of the ladder (a prefix of the slot-major
 *   index/vertex stream) out of its own draw range and instance buffer, and a
 *   patch goes to the smallest bucket that fits its prefix. Pixels do not
 *   change: the bucket rounds the prefix UP, and the shader still culls
 *   rank > share per blade inside it.
 *   The instance record layout is the vertex shader's input contract
 *   (shaders/grass.vert.glsl attributes iOriginXZ .. iCurv).
 * Invariants:
 *   - a patch's slot prefix >= every slot its rank gate can pass at the
 *     patch's NEAREST distance (patchTierDist, margin-padded), and buckets
 *     round UP, so a bucket draw never loses a blade the full-ladder draw
 *     would have shown;
 *   - `n` is the records written this rebuild, never the capacity; an empty
 *     bucket is invisible and costs no draw call;
 *   - capacity only grows per bucket, and growth swaps in a NEW geometry
 *     object (three caches the VAO, which binds the old instance buffer, per
 *     geometry); the shared vertex attributes AND the index are detached
 *     before the old one is disposed, so their GL buffers are not deleted and
 *     re-uploaded.
 * How to change safely: change REC / the I_* offsets and the shader attributes
 *   together; `instanceAttributes` is the single place that binds them. Keep
 *   the bucket sizes powers of two plus the exact tier size last (`bucketSizes`
 *   is exported and unit-tested): push() maps a slot count to the smallest
 *   bucket that fits, so a re-ordered list would silently over-submit. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
/** Instance record: 15 floats, in the order the vertex shader reads them. */
export const REC = 15;
/** ?gRanged=0: the old full-buffer instance upload (A/B). */
const RANGED = typeof location === 'undefined' || new URLSearchParams(pageSearch()).get('gRanged') !== '0';
const I_ORIGIN = 0; // vec2 world XZ of the patch corner
const I_IDX = 2; // vec2 corner / patchM: the hash's integer input
const I_BLOCK = 4; // vec4 atlas A block origin, atlas B's (the same block here)
const I_BASEY = 8; // float full-cut height at the patch centre
const I_NORMAL = 9; // vec3 mean ground normal
const I_QUALITY = 12; // float the patch's share of its tier's slots
const I_CURV = 13; // float patch Laplacian, 1/m
const I_BIRTH = 14; // float the U.uTime second this patch first drew (RL2.9c)

/** One patch's instance values (see the I_* offsets). */
export interface PatchInstance {
  originX: number;
  originZ: number;
  ix: number;
  iz: number;
  blockX: number;
  blockY: number;
  baseY: number;
  nx: number;
  ny: number;
  nz: number;
  quality: number;
  curv: number;
  /** the U.uTime second this patch first drew; 0 = "arrived before time began"
   * (a bake or a probe that wants no reveal ramp). RL2.9c. */
  birth: number;
}

/** Bucket sizes for a tier of `blades` slots: powers of two from 16 up, then
 * the exact tier size (a non-power-of-two tier, e.g. 12 288, ends in its own
 * bucket so nothing is over-submitted). Exported for its unit test. */
export function bucketSizes(blades: number): number[] {
  const sizes: number[] = [];
  for (let s = 16; s < blades; s *= 2) sizes.push(s);
  sizes.push(blades);
  return sizes;
}

/** Draw units (index entries, or vertices for the un-indexed tuft dome) one
 * slot costs: the ladder stream is slot-major, so the first `size` slots are
 * exactly the first `size * units` draw units. */
export function unitsPerSlot(src: THREE.BufferGeometry, blades: number): number {
  const ix = src.getIndex();
  return Math.floor((ix ? ix.count : src.getAttribute('position')!.count) / blades);
}

/** Write one patch record into `data` at record slot `n` (the I_* layout above).
 * Exported for the ONE other writer of this layout: the clump card atlas bakes a
 * synthetic one-patch scene (render/grass/clumpCardAtlas.ts) and must not
 * re-derive the shader's instance contract. */
export function writeRecord(data: Float32Array, n: number, p: PatchInstance): void {
  const o = n * REC;
  data[o + I_ORIGIN] = p.originX;
  data[o + I_ORIGIN + 1] = p.originZ;
  data[o + I_IDX] = p.ix;
  data[o + I_IDX + 1] = p.iz;
  data[o + I_BLOCK] = p.blockX;
  data[o + I_BLOCK + 1] = p.blockY;
  data[o + I_BLOCK + 2] = p.blockX;
  data[o + I_BLOCK + 3] = p.blockY;
  data[o + I_BASEY] = p.baseY;
  data[o + I_NORMAL] = p.nx;
  data[o + I_NORMAL + 1] = p.ny;
  data[o + I_NORMAL + 2] = p.nz;
  data[o + I_QUALITY] = p.quality;
  data[o + I_CURV] = p.curv;
  data[o + I_BIRTH] = p.birth;
}

/** A geometry carrying `src`'s vertex attributes and `ib`'s instance
 * attributes, drawing only the first `drawCount` units of the ladder. */
export function instancedGeometry(
  src: THREE.BufferGeometry,
  ib: THREE.InstancedInterleavedBuffer,
  name: string,
  drawCount: number
): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  geo.name = name; // the triangle census labels a mesh by its geometry name
  geo.setAttribute('position', src.getAttribute('position')!);
  geo.setAttribute('aBlade', src.getAttribute('aBlade')!);
  geo.setAttribute('aFan', src.getAttribute('aFan')!);
  // the shared ladder index rides along on growth (blade geos are indexed)
  const ix = src.getIndex();
  if (ix) geo.setIndex(ix);
  geo.setAttribute('iOriginXZ', new THREE.InterleavedBufferAttribute(ib, 2, I_ORIGIN));
  geo.setAttribute('iIdx', new THREE.InterleavedBufferAttribute(ib, 2, I_IDX));
  geo.setAttribute('iBlockAB', new THREE.InterleavedBufferAttribute(ib, 4, I_BLOCK));
  geo.setAttribute('iBaseY', new THREE.InterleavedBufferAttribute(ib, 1, I_BASEY));
  geo.setAttribute('iNormal', new THREE.InterleavedBufferAttribute(ib, 3, I_NORMAL));
  geo.setAttribute('iQuality', new THREE.InterleavedBufferAttribute(ib, 1, I_QUALITY));
  geo.setAttribute('iCurv', new THREE.InterleavedBufferAttribute(ib, 1, I_CURV));
  geo.setAttribute('iBirth', new THREE.InterleavedBufferAttribute(ib, 1, I_BIRTH));
  // three wants a sphere for its depth sort even with culling off, and measured every vertex of the
  // ladder for it the first time a bucket drew (up to 59 ms in play). Slot space is ~1 m around 0.
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  geo.instanceCount = 0;
  geo.setDrawRange(0, drawCount);
  return geo;
}

/** One power-of-two slot prefix: its own draw range and instance buffer. */
interface Bucket {
  size: number;
  geo: THREE.InstancedBufferGeometry;
  mesh: THREE.Mesh;
  data: Float32Array;
  ib: THREE.InstancedInterleavedBuffer;
  cap: number;
  n: number;
}

export class TierDraw {
  /** slots per patch at this tier (the full ladder) */
  readonly blades: number;
  /** geometry fans per slot (max aFan + 1): K under `?gTuft=K`, 3/4 today */
  readonly fans: number;
  /** one mesh per bucket; the caller adds them all to the scene */
  readonly meshes: THREE.Mesh[];
  /** slot-records actually submitted at the last commit (n x bucket size) */
  submitted = 0;
  /** buckets that drew at the last commit */
  bucketsDrawn = 0;
  /** records written this rebuild */
  n = 0;
  /** bench positive-control: force every bucket invisible. `commit()` respects
   * it, so a harness can pop ONE far tier for one walk step and the next
   * rebuild will not undo it (seam_gate 1a positive control). */
  hidden = false;
  /** Cost-probe arm (bench only, 0 = off): drop this FRACTION of the tier's
   * patches, sampled UNIFORMLY (every k-th record of the rebuild, so the holes
   * are spread over the whole ring). Dropping the TAIL instead was measured to
   * be worth nothing: the tail is the tier's far edge, which covers almost no
   * pixels (30 % of the near tier's patches = 0.24 ms at `ref01`). */
  benchCut = 0;
  /** records seen this rebuild, for `benchCut`'s every-k-th rule */
  private seq = 0;
  private readonly buckets: Bucket[];
  private readonly units: number;

  constructor(src: THREE.BufferGeometry, blades: number, mat: THREE.Material, name: string) {
    this.blades = blades;
    let fmax = 0;
    const fa = src.getAttribute('aFan');
    if (fa) for (let i = 0; i < fa.count; i++) fmax = Math.max(fmax, fa.getX(i)!);
    this.fans = fmax + 1;
    this.units = unitsPerSlot(src, blades);
    this.buckets = bucketSizes(blades).map((size) => {
      const data = new Float32Array(0);
      const ib = new THREE.InstancedInterleavedBuffer(data, REC);
      const geo = instancedGeometry(src, ib, `${name}_${size}s`, size * this.units);
      const mesh = new THREE.Mesh(geo, mat);
      // the tier spans the whole field: its own bounds would cull it (patch
      // culling is the ring walk's and the frustum box's job)
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.matrixAutoUpdate = false;
      return { size, geo, mesh, data, ib, cap: 0, n: 0 };
    });
    this.meshes = this.buckets.map((b) => b.mesh);
  }

  /** The smallest bucket that fits `slots` (the largest takes the rest). */
  private bucketFor(slots: number): Bucket {
    for (const b of this.buckets) if (slots <= b.size) return b;
    return this.buckets[this.buckets.length - 1]!;
  }

  /** Make room for one more record in `b` (x1.5 headroom). Growth swaps in a
   * NEW geometry (three caches the VAO per geometry) and detaches the shared
   * vertex attributes and index before disposing the old one. */
  private ensure(b: Bucket): void {
    if (b.n < b.cap) return;
    const cap = Math.max(16, Math.ceil((b.n + 1) * 1.5));
    b.data = new Float32Array(cap * REC);
    b.ib = new THREE.InstancedInterleavedBuffer(b.data, REC);
    const old = b.geo;
    b.geo = instancedGeometry(old, b.ib, old.name, b.size * this.units);
    old.deleteAttribute('position');
    old.deleteAttribute('aBlade');
    old.deleteAttribute('aFan');
    old.setIndex(null); // the ladder index is shared: detach, then dispose
    old.dispose();
    b.mesh.geometry = b.geo;
    b.cap = cap;
  }

  /** Append one patch record, routed to the bucket for `slots` (the full
   * ladder when the caller has no prefix to give). */
  push(p: PatchInstance, slots = this.blades): void {
    if (this.benchCut > 0 && this.seq++ % Math.max(2, Math.round(1 / Math.min(0.9, this.benchCut))) === 0)
      return;
    const b = this.bucketFor(slots);
    this.ensure(b);
    writeRecord(b.data, b.n, p);
    b.n++;
    this.n++;
  }

  /** Publish this rebuild's records and reset for the next. Returns true when
   * the tier draws at all. */
  commit(): boolean {
    const had = this.n > 0;
    let drawn = 0;
    let submitted = 0;
    // `benchCut` already dropped records in push(), so every record here is kept.
    for (const b of this.buckets) {
      b.geo.instanceCount = b.n;
      b.mesh.visible = b.n > 0 && !this.hidden;
      if (b.n > 0) {
        // 12-29 walk hitch: upload only this rebuild's records, not the whole x1.5 capacity
        b.ib.clearUpdateRanges();
        if (RANGED) b.ib.addUpdateRange(0, b.n * REC);
        b.ib.needsUpdate = true;
        drawn++;
        submitted += b.n * b.size;
      }
      b.n = 0;
    }
    this.n = 0;
    this.submitted = submitted;
    this.bucketsDrawn = drawn;
    return had;
  }

  /** One all-zero instance so the boot preload compiles this pipeline (ANGLE
   * skips 0-instance draws). The first rebuild overwrites the count. */
  prewarm(): void {
    const b = this.buckets[0]!;
    this.ensure(b);
    b.geo.instanceCount = 1;
  }

  dispose(): void {
    for (const b of this.buckets) b.geo.dispose();
  }
}
