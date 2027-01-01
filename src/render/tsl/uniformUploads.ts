/* uniformUploads.ts - fewer GPU uniform uploads per draw on three r186's WebGPU backend.
 * Purpose: three sends every changed uniform of a draw with its own queue.writeBuffer (1,547 calls for
 *   322 updates in one frame at spawn), and re-sends a whole instance-matrix uniform buffer on every
 *   draw even when no instance moved. On the walk that was the largest CPU cost of a frame.
 * Inputs: the renderer's backend; instance matrices registered with trackInstanceMatrix().
 * Outputs: updateBinding() sends one range covering all changed uniforms; a tracked matrix buffer
 *   sends only its live instances, and only when their values differ from what that GPU buffer holds
 *   (the oak pool rewrites its few trees every walking frame; 14 full 25 KB buffers cost ~6 ms).
 * Invariants: the same bytes end up on the GPU. The gap between two ranges is re-sent from the same
 *   CPU copy, so it cannot differ; a tracked array's writer must set needsUpdate after each change.
 * How to change safely: on a three upgrade re-read WebGPUBindingUtils.updateBinding and
 *   NodeUniformBuffer; without updateBinding the patch does nothing. */
import type * as THREE from 'three';

interface Range { start: number; count: number }
interface BindingLike { isNodeUniformBuffer?: boolean; buffer: ArrayBufferView; updateRanges: Range[] }
interface BackendLike {
  updateBinding?(b: BindingLike): void;
  get(o: object): { buffer?: object };
}

/** The meshes weakly: a matrix array can outlive its mesh in a GPU binding. */
const tracked = new WeakMap<ArrayBufferView, WeakRef<THREE.InstancedMesh>>();

/** The mesh promises needsUpdate after every matrix change: unchanged matrices are not re-sent. */
export function trackInstanceMatrix(mesh: THREE.InstancedMesh): void {
  tracked.set(mesh.instanceMatrix.array as Float32Array, new WeakRef(mesh));
}

/** What one GPU buffer holds: the first `n` floats of `copy`. */
interface Sent { buffer: object | undefined; version: number; n: number; copy: Float32Array }

/** True when the GPU buffer behind `x` already holds the mesh's live matrices; else records them as sent. */
function holds(sent: WeakMap<object, Sent>, x: object, gpu: object | undefined, mesh: THREE.InstancedMesh, n: number): boolean {
  const src = mesh.instanceMatrix.array as Float32Array, version = mesh.instanceMatrix.version;
  let s = sent.get(x);
  if (s === undefined || s.buffer !== gpu) { s = { buffer: gpu, version: -1, n: 0, copy: new Float32Array(src.length) }; sent.set(x, s); }
  if (n <= s.n) {
    if (s.version === version) return true;
    let i = 0;
    while (i < n && s.copy[i] === src[i]) i++;
    if (i === n) return true;
  }
  for (let i = 0; i < n; i++) s.copy[i] = src[i]!;
  s.version = version; s.n = n;
  return false;
}

export function installUniformUploads(backend: unknown): void {
  const b = backend as BackendLike, orig = b.updateBinding;
  if (typeof orig !== 'function') return;
  const sent = new WeakMap<object, Sent>();
  const one: Range = { start: 0, count: 0 };
  b.updateBinding = function updateBindingMerged(x: BindingLike): void {
    if (x.isNodeUniformBuffer === true) {
      const mesh = tracked.get(x.buffer)?.deref();
      if (mesh !== undefined) {
        const n = mesh.count * 16;
        if (holds(sent, x, b.get(x).buffer, mesh, n)) return;
        x.updateRanges.push({ start: 0, count: n }); // three clears the list right after this call
      }
      orig.call(b, x);
      return;
    }
    const r = x.updateRanges;
    if (r.length < 2) { orig.call(b, x); return; }
    let lo = Infinity, hi = 0;
    for (const q of r) { lo = Math.min(lo, q.start); hi = Math.max(hi, q.start + q.count); }
    one.start = lo; one.count = hi - lo;
    r[0] = one; r.length = 1; // three clears the list right after this call
    orig.call(b, x);
  };
}
