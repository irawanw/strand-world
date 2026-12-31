/* nearHeadGeometryTsl.ts - pack the head templates for WebGPU's 8-vertex-buffer
 * limit. Purpose: a near-head template has up to 13 attributes (position, six
 * per-vertex packs, six instance packs) but WebGPU allows at most 8 buffers.
 * three.js gives every attribute from ONE InterleavedBuffer a shared slot, so
 * all per-vertex data becomes one buffer and all instance data another.
 * Inputs: the templates built by the existing geometry modules.
 * Outputs: the same geometry with interleaved attributes; the original typed
 *   arrays are kept on `userData` so the CPU writer is unchanged.
 * Invariants: attribute NAMES never change - the generated shaders still read
 * aLayer/aCard/aCentre/aXZ/aBase/... exactly as the GLSL stages do.
 * How to change safely: re-shoot all five heads after touching this file. */
import * as THREE from 'three';

const PACK = 'nearHeadWgPack';

interface Pack {
  instance: THREE.InstancedInterleavedBuffer | null;
  order: string[];
  src: Map<string, Float32Array>;
}

/** Replace separate attributes with interleaved views over shared buffers. */
export function packHeadGeometry(geo: THREE.InstancedBufferGeometry): void {
  const names = Object.keys(geo.attributes);
  const src = new Map<string, Float32Array>();
  const packOne = (list: string[], instanced: boolean): THREE.InterleavedBuffer | null => {
    if (!list.length) return null;
    const attrs = list.map((n) => geo.getAttribute(n) as THREE.BufferAttribute);
    const stride = attrs.reduce((s, a) => s + a.itemSize, 0);
    const count = attrs[0]!.count;
    const out = new Float32Array(count * stride);
    for (let v = 0; v < count; v++) {
      let o = v * stride;
      for (const a of attrs) {
        const arr = a.array as Float32Array;
        for (let k = 0; k < a.itemSize; k++) out[o + k] = arr[v * a.itemSize + k]!;
        o += a.itemSize;
      }
    }
    const buf = instanced
      ? new THREE.InstancedInterleavedBuffer(out, stride, 1)
      : new THREE.InterleavedBuffer(out, stride);
    // Static usage: touchNearHeadInstances() sets needsUpdate when the heads are refilled,
    // while DynamicDrawUsage makes three's WebGPU Attributes.update re-upload every render.
    let offset = 0;
    for (let i = 0; i < list.length; i++) {
      const a = attrs[i]!;
      src.set(list[i]!, a.array as Float32Array);
      const view = new THREE.InterleavedBufferAttribute(buf, a.itemSize, offset, a.normalized);
      view.name = list[i]!;
      geo.setAttribute(list[i]!, view);
      offset += a.itemSize;
    }
    return buf;
  };
  const instanced = names.filter(
    (n) => (geo.getAttribute(n) as THREE.InstancedBufferAttribute).isInstancedBufferAttribute === true
  );
  const vertex = names.filter((n) => !instanced.includes(n));
  packOne(vertex, false);
  const instance = packOne(instanced, true) as THREE.InstancedInterleavedBuffer | null;
  geo.userData[PACK] = { instance, order: instanced, src } satisfies Pack;
}

/** Copy the CPU-written arrays into the interleaved instance buffer. */
export function syncHeadInstances(geo: THREE.InstancedBufferGeometry): void {
  const pack = geo.userData[PACK] as Pack | undefined;
  if (!pack?.instance) return;
  const out = pack.instance.array as Float32Array;
  const stride = pack.instance.stride;
  let offset = 0;
  for (const name of pack.order) {
    const attr = geo.getAttribute(name) as THREE.InterleavedBufferAttribute;
    const from = pack.src.get(name);
    if (from)
      for (let v = 0; v < pack.instance.count; v++)
        for (let k = 0; k < attr.itemSize; k++)
          out[v * stride + offset + k] = from[v * attr.itemSize + k]!;
    offset += attr.itemSize;
  }
  pack.instance.needsUpdate = true;
}
