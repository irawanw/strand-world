/* plantMesh.ts - many copies of one plant mesh, drawn with a shader that every species shares.
 * Purpose: three.js builds one shader per InstancedMesh (its key holds the mesh's uuid, its matrices are bound by
 *   name): 24 species in three tiers cost over 100 builds of about 0.4 s. Here the matrices are ordinary
 *   per-instance vertex data, so two meshes with the same attributes and the same node graph are one shader.
 * Inputs: the plant's geometry (its attributes are shared, not copied), a material made with `placed: true`.
 * Outputs: PlantMesh { live, setMatrixAt, setFadeAt, upload }, plantMatrix(), placePlant(material).
 * Invariants: matrix and fade lie in ONE buffer: a leaf already uses 7 of WebGPU's 8 vertex buffers. Writers call
 *   upload() after their changes; the buffer is not marked dynamic, three.js would send it again at every draw. No property may be called `count`, three.js would key the shader by uuid again.
 * How to change safely: placePlant does what three's nodes/accessors/Instance.js does, at the same point. */
import * as THREE from 'three';
import type { MeshStandardNodeMaterial, Node, NodeMaterial } from 'three/webgpu';
import * as T from 'three/tsl';

const STRIDE = 17, FADE = 16;

export class PlantMesh extends THREE.Mesh<THREE.InstancedBufferGeometry, MeshStandardNodeMaterial> {
  readonly capacity: number;
  private readonly data: THREE.InstancedInterleavedBuffer;

  constructor(plant: THREE.BufferGeometry, material: MeshStandardNodeMaterial, capacity: number) {
    const g = new THREE.InstancedBufferGeometry(), data = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * STRIDE), STRIDE, 1);
    g.index = plant.index;
    for (const [name, a] of Object.entries(plant.attributes)) g.setAttribute(name, a);
    for (let c = 0; c < 4; c++) g.setAttribute(`iM${c}`, new THREE.InterleavedBufferAttribute(data, 4, c * 4));
    g.setAttribute('iFade', new THREE.InterleavedBufferAttribute(data, 1, FADE));
    for (let i = 0; i < capacity; i++) data.array[i * STRIDE + FADE] = 1;
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(); // a sort key only: these meshes are never culled
    super(g, material);
    this.capacity = capacity; this.data = data;
    this.frustumCulled = false;
  }
  /** How many plants are drawn. */
  get live(): number { return this.geometry.instanceCount; }
  set live(n: number) { this.geometry.instanceCount = n; }
  setMatrixAt(i: number, m: THREE.Matrix4): void { m.toArray(this.data.array as unknown as number[], i * STRIDE); }
  setFadeAt(i: number, f: number): void { this.data.array[i * STRIDE + FADE] = f; }
  /** Send the live plants to the GPU. */
  upload(): void {
    if (this.live === 0) return;
    this.data.clearUpdateRanges();
    this.data.addUpdateRange(0, this.live * STRIDE);
    this.data.needsUpdate = true;
  }
  /** A plain mesh with the same shader (a warm-up draws it in place of a hidden one). */
  override clone(): this {
    const m = new THREE.Mesh(this.geometry, this.material);
    m.frustumCulled = false; m.castShadow = this.castShadow; m.receiveShadow = this.receiveShadow;
    return m as unknown as this;
  }
}

export const plantMatrix = (): Node<'mat4'> =>
  T.mat4(...([0, 1, 2, 3].map((c) => T.attribute(`iM${c}`, 'vec4')) as [never, never, never, never])) as unknown as Node<'mat4'>;

const place = T.Fn(() => {
  const m = plantMatrix().toVar();
  T.positionLocal.assign(m.mul(T.vec4(T.positionLocal, 1)).xyz);
  T.normalLocal.assign(T.normalize(m.mul(T.vec4(T.normalLocal, 0)).xyz)); // turned and evenly scaled, never skewed
}, 'void'); // only a void function adds itself to the shader that is being built
/** The material puts each plant in its place before its own positionNode runs. */
export function placePlant(material: NodeMaterial): void {
  const m = material as unknown as { setupPosition(b: unknown): unknown }, own = m.setupPosition;
  m.setupPosition = function setupPlaced(b: unknown): unknown { (place as unknown as () => unknown)(); return own.call(this, b); };
}
