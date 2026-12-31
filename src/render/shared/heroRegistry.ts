/* heroRegistry.ts - the neutral hand-off between the hero tree (props family) and the
 * pack impostor LOD (plants family). Neither family may import the other (SCALE_ARCHITECTURE 4.4).
 * The hero publishes one handle when its async build finishes; the LOD owner awaits it.
 */
import type * as THREE from 'three';

export type HeroTick = (cam: THREE.Vector3, dt: number) => void;

export interface HeroHandle {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  meshes: THREE.Object3D[];
  centre: THREE.Vector3;
  /** the live tree's local->world matrix: rotation and scale included, so an impostor
   * replacing it lands on the same heading and size (the hero mesh's own matrixWorld). */
  matrix: THREE.Matrix4;
  heightM: number;
  getTick(): HeroTick | null;
  setTick(fn: HeroTick): void;
}

let publish: ((h: HeroHandle) => void) | null = null;
const ready = new Promise<HeroHandle>((r) => { publish = r; });

/** Called once by the hero system when its mesh and tick are live. */
export function publishHero(h: HeroHandle): void { publish?.(h); }

/** Resolves with the hero handle, possibly before its first tick has run. */
export function heroWhenReady(): Promise<HeroHandle> { return ready; }
