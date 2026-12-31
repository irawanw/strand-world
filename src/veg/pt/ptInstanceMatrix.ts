/* ptInstanceMatrix.ts - the instance matrix node for a PT instanced mesh being compiled.
 * Purpose: the PT wind needs each plant's own instance matrix inside positionNode;
 * T.attribute('instanceMatrix') is not a geometry attribute in three r186 (it compiled to a
 * zero matrix), so this rebuilds the node exactly as three's nodes/accessors/Instance.js does.
 * Inputs: the NodeBuilder (its object's instanceMatrix and uniform-buffer limit).
 * Output: a mat4 node, or null for a non-instanced mesh.
 * Invariants: the branch choice matches three's own (storage / uniform buffer / interleaved
 * vertex buffer), or the wind reads different matrices than the draw.
 * How to change safely: follow three's Instance.js createInstanceMatrixNode on upgrades. */
import * as THREE from 'three';
import * as T from 'three/tsl';
import type { Node } from 'three/webgpu';

export interface NodeBuilderLike {
  object?: { instanceMatrix?: THREE.InstancedBufferAttribute };
  getUniformBufferLimit(): number;
}
/** The interleaved twin of a large instance buffer, kept in step with it each frame. */
const IM_BUFFERS = new WeakMap<THREE.InstancedBufferAttribute, THREE.InstancedInterleavedBuffer>();

/** The instance matrix of the mesh being compiled - three r186 nodes/accessors/Instance.js
 *  createInstanceMatrixNode, same choice: a uniform-buffer array indexed by instanceIndex
 *  when it fits (re-uploaded every frame, Buffer.update() is always true), else an
 *  instanced interleaved vertex buffer over the same Float32Array, version-synced. */
export function instanceMatrixOf(builder: NodeBuilderLike): Node<'mat4'> | null {
  const im = builder.object?.instanceMatrix;
  if (!im) return null;
  const count = Math.max(im.count, 1);
  // big pools (?ptCap) keep matrices in a STORAGE buffer (ptStand useStorageMatrices)
  if ((im as { isStorageInstancedBufferAttribute?: boolean }).isStorageInstancedBufferAttribute === true) {
    const st = T.storage(im as never, 'mat4', count) as unknown as { element(i: unknown): unknown };
    return st.element(T.instanceIndex) as Node<'mat4'>;
  }
  if (count * 64 <= builder.getUniformBufferLimit()) {
    const buf = T.buffer(im.array as Float32Array, 'mat4', count) as unknown as { element(i: unknown): unknown };
    return buf.element(T.instanceIndex) as Node<'mat4'>;
  }
  let il = IM_BUFFERS.get(im);
  if (!il) {
    const made = new THREE.InstancedInterleavedBuffer(im.array as Float32Array, 16, 1);
    made.setUsage(im.usage);
    IM_BUFFERS.set(im, made);
    il = made;
    T.OnBeforeFrameUpdate(() => { if (made.version !== im.version) made.version = im.version; });
  }
  const f = im.usage === THREE.DynamicDrawUsage ? T.instancedDynamicBufferAttribute : T.instancedBufferAttribute;
  return T.mat4(f(il, 'vec4', 16, 0), f(il, 'vec4', 16, 4), f(il, 'vec4', 16, 8), f(il, 'vec4', 16, 12)) as unknown as Node<'mat4'>;
}
